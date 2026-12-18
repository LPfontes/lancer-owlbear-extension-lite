/**
 * Lightweight pure-Three.js 3D dice renderer adapted from
 * https://github.com/owlbear-rodeo/dice (GPL-3.0).
 *
 * Uses the sharp low-poly GLB meshes + locator vectors + iron normal/albedo atlas
 * with deterministic bounce/settle kinematics so results always match @lancer-lite/engine
 * without loading React, MUI, R3F, or Rapier WASM.
 */
import type * as ThreeNs from 'three'
import {
  DICE_ATLAS_URLS,
  DICE_THEMES,
  DIE_MESH_SPECS,
  DIE_ROLE_PALETTES,
  normalizeDieSides,
  type DieVisualRole,
  type SupportedDieSides,
} from './diceMeshes.ts'
import {
  DICE_3D_ROLL_DURATION_MS,
  getDice3DTheme,
  type VisualDieSpec,
} from './dice3dStore.ts'

import { resolveDieCollisions, separateTargetSlots } from './dice3dCollision.ts'

type ThreeModule = typeof ThreeNs

interface LoadedDieAsset {
  geometry: ThreeNs.BufferGeometry
  meshRotation: ThreeNs.Euler
  faceDirs: Record<number, ThreeNs.Vector3>
  baseRadius: number
}

interface ActiveDieSim {
  wrapper: ThreeNs.Group
  pos: ThreeNs.Vector3
  vel: ThreeNs.Vector3
  angVel: ThreeNs.Vector3
  targetPos: ThreeNs.Vector3
  targetQuat: ThreeNs.Quaternion
  radius: number
  settled: boolean
}

interface PbrTextureSet {
  albedo: ThreeNs.Texture
  orm: ThreeNs.Texture
  normal: ThreeNs.Texture
}

const FLOOR_Y = 0.115
const WALL_X = 0.43
const WALL_Z = 0.35
const GRAVITY = -11.5
const ROLL_DURATION_SEC = DICE_3D_ROLL_DURATION_MS / 1000
const PHYSICS_SUBSTEPS = 2

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

function parseHexColor(THREE: ThreeModule, hex: string): ThreeNs.Color {
  const clean = /^#[0-9a-f]{8}$/i.test(hex.trim()) ? hex.trim().slice(0, 7) : hex.trim()
  return new THREE.Color(clean)
}

export class Dice3DRenderer {
  private three!: ThreeModule
  private renderer!: ThreeNs.WebGLRenderer
  private scene!: ThreeNs.Scene
  private camera!: ThreeNs.PerspectiveCamera
  private envTex: ThreeNs.Texture | null = null
  private loader!: InstanceType<typeof import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader>

  private assetCache = new Map<SupportedDieSides, LoadedDieAsset>()
  private pbrSets: { iron?: PbrTextureSet; galaxy?: PbrTextureSet } = {}
  private materialCache = new Map<string, ThreeNs.Material>()

  private activeDice: ActiveDieSim[] = []
  private animFrameId: number | null = null
  private animStartMs = 0
  private onComplete?: () => void
  private disposed = false

  private constructor() {}

  static async create(canvas: HTMLCanvasElement, width: number, height: number): Promise<Dice3DRenderer | null> {
    try {
      const [THREE, { GLTFLoader }, { RoomEnvironment }] = await Promise.all([
        import('three'),
        import('three/examples/jsm/loaders/GLTFLoader.js'),
        import('three/examples/jsm/environments/RoomEnvironment.js'),
      ])
      const instance = new Dice3DRenderer()
      instance.init(THREE, GLTFLoader, RoomEnvironment, canvas, width, height)
      return instance
    } catch {
      return null
    }
  }

  private init(
    THREE: ThreeModule,
    GLTFLoaderCtor: typeof import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader,
    RoomEnvironmentCtor: typeof import('three/examples/jsm/environments/RoomEnvironment.js').RoomEnvironment,
    canvas: HTMLCanvasElement,
    width: number,
    height: number
  ) {
    this.three = THREE
    this.loader = new GLTFLoaderCtor()

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setSize(width, height, false)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap

    this.scene = new THREE.Scene()
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    const roomEnv = new RoomEnvironmentCtor()
    const rt = pmrem.fromScene(roomEnv, 0.04)
    this.envTex = rt.texture
    this.scene.environment = this.envTex
    roomEnv.dispose()
    pmrem.dispose()

    this.camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 20)
    this.camera.position.set(0, 1.52, 0.34)
    this.camera.lookAt(0, 0, 0.03)

    // Studio 3-point lighting matching gms_dark tones (no heavy HDR needed)
    const hemi = new THREE.HemisphereLight('#e4e5d1', '#11151c', 1.35)
    this.scene.add(hemi)

    const key = new THREE.DirectionalLight('#ffffff', 1.9)
    key.position.set(1.2, 3.0, 1.1)
    key.castShadow = true
    key.shadow.mapSize.set(512, 512)
    key.shadow.camera.near = 0.3
    key.shadow.camera.far = 5
    key.shadow.camera.left = -0.85
    key.shadow.camera.right = 0.85
    key.shadow.camera.top = 0.85
    key.shadow.camera.bottom = -0.85
    this.scene.add(key)

    const rim = new THREE.DirectionalLight('#48a6a7', 0.85)
    rim.position.set(-1.5, 1.4, -1.2)
    this.scene.add(rim)

    const floorGeo = new THREE.PlaneGeometry(4, 4)
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.52 })
    const floor = new THREE.Mesh(floorGeo, floorMat)
    floor.rotation.x = -Math.PI / 2
    floor.position.y = 0
    floor.receiveShadow = true
    this.scene.add(floor)
  }

  resize(width: number, height: number) {
    if (this.disposed || !this.renderer) return
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height, false)
  }

  private async ensurePbrSet(kind: 'iron' | 'galaxy'): Promise<PbrTextureSet> {
    const existing = this.pbrSets[kind]
    if (existing) return existing

    const THREE = this.three
    const texLoader = new THREE.TextureLoader()
    const urls = DICE_ATLAS_URLS[kind]
    const [albedo, orm, normal] = await Promise.all([
      texLoader.loadAsync(urls.albedo),
      texLoader.loadAsync(urls.orm),
      texLoader.loadAsync(urls.normal),
    ])

    albedo.flipY = false
    albedo.colorSpace = THREE.SRGBColorSpace
    orm.flipY = false
    orm.colorSpace = THREE.LinearSRGBColorSpace
    normal.flipY = false
    normal.colorSpace = THREE.LinearSRGBColorSpace

    const set: PbrTextureSet = { albedo, orm, normal }
    this.pbrSets[kind] = set
    return set
  }

  private async getMaterialForRole(role: DieVisualRole): Promise<ThreeNs.Material> {
    const theme = getDice3DTheme()
    const themeEntry = DICE_THEMES[theme] ?? DICE_THEMES.gms
    const useGalaxy = themeEntry.useGalaxyBase && (role === 'd20' || role === 'check')
    const cacheKey = `${theme}_${role}_${useGalaxy ? 'gal' : 'irn'}`
    const cached = this.materialCache.get(cacheKey)
    if (cached) return cached

    const THREE = this.three

    if (useGalaxy) {
      const pbr = await this.ensurePbrSet('galaxy')
      const mat = new THREE.MeshPhysicalMaterial({
        map: pbr.albedo,
        aoMap: pbr.orm,
        roughnessMap: pbr.orm,
        metalnessMap: pbr.orm,
        normalMap: pbr.normal,
        clearcoat: 1,
        clearcoatRoughness: 0.28,
        envMapIntensity: 1.25,
      })
      this.materialCache.set(cacheKey, mat)
      return mat
    }

    const pbr = await this.ensurePbrSet('iron')
    const palette =
      role === 'd20' || role === 'check'
        ? themeEntry.d20
        : role === 'dmg'
          ? themeEntry.dmg
          : (DIE_ROLE_PALETTES[role] ?? DIE_ROLE_PALETTES.d20)

    const numColor = parseHexColor(THREE, palette.numbers)
    const mat = new THREE.MeshStandardMaterial({
      color: parseHexColor(THREE, palette.body),
      map: pbr.albedo,
      aoMap: pbr.orm,
      roughnessMap: pbr.orm,
      metalnessMap: pbr.orm,
      normalMap: pbr.normal,
      metalness: 1,
      envMapIntensity: 1.25,
    })
    mat.customProgramCacheKey = () => 'lancer-iron-num-tint-v1'
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uNumberColor = { value: numColor }
      shader.uniforms.uNumberLift = { value: 0.32 }
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'void main() {',
          'uniform vec3 uNumberColor;\nuniform float uNumberLift;\nvoid main() {'
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float diceNumMask = 0.0;
          #ifdef USE_MAP
            float albLum = dot(sampledDiffuseColor.rgb, vec3(0.299, 0.587, 0.114));
            diceNumMask = 1.0 - smoothstep(0.012, 0.14, albLum);
            diffuseColor.rgb = mix(diffuseColor.rgb, uNumberColor, diceNumMask);
          #endif`
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
          metalnessFactor = mix(metalnessFactor, 0.05, diceNumMask);`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          totalEmissiveRadiance += uNumberColor * diceNumMask * uNumberLift;`
        )
    }
    this.materialCache.set(cacheKey, mat)
    return mat
  }

  private async getDieAsset(sides: SupportedDieSides): Promise<LoadedDieAsset> {
    const cached = this.assetCache.get(sides)
    if (cached) return cached

    const THREE = this.three
    const spec = DIE_MESH_SPECS[sides]
    const gltf = await this.loader.loadAsync(spec.url)
    const meshNode =
      (gltf.scene.getObjectByName(spec.nodeName) as ThreeNs.Mesh | undefined) ??
      (gltf.scene.children.find((ch) => (ch as ThreeNs.Mesh).isMesh) as ThreeNs.Mesh | undefined)

    if (!meshNode?.geometry) {
      throw new Error(`Missing geometry for d${sides}`)
    }

    const geometry = meshNode.geometry.clone()
    geometry.computeBoundingSphere()
    const meshRotation = new THREE.Euler(...spec.meshRotation)
    const faceDirs: Record<number, ThreeNs.Vector3> = {}

    for (const [k, coords] of Object.entries(spec.locators)) {
      const vec = new THREE.Vector3(...coords).applyEuler(meshRotation).normalize()
      faceDirs[Number(k)] = vec
    }

    const asset: LoadedDieAsset = {
      geometry,
      meshRotation,
      faceDirs,
      baseRadius: geometry.boundingSphere?.radius ?? 1.0,
    }
    this.assetCache.set(sides, asset)
    return asset
  }

  private clearActiveDice() {
    for (const d of this.activeDice) {
      this.scene.remove(d.wrapper)
    }
    this.activeDice = []
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId)
      this.animFrameId = null
    }
  }

  async rollDice(specs: VisualDieSpec[], onComplete?: () => void): Promise<void> {
    if (this.disposed) return
    this.clearActiveDice()
    this.onComplete = onComplete

    const THREE = this.three
    const up = new THREE.Vector3(0, 1, 0)

    // Preload unique assets & materials in parallel
    const uniqueSides = [...new Set(specs.map((s) => normalizeDieSides(s.sides)))]
    const uniqueRoles = [...new Set(specs.map((s) => s.role ?? (s.sides === 20 ? 'd20' : 'dmg')))]
    const roleMaterials = new Map<DieVisualRole, ThreeNs.Material>()
    await Promise.all([
      ...uniqueSides.map((s) => this.getDieAsset(s)),
      ...uniqueRoles.map(async (r) => {
        roleMaterials.set(r, await this.getMaterialForRole(r))
      }),
    ])

    if (this.disposed) return

    // Compute clean non-overlapping landing grid slots near tray center
    const count = specs.length
    const cols = count <= 1 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : 4
    const rows = Math.ceil(count / cols)
    const cellW = Math.min(0.32, (WALL_X * 1.65) / cols)
    const cellH = Math.min(0.34, (WALL_Z * 1.65) / rows)

    const usedIndices = Array.from({ length: count }, (_, i) => i)
    // Lightly shuffle landing slots so repeated rolls feel organic
    for (let i = usedIndices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[usedIndices[i], usedIndices[j]] = [usedIndices[j], usedIndices[i]]
    }

    for (let i = 0; i < count; i++) {
      const spec = specs[i]
      const sides = normalizeDieSides(spec.sides)
      const role = spec.role ?? (spec.sides === 20 ? 'd20' : 'dmg')
      const asset = this.assetCache.get(sides)!
      const mat = roleMaterials.get(role)!

      const wrapper = new THREE.Group()
      const dieScale = count <= 2 ? 0.155 : count <= 4 ? 0.14 : 0.12
      wrapper.scale.setScalar(dieScale)

      const mesh = new THREE.Mesh(asset.geometry, mat)
      mesh.rotation.copy(asset.meshRotation)
      mesh.castShadow = true
      mesh.receiveShadow = true
      wrapper.add(mesh)

      const spawnX = randomRange(-0.26, 0.26)
      const spawnZ = randomRange(-0.22, 0.22)
      const spawnY = randomRange(0.55, 0.78) + i * 0.04
      const pos = new THREE.Vector3(spawnX, spawnY, spawnZ)

      // Launch inward like DiceThrower.ts
      const toCenter = new THREE.Vector3(-spawnX, 0, -spawnZ)
      if (toCenter.lengthSq() > 0.0001) toCenter.normalize()
      const launchSpeed = randomRange(1.0, 1.8)
      const vel = new THREE.Vector3(toCenter.x * launchSpeed, randomRange(-0.4, 0.2), toCenter.z * launchSpeed)
      const angVel = new THREE.Vector3(
        randomRange(8, 16) * (Math.random() < 0.5 ? 1 : -1),
        randomRange(8, 16) * (Math.random() < 0.5 ? 1 : -1),
        randomRange(8, 16) * (Math.random() < 0.5 ? 1 : -1)
      )

      const slotIdx = usedIndices[i]
      const col = slotIdx % cols
      const row = Math.floor(slotIdx / cols)
      const targetX = (col - (cols - 1) / 2) * cellW + randomRange(-0.025, 0.025)
      const targetZ = (row - (rows - 1) / 2) * cellH + randomRange(-0.025, 0.025)
      const targetPos = new THREE.Vector3(targetX, FLOOR_Y, targetZ)

      // Resolve exact face normal vector for the rolled value
      const fallbackVal = Object.keys(asset.faceDirs).map(Number)[0] ?? 1
      let targetVal = spec.value
      if (sides === 10 && spec.value === 10) {
        targetVal = 0
      } else if (sides === 100) {
        targetVal = spec.value === 100 || spec.value === 0 ? 0 : Math.floor(spec.value / 10) * 10
      }
      if (!asset.faceDirs[targetVal]) {
        targetVal = fallbackVal
      }
      const faceDir = asset.faceDirs[targetVal] ?? up
      const alignQuat = new THREE.Quaternion().setFromUnitVectors(faceDir, up)
      const yawQuat = new THREE.Quaternion().setFromAxisAngle(up, randomRange(-Math.PI, Math.PI))
      const targetQuat = yawQuat.multiply(alignQuat)

      wrapper.position.copy(pos)
      wrapper.quaternion.setFromEuler(
        new THREE.Euler(randomRange(0, Math.PI * 2), randomRange(0, Math.PI * 2), randomRange(0, Math.PI * 2))
      )
      this.scene.add(wrapper)

      this.activeDice.push({
        wrapper,
        pos,
        vel,
        angVel,
        targetPos,
        targetQuat,
        radius: asset.baseRadius * dieScale * 0.85,
        settled: false,
      })
    }

    resolveDieCollisions(this.activeDice, {
      applyImpulse: false,
      floorY: FLOOR_Y,
      wallX: WALL_X,
      wallZ: WALL_Z,
    })
    separateTargetSlots(this.activeDice, WALL_X, WALL_Z)

    this.animStartMs = performance.now()
    let prevMs = this.animStartMs

    const step = (nowMs: number) => {
      if (this.disposed) return
      const dt = Math.min(0.05, (nowMs - prevMs) / 1000)
      prevMs = nowMs
      const elapsed = (nowMs - this.animStartMs) / 1000
      const settleT = Math.max(0, Math.min(1, (elapsed - 0.52) / (ROLL_DURATION_SEC - 0.52)))
      const smoothSettle = settleT * settleT * (3 - 2 * settleT)

      if (elapsed < 0.72) {
        const subDt = dt / PHYSICS_SUBSTEPS
        for (let s = 0; s < PHYSICS_SUBSTEPS; s++) {
          for (const d of this.activeDice) {
            d.vel.y += GRAVITY * subDt
            d.pos.addScaledVector(d.vel, subDt)

            if (d.pos.y < FLOOR_Y) {
              d.pos.y = FLOOR_Y
              d.vel.y = Math.abs(d.vel.y) * 0.44
              d.vel.x *= Math.pow(0.82, 1 / PHYSICS_SUBSTEPS)
              d.vel.z *= Math.pow(0.82, 1 / PHYSICS_SUBSTEPS)
              d.angVel.multiplyScalar(Math.pow(0.84, 1 / PHYSICS_SUBSTEPS))
            }
            if (d.pos.x > WALL_X) {
              d.pos.x = WALL_X
              d.vel.x = -Math.abs(d.vel.x) * 0.78
            } else if (d.pos.x < -WALL_X) {
              d.pos.x = -WALL_X
              d.vel.x = Math.abs(d.vel.x) * 0.78
            }
            if (d.pos.z > WALL_Z) {
              d.pos.z = WALL_Z
              d.vel.z = -Math.abs(d.vel.z) * 0.78
            } else if (d.pos.z < -WALL_Z) {
              d.pos.z = -WALL_Z
              d.vel.z = Math.abs(d.vel.z) * 0.78
            }

            const rotStep = new THREE.Quaternion().setFromEuler(
              new THREE.Euler(d.angVel.x * subDt, d.angVel.y * subDt, d.angVel.z * subDt)
            )
            d.wrapper.quaternion.premultiply(rotStep)
          }

          resolveDieCollisions(this.activeDice, {
            applyImpulse: true,
            floorY: FLOOR_Y,
            wallX: WALL_X,
            wallZ: WALL_Z,
          })
        }
      }

      if (smoothSettle > 0) {
        for (const d of this.activeDice) {
          d.pos.lerp(d.targetPos, Math.min(1, smoothSettle * 0.32 + dt * 5.5))
          d.wrapper.quaternion.slerp(d.targetQuat, Math.min(1, smoothSettle * 0.36 + dt * 6.5))
        }
        resolveDieCollisions(this.activeDice, {
          applyImpulse: false,
          floorY: FLOOR_Y,
          wallX: WALL_X,
          wallZ: WALL_Z,
        })
      }

      for (const d of this.activeDice) {
        d.wrapper.position.copy(d.pos)
      }

      this.renderer.render(this.scene, this.camera)

      if (elapsed < ROLL_DURATION_SEC) {
        this.animFrameId = requestAnimationFrame(step)
      } else {
        for (const d of this.activeDice) {
          d.wrapper.position.copy(d.targetPos)
          d.wrapper.quaternion.copy(d.targetQuat)
          d.settled = true
        }
        this.renderer.render(this.scene, this.camera)
        this.animFrameId = null
        this.onComplete?.()
      }
    }

    this.animFrameId = requestAnimationFrame(step)
  }

  dispose() {
    this.disposed = true
    this.clearActiveDice()
    for (const asset of this.assetCache.values()) {
      asset.geometry.dispose()
    }
    this.assetCache.clear()
    for (const mat of this.materialCache.values()) {
      mat.dispose()
    }
    this.materialCache.clear()
    for (const set of Object.values(this.pbrSets)) {
      if (!set) continue
      set.albedo.dispose()
      set.orm.dispose()
      set.normal.dispose()
    }
    this.pbrSets = {}
    this.envTex?.dispose()
    this.envTex = null
    this.renderer?.dispose()
  }
}

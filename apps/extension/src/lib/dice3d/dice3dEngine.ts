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
  DIE_MESH_SPECS,
  DIE_ROLE_PALETTES,
  normalizeDieSides,
  type DieVisualRole,
  type SupportedDieSides,
} from './diceMeshes.ts'
import type { VisualDieSpec } from './dice3dStore.ts'

type ThreeModule = typeof ThreeNs

interface LoadedDieAsset {
  geometry: ThreeNs.BufferGeometry
  meshRotation: ThreeNs.Euler
  faceDirs: Record<number, ThreeNs.Vector3>
  radius: number
}

interface ActiveDieSim {
  wrapper: ThreeNs.Group
  pos: ThreeNs.Vector3
  vel: ThreeNs.Vector3
  angVel: ThreeNs.Vector3
  targetPos: ThreeNs.Vector3
  targetQuat: ThreeNs.Quaternion
  settled: boolean
}

const FLOOR_Y = 0.09
const WALL_X = 0.44
const WALL_Z = 0.56
const GRAVITY = -11.5
const ROLL_DURATION_SEC = 1.05

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  const num = Number.parseInt(clean, 16)
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255]
}

export class Dice3DRenderer {
  private three!: ThreeModule
  private renderer!: ThreeNs.WebGLRenderer
  private scene!: ThreeNs.Scene
  private camera!: ThreeNs.PerspectiveCamera
  private loader!: InstanceType<typeof import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader>

  private assetCache = new Map<SupportedDieSides, LoadedDieAsset>()
  private albedoImg: HTMLImageElement | null = null
  private normalMap: ThreeNs.Texture | null = null
  private materialCache = new Map<DieVisualRole, ThreeNs.MeshStandardMaterial>()

  private activeDice: ActiveDieSim[] = []
  private animFrameId: number | null = null
  private animStartMs = 0
  private onComplete?: () => void
  private disposed = false

  private constructor() {}

  static async create(canvas: HTMLCanvasElement, width: number, height: number): Promise<Dice3DRenderer | null> {
    try {
      const [THREE, { GLTFLoader }] = await Promise.all([
        import('three'),
        import('three/examples/jsm/loaders/GLTFLoader.js'),
      ])
      const instance = new Dice3DRenderer()
      instance.init(THREE, GLTFLoader, canvas, width, height)
      return instance
    } catch {
      return null
    }
  }

  private init(
    THREE: ThreeModule,
    GLTFLoaderCtor: typeof import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader,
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
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap

    this.scene = new THREE.Scene()

    this.camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 20)
    this.camera.position.set(0, 2.15, 0.48)
    this.camera.lookAt(0, 0, 0.04)

    // Studio 3-point lighting matching gms_dark tones (no heavy HDR needed)
    const hemi = new THREE.HemisphereLight('#e4e5d1', '#11151c', 1.35)
    this.scene.add(hemi)

    const key = new THREE.DirectionalLight('#ffffff', 1.9)
    key.position.set(1.2, 3.0, 1.1)
    key.castShadow = true
    key.shadow.mapSize.set(512, 512)
    key.shadow.camera.near = 0.5
    key.shadow.camera.far = 6
    key.shadow.camera.left = -1.1
    key.shadow.camera.right = 1.1
    key.shadow.camera.top = 1.1
    key.shadow.camera.bottom = -1.1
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

  private async ensureAtlasTextures() {
    const THREE = this.three
    if (!this.albedoImg) {
      this.albedoImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.onload = () => resolve(img)
        img.onerror = (err) => reject(err)
        img.src = DICE_ATLAS_URLS.albedo
      })
    }
    if (!this.normalMap) {
      const texLoader = new THREE.TextureLoader()
      this.normalMap = await texLoader.loadAsync(DICE_ATLAS_URLS.normal)
      this.normalMap.flipY = false
      this.normalMap.colorSpace = THREE.NoColorSpace
    }
  }

  private async getMaterialForRole(role: DieVisualRole): Promise<ThreeNs.MeshStandardMaterial> {
    const cached = this.materialCache.get(role)
    if (cached) return cached

    await this.ensureAtlasTextures()
    const THREE = this.three
    const img = this.albedoImg!
    const palette = DIE_ROLE_PALETTES[role] ?? DIE_ROLE_PALETTES.d20
    const [br, bg, bb] = hexToRgb(palette.body)
    const [nr, ng, nb] = hexToRgb(palette.numbers)

    // Downscale 1024 -> 512 for fast lightweight canvas recolor
    const size = 512
    const c = document.createElement('canvas')
    c.width = size
    c.height = size
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0, size, size)
    const imgData = ctx.getImageData(0, 0, size, size)
    const data = imgData.data
    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3
      const t = Math.max(0, Math.min(1, (lum - 70) / 85))
      data[i] = Math.round(nr + (br - nr) * t)
      data[i + 1] = Math.round(ng + (bg - ng) * t)
      data[i + 2] = Math.round(nb + (bb - nb) * t)
    }
    ctx.putImageData(imgData, 0, 0)

    const tex = new THREE.CanvasTexture(c)
    tex.flipY = false
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 4

    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      normalMap: this.normalMap,
      roughness: 0.36,
      metalness: role === 'dmg' ? 0.35 : 0.48,
    })
    this.materialCache.set(role, mat)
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
      radius: (geometry.boundingSphere?.radius ?? 1.0) * 0.1,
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
    await Promise.all([
      ...uniqueSides.map((s) => this.getDieAsset(s)),
      ...uniqueRoles.map((r) => this.getMaterialForRole(r)),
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
      const mat = this.materialCache.get(role)!

      const wrapper = new THREE.Group()
      wrapper.scale.setScalar(0.115)

      const mesh = new THREE.Mesh(asset.geometry, mat)
      mesh.rotation.copy(asset.meshRotation)
      mesh.castShadow = true
      mesh.receiveShadow = true
      wrapper.add(mesh)

      const spawnX = randomRange(-0.32, 0.32)
      const spawnZ = randomRange(-0.42, 0.42)
      const spawnY = randomRange(0.7, 0.96) + i * 0.05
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
      const targetVal =
        sides === 10 && spec.value === 10
          ? 0
          : asset.faceDirs[spec.value]
            ? spec.value
            : fallbackVal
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
        settled: false,
      })
    }

    this.animStartMs = performance.now()
    let prevMs = this.animStartMs

    const step = (nowMs: number) => {
      if (this.disposed) return
      const dt = Math.min(0.05, (nowMs - prevMs) / 1000)
      prevMs = nowMs
      const elapsed = (nowMs - this.animStartMs) / 1000
      const settleT = Math.max(0, Math.min(1, (elapsed - 0.52) / (ROLL_DURATION_SEC - 0.52)))
      const smoothSettle = settleT * settleT * (3 - 2 * settleT)

      for (const d of this.activeDice) {
        if (elapsed < 0.72) {
          d.vel.y += GRAVITY * dt
          d.pos.addScaledVector(d.vel, dt)

          if (d.pos.y < FLOOR_Y) {
            d.pos.y = FLOOR_Y
            d.vel.y = Math.abs(d.vel.y) * 0.44
            d.vel.x *= 0.82
            d.vel.z *= 0.82
            d.angVel.multiplyScalar(0.84)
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
            new THREE.Euler(d.angVel.x * dt, d.angVel.y * dt, d.angVel.z * dt)
          )
          d.wrapper.quaternion.premultiply(rotStep)
        }

        if (smoothSettle > 0) {
          d.pos.lerp(d.targetPos, Math.min(1, smoothSettle * 0.32 + dt * 5.5))
          d.wrapper.quaternion.slerp(d.targetQuat, Math.min(1, smoothSettle * 0.36 + dt * 6.5))
        }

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
      mat.map?.dispose()
      mat.dispose()
    }
    this.materialCache.clear()
    this.normalMap?.dispose()
    this.normalMap = null
    this.renderer?.dispose()
  }
}

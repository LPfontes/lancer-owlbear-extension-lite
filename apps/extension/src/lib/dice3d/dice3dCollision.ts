export interface Vec3Like {
  x: number
  y: number
  z: number
}

export interface CollidableDie {
  pos: Vec3Like
  vel: Vec3Like
  angVel: Vec3Like
  targetPos: Vec3Like
  radius: number
}

export interface CollisionBounds {
  applyImpulse: boolean
  floorY: number
  wallX: number
  wallZ: number
  restitution?: number
}

function clampAxis(value: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, value))
}

function clampToBounds(pos: Vec3Like, floorY: number, wallX: number, wallZ: number) {
  if (pos.y < floorY) pos.y = floorY
  pos.x = clampAxis(pos.x, wallX)
  pos.z = clampAxis(pos.z, wallZ)
}

/**
 * Resolves pairwise 3D sphere collisions between dice, separating overlaps
 * and applying elastic impulse + tangential spin on approaching impacts.
 */
export function resolveDieCollisions(dice: readonly CollidableDie[], opts: CollisionBounds): number {
  const count = dice.length
  if (count < 2) return 0

  const restitution = opts.restitution ?? 0.62
  let collisions = 0

  for (let i = 0; i < count; i++) {
    const a = dice[i]
    for (let j = i + 1; j < count; j++) {
      const b = dice[j]
      const dx = b.pos.x - a.pos.x
      const dy = b.pos.y - a.pos.y
      const dz = b.pos.z - a.pos.z
      const minDist = a.radius + b.radius
      const distSq = dx * dx + dy * dy + dz * dz

      if (distSq >= minDist * minDist) continue
      collisions++

      let nx = 0.9805806756909201
      let ny = 0.19611613513818404
      let nz = 0
      let dist = 0

      if (distSq > 1e-8) {
        dist = Math.sqrt(distSq)
        nx = dx / dist
        ny = dy / dist
        nz = dz / dist
      }

      const halfPen = (minDist - dist) * 0.5
      a.pos.x -= nx * halfPen
      a.pos.y -= ny * halfPen
      a.pos.z -= nz * halfPen
      b.pos.x += nx * halfPen
      b.pos.y += ny * halfPen
      b.pos.z += nz * halfPen

      clampToBounds(a.pos, opts.floorY, opts.wallX, opts.wallZ)
      clampToBounds(b.pos, opts.floorY, opts.wallX, opts.wallZ)

      if (!opts.applyImpulse) continue

      const rvx = b.vel.x - a.vel.x
      const rvy = b.vel.y - a.vel.y
      const rvz = b.vel.z - a.vel.z
      const velAlongNormal = rvx * nx + rvy * ny + rvz * nz
      if (velAlongNormal >= 0) continue

      const impulse = -(1 + restitution) * velAlongNormal * 0.5
      a.vel.x -= nx * impulse
      a.vel.y -= ny * impulse
      a.vel.z -= nz * impulse
      b.vel.x += nx * impulse
      b.vel.y += ny * impulse
      b.vel.z += nz * impulse

      // Add a small spin kick from the tangential contact velocity
      const tx = rvx - velAlongNormal * nx
      const tz = rvz - velAlongNormal * nz
      const spinScale = 10
      a.angVel.x -= tz * spinScale
      a.angVel.z += tx * spinScale
      b.angVel.x += tz * spinScale
      b.angVel.z -= tx * spinScale
    }
  }

  return collisions
}

/**
 * Relaxes final XZ resting slots so settled dice never overlap each other.
 */
export function separateTargetSlots(
  dice: readonly Pick<CollidableDie, 'targetPos' | 'radius'>[],
  wallX: number,
  wallZ: number,
  padding = 0.015,
  iterations = 6
) {
  const count = dice.length
  if (count < 2) return

  for (let pass = 0; pass < iterations; pass++) {
    let moved = false
    for (let i = 0; i < count; i++) {
      const a = dice[i]
      for (let j = i + 1; j < count; j++) {
        const b = dice[j]
        const dx = b.targetPos.x - a.targetPos.x
        const dz = b.targetPos.z - a.targetPos.z
        const minDist = a.radius + b.radius + padding
        const distSq = dx * dx + dz * dz

        if (distSq >= minDist * minDist) continue

        let nx = Math.cos(i + 1)
        let nz = Math.sin(i + 1)
        let dist = 0
        if (distSq > 1e-8) {
          dist = Math.sqrt(distSq)
          nx = dx / dist
          nz = dz / dist
        }

        const halfPen = (minDist - dist) * 0.5
        a.targetPos.x = clampAxis(a.targetPos.x - nx * halfPen, wallX)
        a.targetPos.z = clampAxis(a.targetPos.z - nz * halfPen, wallZ)
        b.targetPos.x = clampAxis(b.targetPos.x + nx * halfPen, wallX)
        b.targetPos.z = clampAxis(b.targetPos.z + nz * halfPen, wallZ)
        moved = true
      }
    }
    if (!moved) break
  }
}

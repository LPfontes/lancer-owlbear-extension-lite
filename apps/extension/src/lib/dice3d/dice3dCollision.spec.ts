import { describe, expect, it } from 'vitest'
import {
  resolveDieCollisions,
  separateTargetSlots,
  type CollidableDie,
} from './dice3dCollision.ts'

function makeDie(overrides: Partial<CollidableDie> = {}): CollidableDie {
  return {
    pos: { x: 0, y: 0.2, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    angVel: { x: 0, y: 0, z: 0 },
    targetPos: { x: 0, y: 0.115, z: 0 },
    radius: 0.1,
    ...overrides,
  }
}

describe('dice3dCollision', () => {
  it('separates overlapping dice and bounces approaching velocities', () => {
    const a = makeDie({ pos: { x: -0.05, y: 0.2, z: 0 }, vel: { x: 1.5, y: 0, z: 0.4 } })
    const b = makeDie({ pos: { x: 0.05, y: 0.2, z: 0 }, vel: { x: -1.5, y: 0, z: -0.4 } })

    const count = resolveDieCollisions([a, b], {
      applyImpulse: true,
      floorY: 0.115,
      wallX: 0.43,
      wallZ: 0.35,
    })

    expect(count).toBe(1)
    expect(b.pos.x - a.pos.x).toBeCloseTo(0.2, 5)
    expect(a.vel.x).toBeLessThan(0)
    expect(b.vel.x).toBeGreaterThan(0)
    expect(a.angVel.x).not.toBe(0)
    expect(b.angVel.x).not.toBe(0)
  })

  it('handles coincident centers deterministically without NaN and clamps floor', () => {
    const a = makeDie({ pos: { x: 0, y: 0.115, z: 0 } })
    const b = makeDie({ pos: { x: 0, y: 0.115, z: 0 } })

    const count = resolveDieCollisions([a, b], {
      applyImpulse: false,
      floorY: 0.115,
      wallX: 0.43,
      wallZ: 0.35,
    })

    expect(count).toBe(1)
    expect(Number.isFinite(a.pos.x)).toBe(true)
    expect(a.pos.y).toBeGreaterThanOrEqual(0.115)
    expect(b.pos.y).toBeGreaterThanOrEqual(0.115)
    const dist = Math.hypot(b.pos.x - a.pos.x, b.pos.y - a.pos.y, b.pos.z - a.pos.z)
    expect(dist).toBeGreaterThan(0.18)
  })

  it('does not bounce apart dice already moving away from each other', () => {
    const a = makeDie({ pos: { x: -0.06, y: 0.2, z: 0 }, vel: { x: -1, y: 0, z: 0 } })
    const b = makeDie({ pos: { x: 0.06, y: 0.2, z: 0 }, vel: { x: 1, y: 0, z: 0 } })

    resolveDieCollisions([a, b], {
      applyImpulse: true,
      floorY: 0.115,
      wallX: 0.43,
      wallZ: 0.35,
    })

    expect(a.vel.x).toBe(-1)
    expect(b.vel.x).toBe(1)
  })

  it('relaxes target resting slots so settled dice remain separated inside walls', () => {
    const dice = [
      makeDie({ targetPos: { x: 0, y: 0.115, z: 0 }, radius: 0.12 }),
      makeDie({ targetPos: { x: 0.02, y: 0.115, z: 0 }, radius: 0.12 }),
      makeDie({ targetPos: { x: 0, y: 0.115, z: 0.02 }, radius: 0.12 }),
    ]

    separateTargetSlots(dice, 0.43, 0.35, 0.015)

    for (let i = 0; i < dice.length; i++) {
      expect(Math.abs(dice[i].targetPos.x)).toBeLessThanOrEqual(0.43)
      expect(Math.abs(dice[i].targetPos.z)).toBeLessThanOrEqual(0.35)
      for (let j = i + 1; j < dice.length; j++) {
        const dist = Math.hypot(
          dice[j].targetPos.x - dice[i].targetPos.x,
          dice[j].targetPos.z - dice[i].targetPos.z
        )
        expect(dist).toBeGreaterThanOrEqual(0.24)
      }
    }
  })
})

import { describe, expect, it } from "vitest"
import {
  TAU,
  add,
  angle,
  append,
  clamp,
  clock,
  dist,
  dot,
  hash,
  mix,
  noise,
  offset,
  rng,
  rotate,
  scale,
  smooth,
  toward,
  type Quat,
  type Vec,
} from "../src/core/math"

describe("core/math", () => {
  it("clamps, mixes, and smoothsteps values accurately", () => {
    expect(clamp(-0.5)).toBe(0)
    expect(clamp(0.35)).toBeCloseTo(0.35, 8)
    expect(clamp(1.8)).toBe(1)
    expect(clamp(15, -10, 10)).toBe(10)
    expect(clamp(-15, -10, 10)).toBe(-10)

    expect(mix(10, 20, 0)).toBe(10)
    expect(mix(10, 20, 0.25)).toBeCloseTo(12.5, 8)
    expect(mix(10, 20, 1)).toBe(20)

    expect(smooth(-1)).toBe(0)
    expect(smooth(0)).toBe(0)
    expect(smooth(0.5)).toBeCloseTo(0.5, 8)
    expect(smooth(1)).toBe(1)
    expect(smooth(2)).toBe(1)
    expect(smooth(0.25)).toBeLessThan(smooth(0.75))
  })

  it("computes planar geometry and wraps angles consistently", () => {
    const origin = { x: 3, z: -4 }
    const yaw = 1.15
    const step = 7.5
    const target = offset(origin, yaw, step)

    expect(dist(origin, target)).toBeCloseTo(step, 8)
    expect(toward(origin, target)).toBeCloseTo(yaw, 8)

    expect(angle(0)).toBeCloseTo(0, 8)
    expect(angle(TAU + 0.42)).toBeCloseTo(0.42, 8)
    expect(angle(-TAU - 0.42)).toBeCloseTo(-0.42, 8)
    expect(Math.abs(angle(Math.PI * 3))).toBeCloseTo(Math.PI, 8)
  })

  it("performs 3D vector arithmetic and quaternion rotations while preserving length", () => {
    const a: Vec = { x: 1, y: -2, z: 3 }
    const b: Vec = { x: -4, y: 5, z: 2 }

    expect(add(a, b)).toEqual({ x: -3, y: 3, z: 5 })
    expect(scale(a, 2.5)).toEqual({ x: 2.5, y: -5, z: 7.5 })
    expect(dot(a, b)).toBe(-4 - 10 + 6)

    const identity: Quat = { x: 0, y: 0, z: 0, w: 1 }
    expect(rotate(identity, a)).toEqual(a)

    // 90 degrees about +Y rotates +Z into +X
    const half = Math.PI / 4
    const rotY90: Quat = { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }
    const rotated = rotate(rotY90, { x: 0, y: 0, z: 1 })
    expect(rotated.x).toBeCloseTo(1, 8)
    expect(rotated.y).toBeCloseTo(0, 8)
    expect(rotated.z).toBeCloseTo(0, 8)

    const normBefore = Math.hypot(a.x, a.y, a.z)
    const arbitrary = rotate(rotY90, a)
    const normAfter = Math.hypot(arbitrary.x, arbitrary.y, arbitrary.z)
    expect(normAfter).toBeCloseTo(normBefore, 8)
  })

  it("produces deterministic hashes, uniform PRNG streams, and C1-continuous value noise", () => {
    const h1 = hash(42, 10, -7)
    const h2 = hash(42, 10, -7)
    const h3 = hash(43, 10, -7)
    expect(h1).toBe(h2)
    expect(h1).not.toBe(h3)
    expect(h1).toBeGreaterThanOrEqual(0)
    expect(h1).toBeLessThan(2 ** 32)

    const r1 = rng(1337)
    const r2 = rng(1337)
    let sum = 0
    for (let i = 0; i < 500; i++) {
      const v1 = r1()
      const v2 = r2()
      expect(v1).toBe(v2)
      expect(v1).toBeGreaterThanOrEqual(0)
      expect(v1).toBeLessThan(1)
      sum += v1
    }
    expect(sum / 500).toBeGreaterThan(0.42)
    expect(sum / 500).toBeLessThan(0.58)

    // Value noise stays within [-1, 1] and continuous across integer grid lines
    for (let i = -20; i <= 20; i++) {
      const n = noise(42, i * 0.37, -i * 0.61)
      expect(n).toBeGreaterThanOrEqual(-1)
      expect(n).toBeLessThanOrEqual(1)
    }
    const leftOfEdge = noise(42, 3.9999, -2.5)
    const rightOfEdge = noise(42, 4.0001, -2.5)
    expect(Math.abs(leftOfEdge - rightOfEdge)).toBeLessThan(1e-3)
  })

  it("maintains bounded history buffers and formats simulation clocks", () => {
    const buf: number[] = []
    for (let i = 1; i <= 5; i++) append(buf, i, 3)
    expect(buf).toEqual([3, 4, 5])

    expect(clock(0)).toBe("00:00:00")
    expect(clock(59.9)).toBe("00:00:59")
    expect(clock(3661.4)).toBe("01:01:01")
  })
})

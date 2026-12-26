import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { defaults } from "../src/core/config"
import { initPhysics, Physics, radius } from "../src/physics/engine"
import { axle, stopped } from "../src/robot/interfaces"
import { Land, type Surface } from "../src/terrain/land"
import { generate, obstacle } from "../src/world/generate"

const instances: Physics[] = []
function track(phy: Physics) {
  instances.push(phy)
  return phy
}

beforeAll(async () => {
  await initPhysics()
})

afterEach(() => {
  while (instances.length) instances.pop()?.close()
})

const flatLand = () => new Land({ ...defaults, biome: "Warehouse", seed: 42 })

const drySurface: Surface = {
  biome: "Warehouse",
  road: 1,
  slope: 0,
  mu: 0.93,
  drag: 0.046,
  material: "Concrete",
}

const iceSurface: Surface = {
  biome: "Snow",
  road: 0,
  slope: 0,
  mu: 0.11,
  drag: 0.025,
  material: "Ice",
}

describe("physics/engine", () => {
  it("settles the 6-wheel chassis onto flat ground with all wheels in contact and upright pose", () => {
    const land = flatLand()
    const phy = track(new Physics(land))
    const emptyChunk = { ...generate(land, 0, 0), obstacles: [] }
    phy.attach(emptyChunk)

    expect(phy.wheels).toHaveLength(axle.length)
    expect(radius).toBeCloseTo(0.36, 6)

    for (let i = 0; i < 90; i++) {
      phy.step(stopped(), drySurface)
    }

    const pose = phy.pose()
    expect(pose.y).toBeGreaterThan(0.5)
    expect(pose.y).toBeLessThan(0.8)
    expect(Math.abs(pose.roll)).toBeLessThan(0.05)
    expect(Math.abs(pose.pitch)).toBeLessThan(0.05)
    expect(phy.wheels.every((w) => w.contact)).toBe(true)
    expect(phy.collided).toBe(false)
    expect(phy.impact).toBe(false)
  })

  it("accelerates, brakes, steers differentially, and tracks energy consumption", () => {
    const land = flatLand()
    const phy = track(new Physics(land))
    phy.attach({ ...generate(land, 0, 0), obstacles: [] })

    // Settle for 0.5s
    for (let i = 0; i < 30; i++) phy.step(stopped(), drySurface)
    const energyAtRest = phy.energy

    // Accelerate straight forward (initial yaw faces -Z)
    for (let i = 0; i < 120; i++) phy.step({ speed: 3, turn: 0 }, drySurface)
    const velMoving = phy.body.linvel()
    expect(velMoving.z).toBeLessThan(-2.3)
    expect(phy.energy).toBeGreaterThan(energyAtRest)

    // Brake back to near standstill
    for (let i = 0; i < 100; i++) phy.step(stopped(), drySurface)
    const velStopped = phy.body.linvel()
    expect(Math.hypot(velStopped.x, velStopped.z)).toBeLessThan(0.08)

    // Differential turn produces yaw change and distinct left/right wheel speeds
    const yawBefore = phy.pose().yaw
    for (let i = 0; i < 90; i++) phy.step({ speed: 1.4, turn: 1.2 }, drySurface)
    const yawAfter = phy.pose().yaw
    expect(Math.abs(yawAfter - yawBefore)).toBeGreaterThan(0.2)

    const leftWheel = phy.wheels.find((_, idx) => axle[idx].x < 0)!
    const rightWheel = phy.wheels.find((_, idx) => axle[idx].x > 0)!
    expect(leftWheel.speed).toBeGreaterThan(rightWheel.speed)
  })

  it("exhibits higher slip and lower ground acceleration on ice than on dry concrete", () => {
    const runBurst = (surface: Surface) => {
      const land = flatLand()
      const phy = track(new Physics(land))
      phy.attach({ ...generate(land, 0, 0), obstacles: [] })
      for (let i = 0; i < 30; i++) phy.step(stopped(), surface)
      let peakSlip = 0
      for (let i = 0; i < 60; i++) {
        phy.step({ speed: 3.2, turn: 0 }, surface)
        peakSlip = Math.max(peakSlip, phy.slip)
      }
      const v = phy.body.linvel()
      return { speed: Math.hypot(v.x, v.z), peakSlip }
    }

    const dry = runBurst(drySurface)
    const icy = runBurst(iceSurface)
    expect(dry.speed).toBeGreaterThan(icy.speed)
    expect(icy.peakSlip).toBeGreaterThan(dry.peakSlip)
  })

  it("manages chunk/obstacle lifecycles, raycasts, collisions, snapshots, and rollover recovery", () => {
    const land = flatLand()
    const phy = track(new Physics(land))
    const wall = obstacle(land, "wall-1", "barrier", 0, -5.5, 8, 1, 2)
    const mover = {
      ...obstacle(land, "mover-1", "truck", 6, -4, 1.7, 1.3, 1.5),
      motion: { origin: 6, axis: "x" as const, span: 3, rate: 0.5 },
    }
    const chunk = { ...generate(land, 0, 0), obstacles: [wall, mover] }
    phy.attach(chunk)

    expect(phy.floors.has(chunk.key)).toBe(true)
    expect(phy.solids.size).toBe(2)
    expect(phy.movers.has("mover-1")).toBe(true)
    expect(() => phy.insert(wall)).toThrow(/Duplicate collider/)

    // Advance 1 physics tick so Rapier updates its scene query pipeline, then raycast toward -Z
    phy.step(stopped(), drySurface)
    const hitDist = phy.ray({ x: 0, y: 0.8, z: -0.5 }, { x: 0, y: 0, z: -1 }, 12)
    expect(hitDist).toBeCloseTo(4.5, 1)

    // Move kinematic obstacle and advance simulation until rover impacts barrier
    phy.move({ ...mover, x: 7.5 })
    for (let i = 0; i < 180; i++) {
      phy.step({ speed: 3, turn: 0 }, drySurface)
    }
    expect(phy.impact).toBe(true)
    expect(phy.pose().z).toBeGreaterThan(-4.6)

    // Snapshot round-trip into a fresh Physics world
    const snap = phy.snapshot()
    const restored = track(new Physics(land, snap))
    expect(restored.pose().x).toBeCloseTo(snap.pose.x, 6)
    expect(restored.pose().z).toBeCloseTo(snap.pose.z, 6)
    expect(restored.wheels).toEqual(snap.wheels)

    // Rollover upright reset clears velocity and places rover above terrain
    phy.right({ x: 2, z: 3 }, 0.5)
    expect(phy.pose().x).toBeCloseTo(2, 6)
    expect(phy.pose().z).toBeCloseTo(3, 6)
    expect(phy.body.linvel()).toEqual({ x: 0, y: 0, z: 0 })
    expect(phy.body.angvel()).toEqual({ x: 0, y: 0, z: 0 })

    // Detaching chunk cleans up all colliders and kinematic bodies
    phy.detach(chunk)
    expect(phy.floors.size).toBe(0)
    expect(phy.solids.size).toBe(0)
    expect(phy.movers.size).toBe(0)
    expect(phy.materials.size).toBe(0)
  })
})

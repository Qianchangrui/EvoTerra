import { beforeAll, expect, test } from "vitest"
import { Simulation } from "../src/simulation/simulation"
import { initPhysics } from "../src/physics/engine"
import { defaults, DT } from "../src/core/config"
import { report } from "../src/experiments/export"
import { precisionPolicy } from "../src/robot/precision"
import { Grid, cell, point } from "../src/mapping/grid"
import { validateSnapshot } from "../src/storage/validate"
import { mapFrame } from "../src/workers/frames"

beforeAll(initPhysics)
test("restored moving geometry agrees with its collider and is not rewound on stream refresh", () => {
  const sim = new Simulation({ biome: "Urban", events: false })
  try {
    sim.run(2)
    const state = sim.snapshot()
    const copy = new Simulation({}, structuredClone(state))
    try {
      const b = copy.events.moving[0]
      expect(Math.abs(b.x - b.motion!.origin)).toBeGreaterThan(0.5)
      const collider = copy.phy.movers.get(b.id)!
      expect(collider.translation().x).toBeCloseTo(b.x, 4)
      copy.run(2)
      const x = b.x
      copy.events.refresh()
      expect(b.x).toBe(x)
      expect(collider.translation().x).toBeCloseTo(b.x, 4)
      state.events.positions[0][1].x = NaN
      expect(() => validateSnapshot(state)).toThrow("Invalid moving obstacle pose")
    } finally {
      copy.close()
    }
  } finally {
    sim.close()
  }
})
test("replaceable policy receives observations only, cannot overwrite the simulator's packet and has bounded commands", () => {
  let called = 0
  const sim = new Simulation({}, undefined, undefined, {
    id: "test-policy",
    infer(input) {
      expect(Object.keys(input).sort()).toEqual(["observation", "parameters", "suggested", "waypoints"])
      expect(input.observation).not.toHaveProperty("seed")
      expect(input.observation).not.toHaveProperty("world")
      input.observation.pose.x = 2341
      input.parameters.speed = 56
      called++
      return { speed: 23, turn: 32 }
    },
  })
  try {
    sim.advance()
    expect(called).toBe(1)
    expect(sim.obs!.pose.x).toBeCloseTo(0, 1)
    expect(sim.command.speed).toBe(3.1)
    expect(sim.command.turn).toBe(1.48)
    expect(report(sim).motionPolicy).toBe("test-policy")
  } finally {
    sim.close()
  }
  const second = new Simulation({}, undefined, undefined, precisionPolicy)
  try {
    second.run(2)
    expect(second.metrics.distance).toBeGreaterThan(1)
  } finally {
    second.close()
  }
})
test("weather and dropout change real observations; encoder mode accumulates pose error", () => {
  const sim = new Simulation({ localization: "Encoders", events: false })
  try {
    sim.run(1)
    const clear = sim.obs!,
      mu = clear.surface.mu,
      range = clear.range
    expect(clear.scan).toHaveLength(108)
    sim.events.changeWeather("Rain")
    sim.config.dropout = true
    sim.advance()
    const bad = sim.obs!
    expect(bad.scan.length).toBeLessThan(80)
    expect(bad.samples.length).toBeGreaterThan(0)
    expect(bad.range).toBeLessThan(range)
    expect(bad.surface.mu).toBeLessThan(mu)
    expect(Math.abs(bad.pose.z - sim.phy.pose().z)).toBeGreaterThan(0.01)
    expect(sim.phy.world.timestep).toBeCloseTo(DT)
  } finally {
    sim.close()
  }
})
test("encoder drift keeps the belief display centered on its own estimate", () => {
  const sim = new Simulation({ localization: "Encoders" })
  try {
    sim.sensors.state.x = 90
    sim.advance()
    const map = mapFrame(sim)
    expect(map.values.length).toBeGreaterThan(50)
    expect(map.values[0]).toBeGreaterThan(60)
    expect(Math.abs(sim.phy.pose().x)).toBeLessThan(1)
  } finally {
    sim.close()
  }
})
test("temporary belief expires; compressed masks retain revisits", () => {
  const sim = new Simulation()
  try {
    sim.advance()
    const map = new Grid(),
      p = cell({ x: 18, z: 19 })
    map.block(p, 1, 2)
    expect(map.cells.get(p)?.state).toBe("Blocked")
    map.update({ ...sim.obs!, t: 4 })
    expect(map.cells.get(p)?.state).toBe("Free")
    const area = map.area
    map.cells.clear()
    map.update({ ...sim.obs!, t: 5 })
    expect(map.area).toBe(area)
    expect(point(p)).toEqual({ x: 18, z: 19 })
  } finally {
    sim.close()
  }
})
test("invalid imports rejected and a round trip preserves counters", () => {
  expect(() => new Simulation({ ...defaults, seed: 2.5 })).toThrow()
  expect(() => new Simulation({ weights: [0, 0, 0] })).toThrow()
  const sim = new Simulation()
  try {
    sim.run(5)
    const state = sim.snapshot()
    expect(() => validateSnapshot(state)).not.toThrow()
    const restored = new Simulation({}, structuredClone(state))
    try {
      expect(restored.counters()).toEqual({ ...sim.counters(), logs: sim.counters().logs + 1 })
      expect(restored.stats.logs.at(-1)?.text).toBe("Checkpoint restored")
    } finally {
      restored.close()
    }
    state.body.pose.q.w = NaN
    expect(() => validateSnapshot(state)).toThrow()
  } finally {
    sim.close()
  }
})
test("full reset of policy and curriculum retains historical failure evidence", () => {
  const sim = new Simulation()
  try {
    sim.run(16)
    const { area } = sim.metrics,
      failures = sim.stats.memory.length
    expect(sim.learner.state.trials).toBe(1)
    sim.resetLearning()
    expect(sim.learner.state.trials).toBe(0)
    expect(sim.curriculum.state.history).toHaveLength(0)
    expect(sim.metrics.area).toBe(area)
    expect(sim.stats.memory).toHaveLength(failures)
  } finally {
    sim.close()
  }
})
test("an inverted chassis must settle before a scored upright reset", () => {
  const sim = new Simulation({ biome: "Warehouse", events: false })
  try {
    // Test fixture only. The driving policy has no rigid-body reference.
    sim.phy.body.setRotation({ x: 1, y: 0, z: 0, w: 0 }, true)
    sim.run(1.2)
    expect(sim.stats.rollovers).toBe(0)
    sim.run(3)
    expect(sim.stats.rollovers).toBe(1)
    expect(sim.stats.memory[0].symptom).toBe("Rollover")
    expect(Math.abs(sim.phy.pose().roll)).toBeLessThan(0.2)
  } finally {
    sim.close()
  }
})

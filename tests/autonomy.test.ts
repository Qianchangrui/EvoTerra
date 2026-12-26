import { beforeAll, expect, test } from "vitest"
import { readFileSync } from "node:fs"
import { initPhysics } from "../src/physics/engine"
import { Simulation, type Experience } from "../src/simulation/simulation"
import { obstacle } from "../src/world/generate"
import { dist } from "../src/core/math"
import { point } from "../src/mapping/grid"
import { reward } from "../src/learning/bandit"
import { diagnose } from "../src/curriculum/failures"
import { passage } from "../src/navigation/local"

beforeAll(initPhysics)
test("1–3 · selects its own goal, senses a new collidable obstruction and repairs to the same goal", () => {
  const sim = new Simulation({ events: false })
  try {
    sim.run(0.8)
    const path = sim.pilot.path.slice(),
      goal = sim.pilot.goal
    expect(path.length).toBeGreaterThan(7)
    expect(sim.metrics.distance).toBeGreaterThan(0.4)
    expect(sim.obstruct()).toBe(true)
    expect(sim.pilot.path).toEqual(path)
    sim.run(0.2)
    expect(sim.pilot.goal).toBe(goal)
    expect(sim.pilot.path).not.toEqual(path)
    expect(sim.stats.plans["D* Lite"].repairs).toBeGreaterThan(0)
    for (let i = 0; i < 175 && !sim.stats.success; i++) sim.advance()
    expect(sim.stats.success).toBeGreaterThan(0)
    expect(dist(sim.phy.pose(), point(goal!))).toBeLessThan(1.5)
    expect(sim.stats.collisions).toBe(0)
  } finally {
    sim.close()
  }
})
test("2 · chooses a detour around a static crate before its first command", () => {
  const sim = new Simulation({ events: false, planner: "A*" })
  try {
    sim.phy.insert(obstacle(sim.land, "fixed", "crate", 0, -6, 3, 2, 2))
    sim.advance()
    const goal = sim.pilot.goal
    expect(goal).not.toBeNull()
    let lateral = 0
    for (let i = 0; i < 200 && !sim.stats.success; i++) {
      sim.advance()
      if (Math.abs(sim.phy.pose().z + 6) < 1.1) lateral = Math.max(lateral, Math.abs(sim.phy.pose().x))
    }
    expect(lateral).toBeGreaterThan(2.36)
    expect(sim.stats.success).toBeGreaterThan(0)
    expect(dist(sim.phy.pose(), point(goal!))).toBeLessThan(1.5)
    expect(sim.stats.collisions).toBe(0)
  } finally {
    sim.close()
  }
})
test("4, 8–9 · physical cul-de-sacs cause a reverse and increase targeted narrow draws only when enabled", () => {
  for (const adaptive of [false, true]) {
    let prior: Experience | undefined
    for (let i = 0; i < 5; i++) {
      const sim = new Simulation({ adaptive, events: false, seed: 50 + i }, undefined, prior)
      try {
        const w = 1.64 + i * 0.048
        for (const x of [-w, w]) sim.phy.insert(obstacle(sim.land, "side" + x, "barrier", x, 0, 0.42, 7, 2))
        sim.phy.insert(obstacle(sim.land, "end", "barrier", 0, -1.43, 3.9, 0.54, 2))
        sim.run(1.3)
        expect(sim.stats.memory[0].symptom).toBe("Dead end")
        expect(sim.stats.memory[0].cause).toBe("Narrow passage failure")
        expect(sim.stats.memory[0].width).toBeCloseTo(2 * w - 0.42, 1)
        expect(sim.phy.pose().z).toBeGreaterThan(1.66)
        prior = sim.carryExperience()
        if (i === 4) {
          const prob = sim.curriculum.probabilities().Narrow
          const draws = Array.from({ length: 2000 }, (_, n) => sim.curriculum.choose(n))
          if (adaptive) {
            expect(prob).toBeGreaterThan(0.39)
            const target = draws.filter((r) => r.source === "Targeted")
            expect(target.filter((r) => r.challenge === "Narrow").length / target.length).toBeGreaterThan(
              0.35,
            )
          } else {
            expect(prob).toBe(0.2)
            expect(draws.every((r) => r.source === "Base")).toBe(true)
            expect(prior.curriculum.history.length).toBe(0)
          }
        }
      } finally {
        sim.close()
      }
    }
  }
})
test("short frontal returns alone do not constitute a narrow passage", () => {
  const sim = new Simulation({ events: false })
  try {
    sim.phy.insert(obstacle(sim.land, "front", "barrier", 0, -0.5, 10, 0.4, 2))
    sim.advance()
    const o = sim.obs!
    expect(o.scan[0].range).toBeCloseTo(1.3, 1)
    expect(passage(o).width ?? Infinity).toBeGreaterThan(3.9)
    expect(passage({ ...o, scan: o.scan.filter((b) => Math.abs(b.bearing) < 1) }).width).toBeNull()
    expect(
      diagnose(o, {
        kind: "failure",
        symptom: "Collision",
        action: "Rescan",
        goal: null,
        stale: false,
        moving: false,
      }),
    ).toEqual(["Unknown", null])
  } finally {
    sim.close()
  }
})
test("5, 10–11 · continuous physical travel crosses stream boundaries, updates and restores learning", () => {
  const sim = new Simulation()
  try {
    sim.run(110)
    expect(sim.stream.crossed).toBeGreaterThan(2)
    expect(sim.stream.created).toBeGreaterThan(12)
    expect(sim.learner.state.trials).toBeGreaterThan(6)
    expect(new Set(sim.learner.state.updates.map((r) => r.policy)).size).toBeGreaterThan(1)
    const restored = new Simulation({}, JSON.parse(JSON.stringify(sim.snapshot())))
    try {
      expect(restored.learner.state).toEqual(sim.learner.state)
      expect(restored.curriculum.state).toEqual(sim.curriculum.state)
      expect(restored.stats.memory).toEqual(sim.stats.memory)
      expect(restored.pilot.grid.area).toEqual(sim.pilot.grid.area)
      expect(restored.phy.pose().z).toBeCloseTo(sim.phy.pose().z, 4)
      restored.run(2)
      expect(restored.t).toBe(112)
    } finally {
      restored.close()
    }
  } finally {
    sim.close()
  }
}, 20000)
test("7 · observation boundary and occluded wall", () => {
  for (const file of [
    "navigation/pilot",
    "navigation/local",
    "navigation/escape",
    "navigation/planners",
    "mapping/grid",
    "exploration/frontiers",
  ]) {
    expect(readFileSync("src/" + file + ".ts", "utf8")).not.toMatch(
      /from ["']\.\.\/(world|terrain|physics|simulation)\//,
    )
  }
  const sim = new Simulation()
  try {
    sim.phy.insert(obstacle(sim.land, "wall", "barrier", 0, -2, 10, 1, 2))
    sim.advance()
    expect(sim.obs!.scan[0].range).toBeCloseTo(2.5, 1)
    expect(sim.pilot.grid.cells.has(-5 * 1048576)).toBe(false)
    expect(Object.keys(sim.obs!)).not.toContain("world")
  } finally {
    sim.close()
  }
})
test("learning cannot farm a high reward by stopping", () => {
  expect(
    reward({
      distance: 0,
      progress: 0,
      area: 10000,
      unique: 1,
      energy: 0,
      collisions: 0,
      goals: 1,
      failures: 0,
    }),
  ).toBe(-1)
})

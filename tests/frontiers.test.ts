import { beforeAll, expect, test } from "vitest"
import { initPhysics } from "../src/physics/engine"
import { Simulation } from "../src/simulation/simulation"
import { Grid, key, point } from "../src/mapping/grid"
import { mapFrame } from "../src/workers/frames"
import { frontierWindow, rank } from "../src/exploration/frontiers"
import { profiles } from "../src/learning/profiles"
import { Costs } from "../src/navigation/planners"
import { validateSnapshot } from "../src/storage/validate"

beforeAll(initPhysics)

test("the history bit handles negative coordinates, sign bits and separate wheel planes", () => {
  const g = new Grid()
  for (const x of [-33, -32, -1, 0, 31, 32]) {
    for (const z of [-33, -32, -1, 0, 31, 32]) {
      const k = key(x, z)
      expect(g.wasObserved(k)).toBe(false)
      g.penalize(k, 0)
      g.cells.delete(k)
      expect(g.wasObserved(k)).toBe(true)
    }
  }
  const copy = new Grid(JSON.parse(JSON.stringify(g.save())))
  expect(copy.wasObserved(key(-33, 31))).toBe(true)
  expect(copy.wasObserved(key(63, 31))).toBe(false)
  copy.archive.get("1,0")![63] |= 1 << 31
  expect(copy.wasObserved(key(63, 31))).toBe(false)
  expect(copy.cells.size).toBe(0)
})

test("historical gain can change a goal but never opens a route through an evicted cell", () => {
  const s = new Simulation({ events: false })
  try {
    s.advance()
    const o = structuredClone(s.obs!)
    Object.assign(o.pose, { x: 0, z: 0, yaw: Math.PI })
    const grid = new Grid()
    // Previously scanned half-plane. No detailed traversability survives.
    for (let x = -5; x <= 5; x++)
      for (let z = -16; z <= 0; z++) {
        grid.penalize(key(x, z), 0)
        grid.cells.delete(key(x, z))
      }
    for (let z = -11; z <= 11; z++) {
      const k = key(0, z)
      grid.penalize(k, 10)
      grid.cells.get(k)!.failed = 0
    }
    const graph = new Costs()
    graph.update(grid, key(0, 0), profiles[0])
    const before = JSON.stringify(grid.save())
    const choose = (enabled: boolean) => rank(grid, graph, o, profiles[0], new Set(), enabled)[0]
    const a = choose(false),
      b = choose(true)
    expect(point(a).z).toBeLessThan(0)
    expect(point(b).z).toBeGreaterThan(0)
    expect(frontierWindow(grid, a).gain).toBeGreaterThan(0)
    expect(frontierWindow(grid, a, true).gain).toBe(0)
    expect(frontierWindow(grid, b, true).gain).toBeGreaterThan(0)
    expect(frontierWindow(grid, a).n).toBe(49)
    expect(graph.cost(key(0, -10), key(1, -10))).toBe(Infinity)
    expect(JSON.stringify(grid.save())).toBe(before)
  } finally {
    s.close()
  }
})

test("history is a bounded read-only viewer crop and persists separately from its score option", () => {
  const s = new Simulation({ archiveGain: true })
  try {
    s.run(1.4)
    const before = s.snapshot()
    expect(mapFrame(s).history).toBeNull()
    const view = mapFrame(s, true).history!
    expect(view.tiles.length).toBeGreaterThan(0)
    expect(view.tiles.length).toBeLessThanOrEqual(169)
    expect(view.tiles[0].bits.length).toBe(64)
    expect(view.disk?.unseen).toBe(view.disk?.local)
    view.tiles[0].bits.fill(0)
    expect(s.snapshot()).toEqual(before)
    for (const enabled of [true, false, undefined]) {
      const state = structuredClone(before)
      if (enabled === undefined) delete state.config.archiveGain
      else state.config.archiveGain = enabled
      const restored = new Simulation({}, state)
      try {
        expect(restored.pilot.archiveGain).toBe(!!enabled)
        expect(restored.pilot.goal).toBe(s.pilot.goal)
        expect(restored.pilot.grid.archive).toEqual(s.pilot.grid.archive)
      } finally {
        restored.close()
      }
    }
    Object.assign(before.config, { archiveGain: "invalid" })
    expect(() => validateSnapshot(before)).toThrow("frontier history")
  } finally {
    s.close()
  }
})

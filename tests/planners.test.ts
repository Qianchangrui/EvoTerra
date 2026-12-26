import { expect, test } from "vitest"
import { aStar, Costs, DStarLite } from "../src/navigation/planners"
import { key } from "../src/mapping/grid"
import { rng } from "../src/core/math"

test("incremental D* Lite repairs changed edges, including diagonal corners and moving starts", () => {
  const graph = new Costs(),
    planner = new DStarLite(graph),
    random = rng(99)
  for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) graph.weights.set(key(x, z), 1)
  const goal = key(5, 5)
  for (let i = 0; i < 250; i++) {
    const start = key(-5 + (i % 5), -5),
      changed = []
    for (let j = 0; j < 4; j++) {
      const k = key(Math.floor(random() * 13) - 6, Math.floor(random() * 10) - 4)
      if (k === goal) continue
      if (random() < 0.3) graph.weights.delete(k)
      else graph.weights.set(k, 1 + Math.floor(random() * 4) * 0.24)
      changed.push(k)
    }
    const result = planner.plan(start, goal, changed),
      full = aStar(graph, start, goal)
    expect(result.reused).toBe(i > 0)
    if (isFinite(full.cost)) expect(result.cost).toBeCloseTo(full.cost, 7)
    else expect(result.path).toEqual([])
  }
})
test("no diagonal corner cutting", () => {
  const graph = new Costs()
  graph.weights.set(0, 1)
  graph.weights.set(key(1, 1), 1)
  expect(aStar(graph, 0, key(1, 1)).path).toEqual([])
  expect(new DStarLite(graph).plan(0, key(1, 1), []).path).toEqual([])
})

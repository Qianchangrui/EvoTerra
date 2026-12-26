import { expect, test } from "vitest"
import { readComparison, aggregate, type Comparison } from "../src/experiments/comparison"
import collected from "../experiments/evidence/paired.json"

test("dashboard recomputes comparable quantities from all held-out rows", () => {
  const data = readComparison(collected)
  for (const g of collected.groups) {
    const rows = data.rows.filter((r) => r.planner === g.planner && r.mode === g.mode)
    expect(aggregate(rows, "area")).toBeCloseTo(g.meanArea)
    expect(aggregate(rows, "distance")).toBeCloseTo(g.meanDistance)
    expect(aggregate(rows, "latency")).toBeCloseTo(g.weightedPlanningMs)
    expect(aggregate(rows, "success")).toBeCloseTo((100 * g.goals) / (g.goals + g.aborted))
    expect(aggregate(rows, "contacts")).toBeCloseTo((100 * g.collisions) / (g.meanDistance * g.scenarios))
  }
  expect(aggregate([], "success")).toBeNull()
})
test("benchmark reader rejects unpaired, unfrozen or inconsistent results", () => {
  const edits: ((input: Comparison) => void)[] = [
    (d) => d.rows.pop(),
    (d) => (d.rows[1] = d.rows[0]),
    (d) => (d.rows[7].signature = "0".repeat(64)),
    (d) => (d.rows[5].experience = "1".repeat(64)),
    (d) => (d.rows[6].frozen = false),
    (d) => (d.training[0].seed = d.rows[0].seed),
    (d) => (d.rows[2].area = Number.NaN),
    (d) => d.rows[1].simulationSeconds++,
  ]
  for (const edit of edits) {
    const changed = structuredClone(readComparison(collected))
    edit(changed)
    expect(() => readComparison(changed)).toThrow()
  }
})

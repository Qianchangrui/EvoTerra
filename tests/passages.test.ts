import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { beforeAll, expect, test } from "vitest"
import { initPhysics } from "../src/physics/engine"
import { Simulation, type Snapshot } from "../src/simulation/simulation"
import { validateSnapshot } from "../src/storage/validate"
import { generate } from "../src/world/generate"
import { focusedPassage } from "../src/core/config"

const fresh = (): Snapshot =>
  JSON.parse(gunzipSync(readFileSync("experiments/evidence/passage.json.gz")).toString())
beforeAll(initPhysics)

test("a controlled fifth start inherits four scored widths and no commands or map from the new drive", () => {
  const start = fresh()
  expect(start.tick).toBe(0)
  expect(start.pilot.grid.entries).toHaveLength(0)
  expect(start.stats.memory).toHaveLength(0)
  expect(start.curriculum.history.map((r) => r.origin?.seed)).toEqual([50, 51, 52, 53])
  expect(start.curriculum.stats.Narrow.widths).toHaveLength(4)
  const sim = new Simulation({}, start)
  try {
    sim.advance()
    const f = sim.stats.memory[0]
    expect(f.cause).toBe("Narrow passage failure")
    expect(f.width).toBeCloseTo(3.244, 1)
    expect(sim.curriculum.probabilities().Narrow).toBeCloseTo(3 / 7, 10)
    sim.run(1.2)
    expect(sim.phy.pose().z).toBeGreaterThan(2)
    expect(sim.metrics.collisions).toBe(0)
    const stats = sim.curriculum.state
    const transfer = sim.carryExperience()
    expect(transfer.curriculum.history.at(-1)?.origin).toEqual({ seed: 54, drive: 5 })
    expect(transfer.curriculum.stats.Narrow.ids).toEqual([])
    expect(stats.stats.Narrow.ids).toEqual([1])
    expect(stats.history.at(-1)?.origin).toBeUndefined()
    expect(stats.history.at(-1)?.failedWidthMedian).toBeCloseTo(3.06, 2)
    expect(transfer.curriculum.stats.Narrow.widths).toHaveLength(5)
  } finally {
    sim.close()
  }
})

test("targeted physical gaps follow the measured widths, survive reload and stay within practice limits", () => {
  const s = new Simulation({}, fresh())
  try {
    s.advance()
    const next = s.snapshot()
    const restored = new Simulation({}, JSON.parse(JSON.stringify(next)))
    try {
      let placed = 0
      for (let i = 0; i < 120; i++) {
        const r = s.curriculum.choose(i)
        expect(restored.curriculum.choose(i)).toEqual(r)
        if (r.source === "Targeted" && r.challenge === "Narrow") {
          expect(r.passageWidth).toBeGreaterThanOrEqual(focusedPassage.min)
          expect(r.passageWidth).toBeLessThanOrEqual(focusedPassage.max)
          const c = generate(s.land, 1, 0, r)
          const parts = c.obstacles.filter((b) => b.w === 2.1 && b.d === 2.65)
          if (parts.length < 2 || parts[0].z !== parts[1].z) continue
          expect(Math.abs(parts[1].x - parts[0].x) - 2.1).toBeCloseTo(r.passageWidth!, 8)
          placed++
        }
      }
      expect(placed).toBeGreaterThan(0)
    } finally {
      restored.close()
    }
  } finally {
    s.close()
  }
})

test("invalid measured or generated widths and invalid transfer origins fail before physics initialization", () => {
  const bad = fresh()
  bad.curriculum.stats.Narrow.widths = [1]
  expect(() => validateSnapshot(bad)).toThrow(/measured passage/)
  const extra = fresh()
  extra.curriculum.stats.Narrow.widths = Array.from({ length: 13 }, () => 3)
  expect(() => validateSnapshot(extra)).toThrow(/measured passage/)
  const unsafe = fresh()
  unsafe.stream.specs[0][1].passageWidth = 0.15
  expect(() => validateSnapshot(unsafe)).toThrow(/corridor recipe/)
  const provenance = fresh()
  provenance.curriculum.history[1].origin!.drive = 19
  expect(() => validateSnapshot(provenance)).toThrow(/curriculum source/)
})

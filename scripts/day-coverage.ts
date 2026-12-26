import assert from "node:assert/strict"
import { mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { gzipSync } from "node:zlib"
import { frontierWindow } from "../src/exploration/frontiers"
import { initPhysics } from "../src/physics/engine"
import { point } from "../src/mapping/grid"
import { Simulation } from "../src/simulation/simulation"
import { readTrace } from "./trace"

// Repeat the full control sequence. Restarting at an intermediate checkpoint
// would rebuild Rapier contact manifolds and the incremental search queue.
const dir = resolve(process.argv[2] ?? "experiments/runs/coverage-" + Date.now())
const reference = readTrace("experiments/evidence/accelerated-day.jsonl")
assert.equal(reference.length, 288)
mkdirSync(dir, { recursive: true })
assert.equal(readdirSync(dir).length, 0, "Use an empty directory")
const started = new Date().toISOString()
const start = performance.now()
await initPhysics()
const s = new Simulation({ seed: 31415, archiveGain: false })
const grid = s.pilot.grid
const series: number[][] = [],
  targets: number[][] = []
const checks: Record<string, number>[] = []
try {
  for (let tick = 1; tick <= 864000; tick++) {
    s.advance()
    // Record the two gain numerators on the assigned target. Computing
    // a counterfactual score does not switch the live scoring rule.
    if (s.pilot.goal !== null && s.pilot.since === s.t) {
      const k = s.pilot.goal,
        { x, z } = point(k)
      const local = frontierWindow(grid, k).gain,
        unseen = frontierWindow(grid, k, true).gain
      assert(unseen <= local && local > 0)
      targets.push([s.t, x, z, local, unseen, grid.area])
    }
    if (tick % 120 === 0)
      series.push([
        s.t,
        grid.area,
        s.stats.distance,
        s.stats.collisions,
        s.stats.success,
        s.stats.failures,
        s.stream.created,
      ])
    if (tick % 3000 === 0) {
      const original = reference[tick / 3000 - 1]
      const current = {
        sim: s.t,
        ...s.counters(),
        goals: s.stats.success,
        distance: s.stats.distance,
        collisions: s.stats.collisions,
        failures: s.stats.failures,
      }
      for (const [key, value] of Object.entries(current)) {
        assert.equal(value, original[key], "Day mismatch in " + key + " at " + s.t)
      }
      checks.push(current)
      if (tick % 30000 === 0)
        console.log(s.t, grid.area, s.stats.success, ((performance.now() - start) / 1000).toFixed(2))
    }
    if (tick === 843000) {
      writeFileSync(join(dir, "desert.json.gz"), gzipSync(JSON.stringify(s.snapshot())), { flag: "wx" })
    }
  }
  const result = {
    started,
    wallSeconds: (performance.now() - start) / 1000,
    config: s.config,
    targetColumns: ["time", "x", "z", "local", "unseen", "area"],
    seriesColumns: ["time", "area", "distance", "contacts", "goals", "failures", "created"],
    checks,
    targets,
    series,
  }
  writeFileSync(join(dir, "day-coverage.json.gz"), gzipSync(JSON.stringify(result)), { flag: "wx" })
  console.log("Day replay matched", checks.length, "readings with", targets.length, "assignments")
  console.log("Output", dir)
} finally {
  s.close()
}

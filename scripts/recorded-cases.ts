import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { join } from "node:path"
import { createHash } from "node:crypto"
import assert from "node:assert/strict"
import { Simulation, type Snapshot } from "../src/simulation/simulation"
import { initPhysics } from "../src/physics/engine"
import { dist } from "../src/core/math"
import { csv } from "../src/experiments/export"

const dir = process.argv[2] ?? "experiments/runs/cases-" + Date.now()
mkdirSync(dir, { recursive: true })
if (readdirSync(dir).length) throw Error("Use an empty output folder")
const started = new Date().toISOString(),
  start = performance.now()
await initPhysics()

// Paired diagnostics on two selected failures. Each arm receives a fresh copy
// of the full pre-intervention checkpoint including its pending maneuver.
const duration = 120
function testCase(name: string, exitSearch: boolean) {
  const bytes = gunzipSync(readFileSync("experiments/evidence/" + name + ".json.gz"))
  const signature = createHash("sha256").update(bytes).digest("hex")
  const snapshot: Snapshot = JSON.parse(bytes.toString("utf8"))
  snapshot.config.exitSearch = exitSearch
  const s = new Simulation({}, snapshot)
  try {
    const from = s.phy.pose(),
      before = s.metrics
    let maxDisplacement = 0,
      maxSteering = 0,
      firstArrival: number | null = null,
      firstAction: string | null = null
    const trajectory = []
    for (let i = 0; i < duration * 10; i++) {
      s.advance()
      const dt = (i + 1) / 10,
        p = s.phy.pose(),
        steering = s.phy.wheels[0].steering ?? 0
      maxDisplacement = Math.max(maxDisplacement, dist(from, p))
      maxSteering = Math.max(maxSteering, steering)
      if (s.stats.success > before.goals) firstArrival ??= dt
      if (s.stats.failures > before.failures) firstAction ??= s.stats.memory.at(-1)!.action
      if (i % 10 === 9)
        trajectory.push({
          dt,
          x: p.x,
          y: p.y,
          z: p.z,
          yaw: p.yaw,
          steering,
          area: s.pilot.grid.area - before.area,
          arrivals: s.stats.success - before.goals,
          contacts: s.stats.collisions - before.collisions,
        })
    }
    const m = s.metrics
    return {
      name,
      signature,
      exitSearch,
      initial: before.simulationSeconds,
      firstAction,
      firstArrival,
      maxDisplacement,
      maxSteering,
      displacement: dist(from, s.phy.pose()),
      area: m.area - before.area,
      goals: m.goals - before.goals,
      contacts: m.collisions - before.collisions,
      failures: m.failures - before.failures,
      resets: m.rollovers - before.rollovers,
      trajectory,
    }
  } finally {
    s.close()
  }
}
const rows = ["pinned", "forest"].flatMap((name) => [false, true].map((search) => testCase(name, search)))
for (const i of [0, 2]) assert.equal(rows[i].signature, rows[i + 1].signature)
const short = rows.map(({ trajectory: _, ...v }) => v)
writeFileSync(join(dir, "cases.csv"), csv(short))
writeFileSync(
  join(dir, "cases.json"),
  JSON.stringify({ started, duration, wallSeconds: (performance.now() - start) / 1000, rows }, null, 2),
)
console.table(short.map(({ signature: _, ...r }) => r))
console.log("Output", dir)

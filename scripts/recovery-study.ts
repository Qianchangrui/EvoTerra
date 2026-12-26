import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { appendFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { initPhysics } from "../src/physics/engine"
import { Simulation } from "../src/simulation/simulation"
import { BIOMES } from "../src/core/config"
import { csv } from "../src/experiments/export"
import { reserved, training } from "../src/experiments/protocol"

const dir = resolve(process.argv[2] ?? "experiments/runs/recovery-" + Date.now())
mkdirSync(dir, { recursive: true })
if (readdirSync(dir).length) throw Error("Use an empty output directory")
const duration = 1800
const fixed = {
  planner: "D* Lite" as const,
  adaptive: false,
  learning: false,
  events: false,
  evaluation: true,
}
const start = performance.now()
const started = new Date().toISOString()
await initPhysics()

function drive(i: number, exitSearch: boolean) {
  const biome = BIOMES[i],
    seed = 61001 + i
  assert(!reserved(seed) && !training.some((s) => s.seed === seed))
  const sim = new Simulation({ ...fixed, biome, seed, exitSearch })
  try {
    const signature = createHash("sha256")
      .update(
        JSON.stringify(
          [...sim.stream.chunks.values()].map((c) => [
            c.recipe,
            c.obstacles,
            Array.from(sim.land.mesh(c.i, c.j).xyz),
          ]),
        ),
      )
      .digest("hex")
    let exits = 0,
      firstExit: null | number = null,
      lastIncident = 0,
      lastGain = 0,
      maxGap = 0,
      area = 0
    // A progress event requires a cumulative 25 m² since the previous one.
    // This includes sensor coverage by rotation. Displacement is reported separately.
    for (let n = 0; n < duration * 10; n++) {
      sim.advance()
      if (sim.stats.failures !== lastIncident) {
        lastIncident = sim.stats.failures
        if (sim.pilot.escape?.exit) {
          exits++
          firstExit ??= sim.t
        }
      }
      maxGap = Math.max(maxGap, sim.t - lastGain)
      if (sim.pilot.grid.area >= area + 25) {
        area = sim.pilot.grid.area
        lastGain = sim.t
      }
    }
    const m = sim.metrics
    assert.equal(m.simulationSeconds, duration)
    assert.equal(sim.learner.state.trials, 0)
    assert.equal(sim.curriculum.state.draws, 0)
    if (!exitSearch) assert.equal(exits, 0)
    return {
      seed,
      biome,
      signature,
      exitSearch,
      exits,
      firstExit,
      maxGap,
      area: m.area,
      distance: m.distance,
      goals: m.goals,
      aborted: m.aborted,
      contacts: m.collisions,
      contactsPer100m: m.collisionRate,
      failures: m.failures,
      maneuvers: m.recoveries,
      maneuverSuccess: m.recoverySuccess,
      evaluated: m.recoveryEvaluated,
      sustainedRecovery: m.sustainedRecovery,
      rollovers: m.rollovers,
    }
  } finally {
    sim.close()
  }
}

const rows: ReturnType<typeof drive>[] = []
for (let i = 0; i < BIOMES.length; i++) {
  const pair = []
  for (const search of i % 2 ? [true, false] : [false, true]) {
    const row = drive(i, search)
    console.log(row.seed, row.biome, row.exitSearch, row.area, row.contacts, row.exits)
    appendFileSync(join(dir, "runs.jsonl"), JSON.stringify(row) + "\n")
    rows.push(row)
    pair.push(row)
  }
  assert.equal(pair[0].signature, pair[1].signature)
  if (!pair.some((r) => r.exits)) {
    assert.equal(pair[0].area, pair[1].area)
    assert.equal(pair[0].distance, pair[1].distance)
  }
}
const groups = [false, true].map((exitSearch) => {
  const subset = rows.filter((r) => r.exitSearch === exitSearch)
  const sum = (fn: (r: (typeof rows)[number]) => number) => subset.reduce((a, r) => a + fn(r), 0)
  const contacts = sum((r) => r.contacts),
    distance = sum((r) => r.distance)
  return {
    exitSearch,
    meanArea: sum((r) => r.area) / subset.length,
    goals: sum((r) => r.goals),
    contacts,
    distance,
    contactsPer100m: (100 * contacts) / distance,
    exits: sum((r) => r.exits),
    meanMaxGap: sum((r) => r.maxGap) / subset.length,
    sustainedRecovery: sum((r) => r.evaluated * (r.sustainedRecovery ?? 0)) / sum((r) => r.evaluated),
  }
})
const result = { started, wallSeconds: (performance.now() - start) / 1000, duration, fixed, rows, groups }
writeFileSync(join(dir, "recovery.json"), JSON.stringify(result, null, 2))
writeFileSync(join(dir, "recovery.csv"), csv(rows))
console.table(groups)
console.log("Output", dir)

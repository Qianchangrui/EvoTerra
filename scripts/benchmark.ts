import { mkdirSync, writeFileSync, readdirSync } from "node:fs"
import { resolve, join } from "node:path"
import { parseArgs } from "node:util"
import { createHash } from "node:crypto"
import assert from "node:assert/strict"
import { Simulation, type Experience } from "../src/simulation/simulation"
import { initPhysics } from "../src/physics/engine"
import { experiment, heldOut, modes, training } from "../src/experiments/protocol"
import { csv } from "../src/experiments/export"

const { values } = parseArgs({
  options: {
    duration: { type: "string", default: "90" },
    train: { type: "string", default: "120" },
    out: { type: "string" },
  },
})
const length = Number(values.duration),
  budget = Number(values.train)
if (![length, budget].every((n) => Number.isFinite(n) && n > 0)) throw Error("Invalid simulation length")
const dir = resolve(values.out ?? "experiments/runs/benchmark-" + Date.now())
mkdirSync(dir, { recursive: true })
if (readdirSync(dir).length) throw Error("Use an empty output directory to preserve existing runs")
const start = performance.now()
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")
const sceneProof = new Map<number, string>()
type Row = Omit<Simulation["metrics"], "plans"> & {
  mode: string
  planner: string
  calls: number
  repairs: number
  seed: number
  biome: string
  signature: string
  experience: string
  frozen: boolean
  trials: number
  expanded: number
}
const rows: Row[] = [],
  runs: object[] = []
await initPhysics()
for (const planner of ["A*", "D* Lite"] as const) {
  for (const mode of modes) {
    let experience: Experience | undefined
    for (const scene of training) {
      const sim = new Simulation(experiment(mode, planner, scene, false), undefined, experience)
      try {
        sim.run(budget)
        experience = sim.carryExperience()
        runs.push({
          mode,
          planner,
          ...scene,
          updates: experience.bandit.trials,
          draws: experience.curriculum.draws,
          ...sim.metrics,
        })
      } finally {
        sim.close()
      }
    }
    const original = hash(experience)
    for (const scene of heldOut) {
      const sim = new Simulation(
        experiment(mode, planner, scene, true),
        undefined,
        structuredClone(experience),
      )
      try {
        const signature = hash(
          [...sim.stream.chunks.values()].map((c) => [
            c.recipe,
            c.obstacles,
            Array.from(sim.land.mesh(c.i, c.j).xyz),
          ]),
        )
        if (!sceneProof.has(scene.seed)) sceneProof.set(scene.seed, signature)
        assert.equal(signature, sceneProof.get(scene.seed))
        sim.run(length)
        const final = hash({ bandit: sim.learner.state, curriculum: sim.curriculum.state })
        assert.equal(final, original, "Evaluation changed learned state")
        assert.equal(sim.stats.plans[planner === "A*" ? "D* Lite" : "A*"].calls, 0)
        const { plans, ...metrics } = sim.metrics
        const row = {
          mode,
          planner,
          ...scene,
          signature,
          experience: original,
          frozen: original === final,
          ...metrics,
          trials: sim.learner.state.trials,
          calls: plans[planner].calls,
          repairs: plans[planner].repairs,
          expanded: plans[planner].expanded,
        }
        rows.push(row)
        console.log(
          planner,
          mode,
          scene.seed,
          "area",
          metrics.area,
          "goals",
          metrics.goals,
          "failures",
          metrics.failures,
        )
      } finally {
        sim.close()
      }
    }
  }
}
const groups = []
for (const planner of ["A*", "D* Lite"])
  for (const mode of modes) {
    const subset = rows.filter((r) => r.planner === planner && r.mode === mode)
    const sum = (fn: (r: (typeof rows)[number]) => number) => subset.reduce((s, r) => s + fn(r), 0)
    const calls = sum((r) => r.calls)
    const goals = sum((r) => r.goals)
    groups.push({
      planner,
      mode,
      scenarios: subset.length,
      meanArea: sum((r) => r.area) / subset.length,
      meanDistance: sum((r) => r.distance) / subset.length,
      goals,
      aborted: sum((r) => r.aborted),
      collisions: sum((r) => r.collisions),
      failures: sum((r) => r.failures),
      weightedPlanningMs: sum((r) => (r.latency ?? 0) * r.calls) / Math.max(1, calls),
      repairs: sum((r) => r.repairs),
    })
  }
console.table(groups)
writeFileSync(
  join(dir, "results.json"),
  JSON.stringify(
    {
      trainSeconds: budget,
      testSeconds: length,
      wallSeconds: (performance.now() - start) / 1000,
      training: runs,
      rows,
      groups,
    },
    null,
    2,
  ),
)
writeFileSync(join(dir, "results.csv"), csv(rows))
console.log("Output", dir)

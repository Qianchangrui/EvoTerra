import { createReadStream, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import assert from "node:assert/strict"
import type { Snapshot } from "../src/simulation/simulation"
import { validateSnapshot } from "../src/storage/validate"
import type { report } from "../src/experiments/export"
import type { Replay } from "../src/curriculum/failures"
import type { Adjustment } from "../src/curriculum/engine"
import type { LearningUpdate } from "../src/learning/bandit"
import { inspectTrace, readTrace } from "./trace"
import type { ResumeCounters } from "./history"

const dir = process.argv[2]
if (!dir) throw Error("Give the path of a completed headless or browser soak run")
const read = (file: string) => JSON.parse(readFileSync(join(dir, file), "utf8"))
const raw = readTrace(join(dir, "health.jsonl"))
const trace = inspectTrace(raw),
  last = raw.at(-1)!
const result = read("result.json")
assert.equal(trace.started, result.started)
assert(result.wallSeconds >= trace.wall && Date.parse(result.ended) >= Date.parse(trace.lastSample))
async function visit<T>(name: string, callback: (r: T, index: number) => void) {
  const file = join(dir, name + ".jsonl")
  if (!existsSync(file)) return 0
  let n = 0
  const reader = createInterface({ input: createReadStream(file), crlfDelay: Infinity })
  for await (const line of reader) callback(JSON.parse(line), n++)
  return n
}

async function headless(
  r: ReturnType<typeof report> & { initial: number; interrupted: boolean; resumeCounters?: ResumeCounters },
) {
  const state: Snapshot = read("checkpoint.json")
  validateSnapshot(state)
  assert.equal(r.interrupted, false, "Run interrupted before requested completion")
  assert.deepEqual(state.config, r.config)
  assert.deepEqual(state.bandit, r.policy)
  assert.deepEqual(state.curriculum, r.environment)
  assert(Math.abs(state.tick / 60 - trace.simulationSeconds) < 1e-7)
  assert.equal(r.metrics.simulationSeconds, trace.simulationSeconds)
  assert.equal(r.metrics.goals, last.goals)
  assert.equal(r.metrics.area, last.observed)
  assert.equal(r.metrics.distance, last.distance)
  assert.equal(r.metrics.failures, last.failures)
  assert.equal(r.metrics.collisions, last.collisions)
  assert.equal(r.metrics.recoveryEvaluated, last.recoveryEvaluated)
  for (const [k, v] of Object.entries(r.counters)) assert.equal(v, last[k], k)
  let settled = 0,
    resumed = 0,
    completed = 0
  let previousId = 0
  let narrow = 0,
    implausible = 0,
    censored = 0,
    unknown = 0
  const actions: Record<string, number> = {}
  const failures = await visit<Replay>("failures", ({ failure: f, objects }) => {
    assert(f.id > previousId && f.t <= r.metrics.simulationSeconds)
    assert.equal(f.seed, r.config.seed)
    assert(Array.isArray(objects) && f.trajectory.length > 0)
    previousId = f.id
    if (f.challenge === "Narrow") {
      narrow++
      if (f.width == null || f.width < 1.72) implausible++
    }
    if (f.cause === "Unknown") unknown++
    if (f.width == null) censored++
    actions[f.action] = (actions[f.action] ?? 0) + 1
    if (f.result !== "Pending") completed++
    if (f.followUp) {
      assert(f.followUp.t >= f.t + 30 - 1e-6)
      assert.equal(f.followUp.resumed, f.followUp.displacement >= 5 && f.followUp.newArea >= 25)
      settled++
      resumed += Number(f.followUp.resumed)
    }
  })
  const policy = await visit<LearningUpdate>("policy", (row) => {
    assert(row.reward >= -1 && row.reward <= 1)
  })
  const evolution = await visit<Adjustment & { through: { attempts: number; failures: number } }>(
    "evolution",
    (row) => {
      const target = r.environment.stats[row.challenge]
      assert.equal(row.through.attempts + row.followUp.attempts, target.attempts)
      assert.equal(row.through.failures + row.followUp.failures, target.failures)
      assert(row.after.difficulty >= 0.12 && row.after.difficulty <= 0.86)
    },
  )
  const changes = await visit<Adjustment>("curriculum", (row) => assert(row.t <= trace.simulationSeconds))
  assert.equal(changes, evolution)
  const saved = r.resumeCounters
  if (saved) {
    for (const n of Object.values(saved)) assert(Number.isSafeInteger(n) && n >= 0)
    assert(saved.alreadyCompleted <= saved.reopened && saved.reopened <= saved.failures)
  }
  // Only nonzero continuations created by older CLIs lack enough metadata
  // for exact segment reconciliation. New runs always check every total.
  if (saved || r.initial === 0) {
    assert.equal(failures, r.metrics.failures - (saved?.failures ?? 0) + (saved?.reopened ?? 0))
    assert.equal(completed, r.metrics.recoveries - (saved?.recoveries ?? 0) + (saved?.alreadyCompleted ?? 0))
    assert.equal(settled, r.metrics.recoveryEvaluated - (saved?.evaluated ?? 0))
    assert.equal(resumed, state.stats.audit.resumed - (saved?.resumed ?? 0))
    assert.equal(policy, r.policy.trials - (saved?.trials ?? 0))
    assert.equal(
      evolution,
      Object.values(r.environment.stats).reduce((sum, v) => sum + v.attempts, 0) - (saved?.exposures ?? 0),
    )
  }
  const focused = state.stream.specs.map(([, r]) => r).filter((r) => r.passageWidth !== undefined)
  return {
    config: r.config,
    initial: r.initial,
    ...(saved ? { resumeCounters: saved } : {}),
    exactJournalCounts: !!saved || r.initial === 0,
    widthEvidence: {
      recent: state.curriculum.stats.Narrow.widths ?? [],
      cachedTargets: focused.filter((r) => r.source === "Targeted").length,
      cachedRetests: focused.filter((r) => r.source === "Retest").length,
    },
    metrics: r.metrics,
    exposures: Object.fromEntries(
      Object.entries(r.environment.stats).map(([name, { attempts, failures, difficulty }]) => [
        name,
        { attempts, failures, difficulty, posterior: (failures + 1) / (attempts + 5) },
      ]),
    ),
    failureEvidence: { unknown, narrow, implausible, censored, actions },
    journals: { failures, completed, settled, resumed, policy, evolution },
  }
}

function browser() {
  assert.equal(result.samples, raw.length)
  assert.equal(result.simulatedAtLastSample, trace.simulationSeconds)
  assert.deepEqual(result.errors, [])
  return {
    browser: result.browser,
    speed: last.speed,
    quality: last.quality,
    errors: result.errors,
    warnings: result.warnings,
  }
}
const audit = {
  ...trace,
  ended: result.ended,
  wallSeconds: result.wallSeconds,
  ...(result.browser ? browser() : await headless(result)),
}
const output = JSON.stringify(audit, null, 2)
if (process.argv[3]) writeFileSync(process.argv[3], output, { flag: "wx" })
console.log(output)

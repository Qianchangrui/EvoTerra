import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { gunzipSync } from "node:zlib"
import { readComparison, aggregate, algorithms } from "../src/experiments/comparison"
import { modes, heldOut, training } from "../src/experiments/protocol"
import { csv } from "../src/experiments/export"
import { validateSnapshot } from "../src/storage/validate"
import { inspectTrace, readTrace } from "./trace"
import { checkFrontierStudy, checkDayCoverage } from "./verify-frontiers"

const folder = "experiments/evidence"
const source = (name: string) => join(folder, name)
const read = (name: string) => JSON.parse(readFileSync(source(name + ".json"), "utf8"))
const normalize = (s: string) => s.replaceAll("\r\n", "\n").trimEnd()
function checkCsv(name: string, rows: object[]) {
  assert.equal(
    normalize(readFileSync(source(name + ".csv"), "utf8")),
    normalize(csv(rows)),
    name + " CSV differs from JSON",
  )
}

// Assert consistency of published evidence. Rerunning trials is a distinct task.
const paired = read("paired")
const first = readComparison(paired),
  repeat = readComparison(read("repeat"))
const withoutTime = (v: unknown) =>
  JSON.stringify(v, (k, x) => (["latency", "ms"].includes(k) ? undefined : x))
assert.equal(withoutTime(first.training), withoutTime(repeat.training), "Training measurements differ")
assert.equal(withoutTime(first.rows), withoutTime(repeat.rows), "Evaluation measurements differ")
const afterFix = readComparison(read("post-fix"))
assert.equal(withoutTime(first.training), withoutTime(afterFix.training))
assert.equal(withoutTime(first.rows), withoutTime(afterFix.rows))
const afterHistory = readComparison(read("frontier-default"))
assert.equal(withoutTime(first.training), withoutTime(afterHistory.training))
assert.equal(withoutTime(first.rows), withoutTime(afterHistory.rows))
const geometry = read("geometry")
assert.deepEqual(
  geometry.map((g: { after: { t: number } }) => g.after.t),
  [86400, 21600],
)
for (const g of geometry) {
  assert.deepEqual(g.before, g.after)
  assert(g.after.allRetained && g.after.disconnected === 0 && g.after.created === g.after.retained)
  assert.equal(
    g.after.retained,
    read(g.after.t === 86400 ? "accelerated-day" : "accelerated-6h").distribution.recipes.last,
  )
}
const reservedSeeds = new Set<number>(heldOut.map((s) => s.seed))
assert(training.every((a) => !reservedSeeds.has(a.seed)))
assert.equal(paired.groups.length, algorithms.length * modes.length)
for (const planner of algorithms)
  for (const mode of modes) {
    const rows = first.rows.filter((r) => r.planner === planner && r.mode === mode)
    const items = paired.groups.filter(
      (g: { mode: string; planner: string }) => g.mode === mode && g.planner === planner,
    )
    assert.equal(items.length, 1)
    const g = items[0]
    assert.equal(rows.length, g.scenarios)
    assert.equal(aggregate(rows, "area"), g.meanArea)
    assert.equal(aggregate(rows, "distance"), g.meanDistance)
    assert.equal(aggregate(rows, "latency"), g.weightedPlanningMs)
    for (const key of ["goals", "aborted", "collisions"] as const)
      assert.equal(
        rows.reduce((a, r) => a + r[key], 0),
        g[key],
      )
  }
checkCsv("paired", first.rows)
console.log("Paired study: 24 training and 32 held-out episodes, repeat, split, geometry and group summaries")

const probes = read("probes")
for (const drive of [probes.staticDrive, probes.detour]) {
  assert(drive.miss < 1.5 && drive.collisions === 0 && drive.elapsed > 0)
}
assert(probes.detour.repairs > 0)
assert.notDeepEqual(probes.detour.original, probes.detour.route)
assert.equal(probes.metrics.area, probes.restored.area)
assert.equal(probes.learning.length, probes.restored.policy)
assert.equal(probes.counters.chunks, 9)
assert(probes.counters.crossings >= 3)
for (const run of probes.narrow) {
  assert.equal(run.cases.length, 5)
  for (const f of run.cases) {
    assert(Math.abs(f.gap - f.measured) < 0.05 && f.displacementZ > 0.6)
    assert.equal(f.cause, "Narrow passage failure")
  }
  assert.equal(
    Object.values<number>(run.counts).reduce((s, n) => s + n, 0),
    2000,
  )
  assert.equal(
    Object.values<number>(run.sources).reduce((s, n) => s + n, 0),
    2000,
  )
}
assert(probes.narrow[1].probabilities.Narrow > probes.narrow[0].probabilities.Narrow)
console.log("Physical probes: arrivals, repair, five corridor widths per branch and checkpoint continuity")

type Placement = {
  id: string
  biome: string
  source: string
  challenge: string
  requested?: number
  gaps: number[]
  reachable: number
}
type WindowSweep = { cells: Placement[]; narrow: number; passages: number; belowThreshold: number }
const prior = read("corridor-before")
const tight = (cells: Placement[]) => cells.filter((c) => c.gaps.filter((g) => g < 3.9).length >= 2).length
for (let i = 0; i < 2; i++) {
  const run = probes.narrow[i]
  assert.deepEqual(run.cases, prior.narrow[i].cases)
  assert.deepEqual(run.counts, prior.narrow[i].counts)
  const { open, trapped, openRuns } = run.generated
  assert.equal(openRuns.length, 5)
  for (const c of openRuns) {
    assert.equal(c.exposures, 0)
    for (const f of c.failures) assert(f.cause === "Unknown" && f.challenge === null)
  }
  for (const w of [open, trapped] as WindowSweep[]) {
    assert.equal(w.cells.length, 312)
    assert.equal(new Set(w.cells.map((c) => c.id)).size, 312)
    assert.equal(w.narrow, w.cells.filter((c) => c.challenge === "Narrow").length)
    assert.equal(w.passages, w.cells.filter((c) => c.gaps.length >= 2).length)
    assert.equal(w.belowThreshold, tight(w.cells))
    for (const [k, c] of w.cells.entries()) {
      assert.equal(c.id, Math.floor(k / 3) + 2 + "," + ((k % 3) - 1))
      assert(c.reachable > 0 && c.reachable <= 1)
      if (c.requested !== undefined) {
        assert(c.challenge === "Narrow" && c.requested >= 2.5 && c.requested <= 3.76)
        assert(c.gaps.every((g) => Math.abs(g - c.requested!) < 1e-6))
      }
    }
  }
  assert.deepEqual(open.cells, prior.narrow[i].generated.open.cells)
  if (i === 0) assert.deepEqual(open, trapped)
  else {
    assert(trapped.belowThreshold > open.belowThreshold)
    assert(tight(prior.narrow[i].generated.trapped.cells) < open.belowThreshold)
    assert.equal(trapped.narrow, prior.narrow[i].generated.trapped.narrow)
  }
}
const passage = JSON.parse(gunzipSync(readFileSync(source("passage.json.gz"))).toString())
validateSnapshot(passage)
assert.equal(passage.tick, 0)
assert.equal(passage.config.seed, 54)
assert.equal(passage.curriculum.stats.Narrow.failures, 4)
assert.deepEqual(
  passage.curriculum.stats.Narrow.widths,
  probes.narrow[1].cases.slice(0, 4).map((c: { measured: number }) => c.measured),
)
assert.equal(passage.stats.memory.length, 0)
console.log("Passage study: 312 matched positions in four branches, original failure and pre-drive state")
type Territory = { seed: number; biome: string; adaptive: boolean; open: WindowSweep; trapped: WindowSweep }
const territories: Territory[] = JSON.parse(
  gunzipSync(readFileSync(source("spatial.json.gz"))).toString(),
).extended
const priorTerritories: Territory[] = JSON.parse(
  gunzipSync(readFileSync(source("spatial-before.json.gz"))).toString(),
).extended
assert.equal(territories.length, 16)
const deltas = []
for (const [i, t] of territories.entries()) {
  assert(t.seed === 76001 + (i % 8) && t.adaptive === i >= 8 && !reservedSeeds.has(t.seed))
  assert.equal(t.seed, priorTerritories[i].seed)
  if (!t.adaptive) assert.deepEqual(t.open, t.trapped)
  for (const k of ["open", "trapped"] as const) {
    const m = t[k]
    assert.equal(m.cells.length, 312)
    assert.equal(m.narrow, m.cells.filter((c) => c.challenge === "Narrow").length)
    assert.equal(m.passages, m.cells.filter((c) => c.gaps.length >= 2).length)
    assert.equal(m.belowThreshold, tight(m.cells))
    for (const [j, c] of m.cells.entries()) {
      const old = priorTerritories[i][k].cells[j]
      assert.equal(c.id, t.open.cells[j].id)
      assert(c.reachable > 0 && c.reachable <= 1)
      if (old.reachable === 0) {
        assert.deepEqual({ ...old, reachable: c.reachable }, c)
        deltas.push([t.seed, k, c.id, c.reachable])
      } else assert.deepEqual(c, old)
    }
  }
}
assert.deepEqual(deltas, [
  [76006, "open", "32,1", 1],
  [76006, "trapped", "32,1", 1],
])
checkCsv(
  "spatial",
  territories.map(({ adaptive, seed, biome, open, trapped }) => ({
    adaptive,
    seed,
    biome,
    locations: open.cells.length,
    openRecipes: open.narrow,
    trappedRecipes: trapped.narrow,
    openPairs: open.passages,
    trappedPairs: trapped.passages,
    openBelow: open.belowThreshold,
    trappedBelow: trapped.belowThreshold,
    gain: trapped.belowThreshold - open.belowThreshold,
  })),
)
console.log("Spatial check: eight additional seeds, all locations and both controls, pre/post thinning")

type Stop = {
  launch: object
  row: {
    command: number
    mu: number
    startSpeed: number
    stopSeconds: number
    stopMetres: number
    peakSlip: number
  }
  trace: { step: number; speed: number; distance: number; slip: number }[]
}
const braking = read("braking")
const stops: Stop[] = braking.runs
assert.equal(stops.length, 12)
assert.equal(braking.dt, 1 / 60)
assert.equal(braking.threshold, 0.05)
assert.equal(braking.holdSteps, 30)
for (const command of [1, 2, 3]) {
  const group = stops.filter((s) => s.row.command === command)
  assert.deepEqual(
    group.map((s) => s.row.mu),
    [0.93, 0.45, 0.22, 0.11],
  )
  for (const { launch, row, trace } of group) {
    assert.deepEqual(launch, group[0].launch)
    assert.equal(row.startSpeed, group[0].row.startSpeed)
    assert(row.startSpeed > command * 0.95)
    const start = trace.length - braking.holdSteps
    assert(start > 0)
    assert(trace[start - 1].speed >= braking.threshold)
    assert(trace.slice(start).every((s) => s.speed < braking.threshold))
    assert.equal(row.stopSeconds, trace[start].step * braking.dt)
    assert.equal(row.stopMetres, trace[start].distance)
    assert.equal(row.peakSlip, Math.max(...trace.map((s) => s.slip)))
    assert(trace.every((s, i) => s.step === i + 1 && s.distance >= 0))
  }
  assert(group[0].row.stopMetres < group[3].row.stopMetres)
}
checkCsv(
  "braking",
  stops.map((s) => s.row),
)
console.log("Braking: matched six-wheel launches, stopping thresholds and per-tick traces")

const capacity = read("capacity")
assert.equal(capacity.steps, 3200)
assert.equal(capacity.interval, 100)
assert.equal(capacity.samples.length, 33)
for (const [i, s] of capacity.samples.entries()) {
  assert.equal(s.i, i * capacity.interval)
  assert.equal(s.created, 9 + 3 * s.i)
  assert.equal(s.active, 9)
  assert.equal(s.recipes, Math.min(s.created, 8192))
  assert.equal(s.masks, Math.min(s.created, 4096))
  assert(s.shapes <= capacity.maxShapes && s.bodies <= capacity.maxBodies)
}
assert.deepEqual(capacity.afterDetach, { colliders: 1, bodies: 1, obstacles: 0 })
assert.deepEqual(capacity.returnToOrigin, {
  created: 9618,
  recipes: 8192,
  maskCount: 4096,
  recentDelta: 0,
  evictedDelta: 1,
})
for (const name of ["passage", "pinned", "forest"]) {
  const segment = read("continuation-" + name)
  const snapshot = JSON.parse(gunzipSync(readFileSync(source(name + ".json.gz"))).toString())
  const prev = segment.resumeCounters,
    m = segment.metrics,
    j = segment.journals
  assert.equal(segment.exactJournalCounts, true)
  assert.equal(segment.initial, snapshot.tick / 60)
  assert.equal(segment.simulationSeconds, segment.initial + 42)
  assert.equal(
    prev.exposures,
    Object.values<{ attempts: number }>(snapshot.curriculum.stats).reduce((s, c) => s + c.attempts, 0),
  )
  assert.equal(prev.trials, snapshot.bandit.trials)
  assert.equal(prev.failures, snapshot.stats.failures)
  assert.equal(prev.recoveries, snapshot.stats.recoveries)
  assert.equal(j.failures, m.failures - prev.failures + prev.reopened)
  assert.equal(j.completed, m.recoveries - prev.recoveries + prev.alreadyCompleted)
  assert.equal(j.settled, m.recoveryEvaluated - prev.evaluated)
  assert.equal(j.policy, segment.distribution.trials.last - prev.trials)
  assert.equal(
    j.evolution,
    Object.values<{ attempts: number }>(segment.exposures).reduce((s, c) => s + c.attempts, 0) -
      prev.exposures,
  )
}
console.log("Capacity: mask and recipe eviction, disposal and three reconciled continuation segments")

type Case = {
  name: string
  signature: string
  initial: number
  exitSearch: boolean
  goals: number
  contacts: number
  area: number
  trajectory: { dt: number; arrivals: number; contacts: number; area: number }[]
}
const cases = read("cases")
const flat = []
for (const key of ["forest", "pinned"]) {
  const raw = gunzipSync(readFileSync(source(key + ".json.gz")))
  const state = JSON.parse(raw.toString())
  validateSnapshot(state)
  const matches: Case[] = cases.rows.filter((r: Case) => r.name === key)
  assert.equal(matches.length, 2)
  assert.notEqual(matches[0].exitSearch, matches[1].exitSearch)
  for (const row of matches) {
    assert.equal(row.signature, createHash("sha256").update(raw).digest("hex"))
    assert.equal(row.initial, state.tick / 60)
    assert.equal(row.trajectory.length, cases.duration)
    const last = row.trajectory.at(-1)!
    assert.deepEqual(
      [last.dt, last.arrivals, last.area, last.contacts],
      [cases.duration, row.goals, row.area, row.contacts],
    )
  }
}
for (const { trajectory: _, ...row } of cases.rows as Case[]) flat.push(row)
checkCsv("cases", flat)
const study = read("recovery")
assert.deepEqual(study.rows, read("recovery-repeat").rows)
type Trial = {
  seed: number
  exitSearch: boolean
  signature: string
  area: number
  contacts: number
  distance: number
  goals: number
  maxGap: number
  exits: number
  evaluated: number
  sustainedRecovery: number
}
const rows: Trial[] = study.rows
assert.equal(rows.length, 16)
for (let seed = 61001; seed <= 61008; seed++) {
  const pair = rows.filter((r) => r.seed === seed)
  assert.equal(pair.length, 2)
  assert.equal(pair[0].signature, pair[1].signature)
  assert.notEqual(pair[0].exitSearch, pair[1].exitSearch)
}
for (const g of study.groups) {
  const selected = rows.filter((r) => r.exitSearch === g.exitSearch)
  const sum = (fn: (r: Trial) => number) => selected.reduce((a, r) => a + fn(r), 0)
  assert.equal(g.meanArea, sum((r) => r.area) / 8)
  assert.equal(g.meanMaxGap, sum((r) => r.maxGap) / 8)
  assert.equal(
    g.goals,
    sum((r) => r.goals),
  )
  assert.equal(g.contactsPer100m, (100 * sum((r) => r.contacts)) / sum((r) => r.distance))
  assert.equal(g.sustainedRecovery, sum((r) => r.evaluated * r.sustainedRecovery) / sum((r) => r.evaluated))
}
checkCsv("recovery", rows)
console.log("Recovery: recorded case digests, endpoint deltas and eight development pairs")

for (const name of ["real-time", "accelerated-6h", "accelerated-day", "browser-soak"]) {
  const audit = read(name)
  const trace = inspectTrace(readTrace(source(name + ".jsonl")))
  for (const [key, value] of Object.entries(trace)) assert.deepEqual(audit[key], value, name + " " + key)
  if (name === "real-time" || name === "browser-soak") assert(trace.wall >= 1800)
  if (name === "browser-soak") assert.deepEqual(audit.errors, [])
  else {
    const m = audit.metrics
    assert(audit.exactJournalCounts)
    assert.equal(m.simulationSeconds, trace.simulationSeconds)
    assert.equal(m.goals, trace.distribution.goals.last)
    assert.equal(m.area, trace.distribution.observed.last)
    assert.equal(m.failures, audit.journals.failures)
    assert.equal(m.recoveryEvaluated, audit.journals.settled)
    assert.equal(m.sustainedRecovery, audit.journals.resumed / audit.journals.settled)
    assert.equal(audit.failureEvidence.implausible, 0)
    const exposures = Object.values<{ attempts: number; failures: number; posterior: number }>(
      audit.exposures,
    )
    assert.equal(
      exposures.reduce((n, v) => n + v.attempts, 0),
      audit.journals.evolution,
    )
    for (const v of exposures) {
      assert(v.failures <= v.attempts)
      assert.equal(v.posterior, (v.failures + 1) / (v.attempts + 5))
    }
  }
  if (name === "accelerated-day") assert.equal(trace.simulationSeconds, 86400)
  if (name === "accelerated-6h") assert.equal(trace.simulationSeconds, 21600)
  console.log(
    name,
    trace.samples,
    "samples",
    trace.simulationSeconds,
    "sim seconds",
    audit.wallSeconds.toFixed(2),
    "wall seconds",
  )
}

const revisit = readFileSync(source("revisit.jsonl"), "utf8")
  .trim()
  .split("\n")
  .map((s) => JSON.parse(s))
assert.equal(revisit.length, 75)
for (const [i, v] of revisit.entries()) {
  assert.equal(v.t, 84300 + (i + 1) * 12)
  assert.equal(v.experience.area, 0)
}
const stress = readTrace(source("accelerated-day.jsonl"))
checkFrontierStudy("frontiers", read, checkCsv)
checkFrontierStudy("desert-pair", read, checkCsv)
checkDayCoverage(stress)
const from = stress.find((r) => r.sim === 84300)!,
  to = stress.find((r) => r.sim === 85200)!
assert.equal(to.observed, from.observed)
assert.equal(to.created, from.created)
for (const key of ["goals", "collisions", "failures", "distance"]) {
  const sum = revisit.reduce((n, r) => n + r.experience[key], 0)
  assert(Math.abs(to[key] - from[key] - sum) < 1e-6)
}
const parity = read("clock-parity")
const steps = readFileSync(source("install.jsonl"), "utf8")
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line))
for (const name of [
  "install",
  "dependencies",
  "launcher",
  "build",
  "tests",
  "media",
  "probes",
  "browser",
  "hour",
  "audit-hour",
  "continue",
  "audit-next",
  "passage",
  "audit-passage",
]) {
  const step = steps.find((s) => s.Step === name)
  assert(step && step.ExitCode === 0 && step.WallSeconds > 0)
}
const hour = read("hour"),
  nextHour = read("hour-next")
assert(hour.exactJournalCounts && nextHour.exactJournalCounts)
assert.equal(hour.simulationSeconds, 3600)
assert.equal(nextHour.initial, hour.simulationSeconds)
assert.equal(nextHour.simulationSeconds, 3660)
assert.equal(nextHour.resumeCounters.exposures, hour.journals.evolution)
assert.equal(nextHour.resumeCounters.trials, hour.journals.policy)
assert.equal(nextHour.resumeCounters.failures, hour.journals.failures)
assert.equal(nextHour.resumeCounters.recoveries, hour.journals.completed)
assert.equal(parity.seed, 42)
assert.deepEqual(parity.keys, [
  "observed",
  "goals",
  "distance",
  "collisions",
  "trials",
  "crossings",
  "created",
  "localCells",
  "archive",
  "recipes",
  "events",
  "bodies",
  "shapes",
  "memory",
  "replays",
])
assert.deepEqual(
  parity.comparisons.map((c: { name: string }) => c.name),
  ["real-time", "browser-soak"],
)
for (const c of parity.comparisons) {
  const raw = readTrace(source(c.name + ".jsonl"))
  assert.equal(c.started, raw[0].started)
  assert.equal(c.samples, raw.length)
  assert.equal(c.rows.length, c.samples)
  let match = 0,
    maxDistance = 0,
    first: number | null = null
  for (const [i, r] of raw.entries()) {
    const v = c.rows[i]
    assert.equal(v.step, Math.round((r.t ?? r.sim) * 10))
    assert.equal(v.reference.length, parity.keys.length)
    assert(v.reference.every(Number.isFinite))
    const different = parity.keys.filter(
      (k: string, n: number) => Math.abs(v.reference[n] - r[k]) > (k === "distance" ? 1e-6 : 0),
    )
    assert.deepEqual(v.different, different)
    assert.equal(v.distanceError, Math.abs(v.reference[2] - r.distance))
    if (different.length === 0) match++
    else first ??= v.step
    maxDistance = Math.max(maxDistance, v.distanceError)
  }
  assert.equal(c.match, match)
  assert.equal(c.firstMismatch, first)
  assert.equal(c.maxDistanceError, maxDistance)
  console.log(c.name, match, "of", c.samples, "samples match the independent control-tick reference")
}

const browser = read("browser")
const developerBrowser = read("browser-dev")
assert.deepEqual(developerBrowser.errors, [])
assert.deepEqual(
  developerBrowser.proof.map((r: { name?: string }) => r.name),
  browser.proof.map((r: { name?: string }) => r.name),
)
assert.deepEqual(browser.errors, [])
const frames = new Set(browser.proof.map((p: { name?: string }) => p.name))
for (const name of [
  "follow",
  "first-person",
  "free",
  "cinematic",
  "satellite",
  "sensors",
  "detour",
  "dashboard",
  "archive",
  "incident",
  "benchmark",
  "checkpoint-forest",
  "checkpoint-rocks",
  "checkpoint-passage",
  "passage-history",
  "passages",
  "passages-mobile",
  "frontiers",
  "frontiers-mobile",
  "coverage-history",
  "desert-pair",
])
  assert(frames.has(name))
for (const run of [browser, developerBrowser]) {
  assert(run.proof.some((r: { pairedRows: number }) => r.pairedRows === 360))
  assert(
    run.proof.some(
      (r: { desertStart: number; observed: number; historyToggle: boolean }) =>
        r.desertStart === 84300 && r.observed === 639690 && r.historyToggle,
    ),
  )
}
const measured = browser.proof.find((r: { passageTrial?: number }) => r.passageTrial === 54)
assert.equal(measured.exportedLocations, 312)
assert(Math.abs(measured.measured - probes.narrow[1].cases[4].measured) < 1e-5)
assert(Math.abs(measured.reverse - probes.narrow[1].cases[4].displacementZ) < 1e-5)
assert.equal(browser.proof.filter((p: { goalGain: number }) => p.goalGain > 0).length, 2)
assert.equal(browser.proof.filter((p: { orangePixels: number }) => p.orangePixels > 500).length, 2)
const offline = read("offline")
assert.deepEqual(offline.errors, [])
assert.equal(offline.launch.chunks, 9)
assert(offline.launch.distance > 1 && offline.launch.draws > 0)
assert.equal(offline.cases.length, 4)
assert(offline.cases.some((c: { id: string; start: number }) => c.id === "desert" && c.start === 84300))
for (const c of offline.cases) assert(Math.abs(c.afterStep - c.start - 0.1) < 1e-7)
assert(offline.requests.every((path: string) => path.startsWith("/") && !path.startsWith("//")))
assert(offline.requests.some((path: string) => path.includes("sim.worker-")))
for (const name of ["rendering", "rendering-history"]) {
  const rendering = read(name)
  assert.deepEqual(rendering.errors, [])
  assert.equal(rendering.rows.length, 5)
  for (const row of rendering.rows) {
    assert.equal(row.fps.length, 10)
    assert.equal(row.mean, row.fps.reduce((s: number, v: number) => s + v, 0) / row.fps.length)
  }
  assert.deepEqual(
    rendering.playback.map((row: { requested: number }) => row.requested),
    [0.5, 1, 2, 5, 10],
  )
  for (const row of rendering.playback) assert.equal(row.achieved, (row.final - row.initial) / row.wall)
}
// Each dated run covers the suites that existed when the run was recorded.
// Check the most recent one against the current suite names, including additions.
const currentSuites = readdirSync("tests")
  .filter((n) => n.endsWith(".test.ts"))
  .sort()
for (const [name, suites, expected] of [
  ["tests", 21, 107],
  ["continuous-tests", 23, 125],
] as const) {
  const record = read(name)
  const names = new Set<string>()
  let total = 0
  for (const suite of record.tests) {
    assert(currentSuites.includes(suite.suite))
    assert(!names.has(suite.suite))
    names.add(suite.suite)
    assert.equal(suite.status, "passed")
    assert(suite.tests.length > 0)
    for (const test of suite.tests) {
      assert.equal(test.status, "passed")
      assert(test.name && Number.isFinite(test.durationMs) && test.durationMs >= 0)
      total++
    }
  }
  assert.equal(names.size, suites)
  assert.equal(total, expected)
  assert.equal(total, record.passed)
  assert.equal(record.failed, 0)
  assert.equal(record.skipped, 0)
  if (name === "continuous-tests") assert.deepEqual([...names].sort(), currentSuites)
  console.log(name, total, "recorded unit/integration tests in", names.size, "files")
}

let count = 0
for (const dir of [
  ".",
  "docs",
  "experiments/evidence",
  "experiments/evidence/vln",
  "experiments/evidence/world",
  "algorithms/vln",
]) {
  for (const name of readdirSync(dir).filter((s) => s.endsWith(".md"))) {
    const path = join(dir, name)
    for (const [, link] of readFileSync(path, "utf8").matchAll(/\]\(([^)]+)\)/g)) {
      if (/^(https?:|mailto:|#)/.test(link)) continue
      assert(
        existsSync(join(dirname(path), decodeURIComponent(link.split("#")[0]))),
        "Broken link in " + path + " to " + link,
      )
      count++
    }
  }
}
const media = read("media")
const images = readdirSync("docs/media").filter((s) => s.endsWith(".png"))
assert.equal(images.length, media.images.length)
for (const name of images) {
  const raw = readFileSync(join("docs/media", name))
  const image = media.images.find((r: { file: string }) => r.file === name)
  assert.equal(createHash("sha256").update(raw).digest("hex"), image.sha256)
  assert.deepEqual([raw.readUInt32BE(16), raw.readUInt32BE(20)], [image.width, image.height])
  assert.equal(raw.subarray(1, 4).toString(), "PNG")
  assert(raw.readUInt32BE(16) >= 1280 && raw.readUInt32BE(20) >= 720)
}
const demo = readFileSync("docs/media/drive.webm")
assert.equal(demo.readUInt32BE(), 0x1a45dfa3)
assert.equal(createHash("sha256").update(demo).digest("hex"), media.video.sha256)
assert(media.video.duration > 25 && media.video.seeks.length >= 6)
console.log(count, "local document links checked, gallery and recording present")

import { mkdirSync, readFileSync, writeFileSync, renameSync, appendFileSync, readdirSync } from "node:fs"
import { resolve, join } from "node:path"
import { parseArgs } from "node:util"
import { performance } from "node:perf_hooks"
import { gunzipSync } from "node:zlib"
import { setTimeout as delay } from "node:timers/promises"
import { initPhysics } from "../src/physics/engine"
import { Simulation, type Snapshot } from "../src/simulation/simulation"
import { BIOMES, defaults, type Biome } from "../src/core/config"
import { report, csv } from "../src/experiments/export"
import { RunHistory } from "./history"

const { values: v } = parseArgs({
  options: {
    seed: { type: "string", default: "42" },
    duration: { type: "string", default: "3600" },
    biome: { type: "string", default: "Grassland" },
    planner: { type: "string", default: "dstar" },
    mode: { type: "string", default: "D" },
    out: { type: "string" },
    resume: { type: "string" },
    pace: { type: "string", default: "0" },
    interval: { type: "string", default: "30" },
    quiet: { type: "boolean" },
    encoders: { type: "boolean" },
    "pivot-only": { type: "boolean" },
    gain: { type: "string" },
  },
})
const seconds = Number(v.duration),
  pace = Number(v.pace),
  interval = Number(v.interval)
if (
  ![seconds, pace, interval].every(Number.isFinite) ||
  seconds < 0.1 ||
  pace < 0 ||
  interval < 1 ||
  !BIOMES.includes(v.biome as Biome) ||
  !["astar", "dstar"].includes(v.planner) ||
  (v.gain !== undefined && !["local", "archive"].includes(v.gain)) ||
  !["A", "B", "C", "D"].includes(v.mode)
)
  throw Error("Invalid simulation parameters. See README.md")
const dir = resolve(v.out ?? "experiments/runs/" + new Date().toISOString().replace(/[:.]/g, "-"))
mkdirSync(dir, { recursive: true })
if (readdirSync(dir).length) throw Error("Use an empty output directory to preserve existing runs")
function loadSnapshot(file: string): Snapshot {
  const raw = readFileSync(file)
  const bytes = raw[0] === 31 && raw[1] === 139 ? gunzipSync(raw, { maxOutputLength: 64 * 1024 * 1024 }) : raw
  return JSON.parse(bytes.toString("utf8"))
}
const snapshot = v.resume ? loadSnapshot(v.resume) : undefined
// An explicit override changes only the gain used for future target choices.
// The input file and any currently committed path remain untouched.
if (snapshot && v.gain !== undefined) snapshot.config.archiveGain = v.gain === "archive"
function write(name: string, value: object | string) {
  const dest = join(dir, name)
  writeFileSync(dest + ".tmp", typeof value === "string" ? value : JSON.stringify(value))
  renameSync(dest + ".tmp", dest)
}
await initPhysics()
const s = new Simulation(
  {
    ...defaults,
    seed: Number(v.seed),
    biome: v.biome as Biome,
    planner: v.planner === "astar" ? "A*" : "D* Lite",
    adaptive: "BD".includes(v.mode),
    learning: "CD".includes(v.mode),
    localization: v.encoders ? "Encoders" : "Ideal",
    exitSearch: !v["pivot-only"],
    archiveGain: v.gain === "archive",
  },
  snapshot,
)
let interrupted = false
process.on("SIGINT", () => {
  interrupted = true
})
process.on("SIGTERM", () => {
  interrupted = true
})
const start = performance.now(),
  started = new Date().toISOString(),
  initial = s.t
const elapsed = () => (performance.now() - start) / 1000
let next = interval
const history = new RunHistory(s, dir)
function record(done = false) {
  const { rss, heapUsed, external } = process.memoryUsage()
  const m = s.metrics
  const row = {
    wall: elapsed(),
    sim: s.t,
    started,
    at: new Date().toISOString(),
    rss,
    heapUsed,
    external,
    ...s.counters(),
    goals: m.goals,
    distance: m.distance,
    failures: m.failures,
    collisions: m.collisions,
    recoveryEvaluated: m.recoveryEvaluated,
    sustainedRecovery: m.sustainedRecovery,
    biome: s.obs?.surface.biome,
    mode: s.pilot.mode,
  }
  appendFileSync(join(dir, "health.jsonl"), JSON.stringify(row) + "\n")
  if (!v.quiet || done) console.log(JSON.stringify(row))
  if (
    row.chunks !== 9 ||
    row.shapes !== s.stream.objects.length + s.events.objects.length + 10 ||
    row.bodies !== s.events.moving.length + 1 ||
    row.logs > 160 ||
    row.archive > 4096 ||
    row.recipes > 8192 ||
    s.stats.audit.queue.length > 32 ||
    row.localCells > 11500 ||
    row.memory > 240 ||
    row.replays > 24
  )
    throw Error("Resource invariant violated")
  write("checkpoint.json", s.snapshot())
  if (done) {
    write("result.json", {
      ...report(s),
      started,
      ended: new Date().toISOString(),
      wallSeconds: elapsed(),
      initial,
      ...(snapshot ? { resumeCounters: history.initial } : {}),
      interrupted,
    })
    write("series.csv", csv(s.stats.series))
    write("metrics.csv", csv([m]))
  }
}
try {
  write("config.json", s.config)
  for (let i = 1; i <= Math.round(seconds * 10) && !interrupted; i++) {
    s.advance()
    history.tick()
    if (pace > 0) {
      const remaining = 1000 * (i / 10 / pace - elapsed())
      if (remaining > 1) await delay(remaining)
    } else if (i % 50 === 0) await delay(0)
    if (i / 10 >= next && i < Math.round(seconds * 10)) {
      record()
      next += interval
    }
  }
  await history.finish()
  record(true)
  console.log("Output", dir)
} finally {
  s.close()
}

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { join } from "node:path"
import { summarize, longestFailures } from "../src/field/summary"
import { followsPrevious } from "../src/field/types"
import { checkDataset, checkSummary, checkTrial, json, type Collection } from "./field/dataset"
import { digest, listAlgorithms } from "./vln/discovery"
import { verifyMotion } from "./verify-vln"
import { validateBundle } from "../src/vln/validate"
import { outputs } from "./vln/files"
import type { WorldResult } from "../src/field/types"
import type { Role } from "../src/vln/protocol"
import { unzipSync } from "fflate"

const dir = join("experiments", "evidence", "world")
const read = (n: string) =>
  readFileSync(n === "report.html" ? join("public", "assets", "world-report.html") : join(dir, n))
const summary = json(read("results.json")) as Collection
const { rows } = summary
checkSummary(summary, read("summary.csv"))
const a = summarize(rows, "baseline"),
  b = summarize(rows)
assert.ok(summary.completed)
assert.deepEqual([rows.length, a.successes, b.successes, b.reached], [24, 15, 22, 23])
assert.deepEqual(
  Object.values(summary.groups).map((g) => [g.baseline!.successes, g.candidate.successes]),
  [
    [5, 8],
    [6, 8],
    [4, 6],
  ],
)
assert.deepEqual(
  rows.filter((r) => r.sequence.restarted).map((r) => [r.sequence.index, r.sequence.restarted]),
  [[4, "no route"]],
)
assert.equal(
  rows.reduce((n, r) => n + r.candidate.contacts, 0),
  11,
)
assert.equal(
  rows.reduce((n, r) => n + r.baseline!.contacts, 0),
  6,
)
assert.equal(new Set(rows.filter((r) => r.setting === "world").map((r) => r.biome)).size, 8)
const algorithms = listAlgorithms()
const code = (id: string) => algorithms.find((a) => a.id === id && a.example)!.hash
const endurance = json(read("endurance.json")) as Collection
checkSummary(endurance, read("endurance.csv"))
const endurancePage = readFileSync(join("public", "assets", "world-100.html"))
const longReport = endurancePage.toString()
const continuous = endurance.rows
const streak = longestFailures(continuous)!
const longStats = summarize(continuous)
assert.ok(endurance.completed && continuous.length === 100)
assert.deepEqual([longStats.successes, longStats.reached, longStats.scored], [71, 77, 100])
assert.deepEqual(longStats.failures, { "missed stop": 6, "wrong stop": 13, "no stop": 10 })
assert.deepEqual([streak.first.sequence.index, streak.last.sequence.index, streak.length], [47, 51, 5])
assert.equal(continuous.filter((r) => followsPrevious(r.sequence)).length, 91)
assert.deepEqual(
  continuous.filter((r) => r.sequence.restarted === "no route").map((r) => r.sequence.index),
  [4, 27, 36, 42, 45, 55, 86, 97],
)
assert.equal(
  continuous.reduce((n, r) => n + r.candidate.contacts, 0),
  119,
)
assert.equal(continuous.filter((r) => r.candidate.contacts > 0).length, 27)
assert.equal(longReport.match(/<details class="bad">/g)?.length, 29)
assert.equal(longReport.match(/<details class="good">/g)?.length, 71)
for (const r of continuous) {
  assert.ok(!r.baseline && r.setting === "changing" && r.sequence.mode === "continuous")
  assert.ok(longReport.includes(r.id))
  assert.equal(r.candidate.sha256, code("field"))
  assert.equal(r.candidate.inputs, "RGB + Depth")
}
const keys = ["actions", "ticks", "plans", "images", "lasers"] as const
assert.deepEqual(
  keys.map((k) => endurance.verified.reduce((n, r) => n + r[k], 0)),
  [2488, 79920, 2488, 4976, 0],
)
console.log(
  "Checked 100 changing trials, 91 handoffs, 8 restarts and the 47–51 failure sequence in the aggregate records.",
)
const report = read("report.html").toString()
assert.equal(report.match(/<details class="bad">/g)?.length, 2)
assert.equal(report.match(/<details class="good">/g)?.length, 22)
for (const row of rows) {
  assert.ok(report.includes(row.id))
  assert.equal(row.candidate.sha256, code("field"))
  assert.equal(row.baseline!.sha256, code("odometry"))
  assert.equal(row.candidate.inputs, "RGB + Depth")
  assert.equal(row.baseline!.inputs, "—")
}
const total = (key: "actions" | "ticks" | "plans" | "images" | "lasers") =>
  summary.verified.reduce((n, r) => n + r[key], 0)
assert.deepEqual(
  (["actions", "ticks", "plans", "images", "lasers"] as const).map(total),
  [987, 32370, 987, 908, 0],
)
const missed = rows.find((r) => r.candidate.outcome === "missed stop")!
const demo = await checkTrial(read("missed-stop.zip"), missed)
const g = demo.result.candidate.grade
assert.ok(g.closest! < demo.result.tolerance! && g.error! > demo.result.tolerance! && g.stopped && !g.success)
assert.deepEqual(
  demo.review,
  summary.verified.find((v) => v.id === missed.id),
)
const laser = await checkTrial(read("lidar.zip"))
const { candidate, baseline } = laser.result
assert.equal(candidate.controller.sha256, code("rover"))
assert.equal(baseline!.controller.sha256, code("field"))
assert.deepEqual(candidate.controller.sensors, ["rgb", "depth_mm", "lidar"])
assert.equal(candidate.controller.instructionMode, "callback")
assert.equal(laser.review.lasers, 14)
assert.ok(candidate.predictions.every((p) => p.laser?.lidar.length === 108))
assert.ok(baseline!.predictions.every((p) => !p.laser))
assert.equal(candidate.predictions[0].depthHash, baseline!.predictions[0].depthHash)
assert.equal(candidate.predictions[0].rgbHash, baseline!.predictions[0].rgbHash)
assert.ok(!rows.some((r) => r.id === laser.result.id))
const shared = validateBundle(json(gunzipSync(read("depot-quick.json.gz"))))
assert.equal(shared.suite, "quick")
assert.equal(shared.agents.candidate.sha256, candidate.controller.sha256)
assert.equal(shared.agents.baseline.sha256, baseline!.controller.sha256)
assert.equal(digest(read("depot-quick.html")), digest(outputs(shared)["report.html"]))
for (const key of ["candidate", "baseline"] as const) {
  assert.equal(shared.pairs.filter((p) => p[key].score.compliant).length, 1)
  assert.deepEqual(shared.agents[key].sensors, laser.result[key]!.controller.sensors)
}
const depot = await verifyMotion(shared)
assert.equal(depot.verifiedInputs, 511)
console.log("Verified the same two source files on the six-command Depot comparison", depot)
console.log(
  "Checked 24 pairs in CSV and JSON, task counts, example code hashes, and two full recording replays.",
)
console.log(JSON.stringify({ missed: demo.review, lidar: laser.review }))
type Check = {
  role: Role
  first: string
  repeat: string
  decisions: number
  predictionHash: string
  tripHash: string
}
const repeat = json(read("repeat.json")) as { repeatArchive: { sha256: string }; checks: Check[] }
assert.equal(repeat.checks.length, 48)
assert.equal(
  repeat.checks.reduce((s, r) => s + r.decisions, 0),
  987,
)
for (const row of rows) {
  const checks = repeat.checks.filter((r) => r.first === row.id)
  assert.deepEqual(checks.map((c) => c.role).sort(), ["baseline", "candidate"])
  assert.equal(checks[0].repeat, checks[1].repeat)
}
for (const path of process.argv.slice(2)) {
  const archive = readFileSync(path)
  const files = unzipSync(archive)
  if (digest(files["results.json"]) === digest(read("endurance.json"))) {
    assert.equal(digest(files["summary.csv"]), digest(read("endurance.csv")))
    assert.equal(digest(files["report.html"]), digest(endurancePage))
    const proof = await checkDataset(archive)
    assert.equal(proof.sha256, "cd9fef720e742412847fee7c588f537a990438d05b2e55f6860cfb1e4a505dbf")
    console.log("Replayed all 100 drives and regenerated each continuous handoff", JSON.stringify(proof))
    continue
  }
  const index = digest(archive) === repeat.repeatArchive.sha256 ? 1 : 0
  if (index === 0)
    for (const name of ["results.json", "summary.csv", "report.html"])
      assert.equal(digest(files[name]), digest(read(name)), name)
  const proof = await checkDataset(archive)
  for (const [key, bytes] of Object.entries(files)) {
    if (!key.startsWith("trials/")) continue
    const result: WorldResult = json(
      unzipSync(bytes, { filter: (f) => f.name === "world.json" })["world.json"],
    )
    for (const role of ["baseline", "candidate"] as const) {
      const check = repeat.checks.find((r) => r.role === role && r[index ? "repeat" : "first"] === result.id)!
      const side = result[role]!
      assert.equal(check.decisions, side.predictions.length)
      assert.equal(check.predictionHash, digest(JSON.stringify(side.predictions.map(({ ms, ...p }) => p))))
      assert.equal(check.tripHash, digest(JSON.stringify(side.trip)))
    }
  }
  console.log("Replayed dataset and matched all decision and trajectory hashes", JSON.stringify(proof))
}

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"
import { validateBundle, MAX_FILE } from "../src/vln/validate"
import { comparison } from "../src/vln/score"
import { roles, type Bundle, type Suite } from "../src/vln/protocol"
import { verifyMotion } from "./verify-vln"
import { traceZip } from "../src/vln/frames"
import { digest, selectAlgorithm } from "./vln/discovery"
import { outputs } from "./vln/files"

const folder = join("experiments", "evidence", "vln")
type RecordInfo = { run: string; runSha256: string; extra: Record<string, string> }
const manifest: Record<string, RecordInfo> = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"))
const specs: [string, Suite, number, number][] = [
  ["demo", "quick", 5, 6],
  ["development", "development", 10, 12],
  ["evaluation", "evaluation", 20, 24],
  ["evaluation-repeat", "evaluation", 20, 24],
  ["wording", "wording", 6, 7],
  ["wording-repeat", "wording", 6, 7],
]
const archived = new Map<string, Bundle>()
const agents = { baseline: selectAlgorithm("direct"), candidate: selectAlgorithm("guided") }
const total = { pairs: 0, observations: 0, ticks: 0 }
assert.deepEqual(Object.keys(manifest).sort(), specs.map(([name]) => name).sort())
for (const [key, suite, a, b] of specs) {
  const { run, runSha256, extra } = manifest[key]
  const input = gunzipSync(readFileSync(join(folder, key + ".json.gz")), { maxOutputLength: MAX_FILE })
  assert.equal(digest(input), runSha256, key + " archive changed")
  const bundle = validateBundle(JSON.parse(input.toString("utf8")))
  assert.equal(bundle.run, run)
  assert.equal(bundle.suite, suite)
  assert.equal(bundle.processMode, "isolated")
  for (const role of roles)
    assert.equal(bundle.agents[role].sha256, agents[role].hash, key + " example source")
  const analysis = comparison(bundle)
  assert.equal(analysis.a.isr * analysis.n, a)
  assert.equal(analysis.b.isr * analysis.n, b)
  assert.equal(analysis.losses, 0)
  if (suite === "evaluation") {
    assert.equal(analysis.a.sr, 1)
    assert.equal(analysis.b.sr, 1)
    assert.equal(analysis.a.gate, 0.5)
    assert.equal(analysis.b.gate, 1)
    assert(analysis.b.spl < analysis.a.spl)
  }
  if (suite === "wording") {
    assert.deepEqual(analysis.wording?.candidate, { named: 6, relative: 1, lost: 5, gained: 0, identical: 0 })
    assert.deepEqual(analysis.wording?.baseline, { named: 5, relative: 1, lost: 4, gained: 0, identical: 2 })
  }
  const files =
    key === "evaluation" || key === "wording"
      ? (["summary.csv", "episodes.csv", "paired.csv", "report.html"] as const)
      : []
  assert.deepEqual(Object.keys(extra).sort(), [...files].sort())
  const fresh = outputs(bundle)
  for (const name of files) {
    const bytes = readFileSync(join(folder, key + "-" + name))
    assert.equal(digest(bytes), extra[name], key + " archived " + name)
    if (name !== "report.html") assert.equal(digest(fresh[name]), extra[name], key + " recomputed " + name)
  }
  const { pairs, actions, ticks, verifiedInputs } = await verifyMotion(bundle)
  assert.equal(actions, verifiedInputs)
  total.pairs += pairs
  total.observations += verifiedInputs
  total.ticks += ticks
  archived.set(key, bundle)
  console.log(key, { pairs, actions, ticks, verifiedInputs, completed: [a, b] })
}
function signature(data: Bundle) {
  return digest(
    JSON.stringify(
      {
        pairs: data.pairs,
        suite: data.suite,
        timeoutMs: data.timeoutMs,
        mode: data.processMode,
        agents: data.agents,
      },
      (field, value) => (["ms", "meanMs", "loadMs"].includes(field) ? undefined : value),
    ),
  )
}
for (const key of ["evaluation", "wording"]) {
  const first = archived.get(key)!,
    again = archived.get(key + "-repeat")!
  assert.notEqual(first.run, again.run)
  assert.equal(signature(first), signature(again), key + " non-timing repeat mismatch")
}
console.log("Validated both repeat pairs, all sensor packets and physical trajectories.", total)
const trace = await traceZip(archived.get("wording")!, 0, true)
assert.equal(
  digest(trace.data),
  digest(readFileSync(join(folder, trace.name))),
  "RGB-D example differs from the recorded decisions",
)
console.log("Verified the browser RGB-D sample with", trace.frames, "observations.")
const bulk = JSON.parse(readFileSync(join(folder, "image-check.json"), "utf8"))
const evaluation = archived.get("evaluation")!
assert.equal(bulk.run, evaluation.run)
assert.equal(bulk.archives.length, evaluation.pairs.length)
let frames = 0
for (const [i, expected] of bulk.archives.entries()) {
  const pair = await traceZip(evaluation, i)
  assert.equal(pair.name, expected.name)
  assert.equal(pair.frames, expected.frames)
  assert.equal(digest(pair.data), expected.sha256, "RGB-D packet archive changed for " + pair.name)
  frames += pair.frames
}
assert.equal(frames, bulk.inputPacketsVerified)
console.log("Rebuilt all", bulk.archives.length, "image pairs with", frames, "decisions.")

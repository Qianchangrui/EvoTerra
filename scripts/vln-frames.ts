import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { gunzipSync } from "node:zlib"
import { digest, results } from "./vln/discovery"
import { loadForAudit, listRuns } from "./vln/files"
import { regular } from "./vln/registry"
import { verifyMotion } from "./verify-vln"
import { MAX_FILE, validateBundle } from "../src/vln/validate"
import { traceZip } from "../src/vln/frames"

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    wording: { type: "boolean" },
    task: { type: "string" },
    help: { type: "boolean" },
  },
})
if (values.help) {
  console.log(
    "npm run vln:frames -- [run directory or run.json[.gz]] [--out new-folder] [--task D92009-1] [--wording]",
  )
  process.exit(0)
}
if (positionals.length > 1) throw Error("Specify one recording.")
const source = positionals[0] ?? join(results, listRuns()[0]?.id ?? "empty")
if (!existsSync(source)) throw Error("Specify an existing finished run directory, run.json or run.json.gz.")
function readArchive() {
  const raw = regular(source, MAX_FILE)
  return validateBundle(
    JSON.parse(
      (raw[0] === 31 && raw[1] === 139 ? gunzipSync(raw, { maxOutputLength: MAX_FILE }) : raw).toString(
        "utf8",
      ),
    ),
  )
}
const data = statSync(source).isDirectory() ? loadForAudit(source) : readArchive()
const out = resolve(values.out ?? join(".local", "frames", new Date().toISOString().replace(/\D/g, "")))
if (existsSync(out)) throw Error("Choose a new destination for the RGB-D ZIP files.")
if (values.wording && data.suite !== "wording")
  throw Error("--wording pairs two B recordings and requires the wording suite.")
const selected = data.pairs
  .map(({ task }, i) => ({ task, i }))
  .filter(({ task }) =>
    values.task ? task.id === values.task : !values.wording || task.phrase === "relative",
  )
if (!selected.length) throw Error("Task id does not match a command in this report.")
const replay = await verifyMotion(data)
console.log("Replayed", replay.actions, "decisions in", data.run)
mkdirSync(out, { recursive: true })
const archives = []
for (const { i } of selected) {
  const { data: bytes, frames, name } = await traceZip(data, i, values.wording)
  writeFileSync(join(out, name), bytes, { flag: "wx" })
  const sha256 = digest(bytes)
  if (digest(readFileSync(join(out, name))) !== sha256) throw Error("Failed to verify " + name)
  archives.push({ name, frames, sha256 })
  console.log(name, frames)
}
const decisions = archives.reduce((n, row) => n + row.frames, 0)
writeFileSync(
  join(out, "index.json"),
  JSON.stringify(
    { run: data.run, mode: values.wording ? "wording" : "agents", decisions, archives },
    null,
    2,
  ),
  { flag: "wx" },
)
console.log("Saved", archives.length, "paired archives with", decisions, "observations under", out)

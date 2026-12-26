import { readFileSync } from "node:fs"
import { join } from "node:path"
import { strToU8, zipSync } from "fflate"
import { FIELD_PROTOCOL, type Round } from "../../src/field/types.ts"
import { summaryCsv } from "../../src/field/report.ts"
import { summarize } from "../../src/field/summary.ts"
import { digest, examples } from "../vln/discovery.ts"
import { trialFiles, reviewHtml, sequenceRows } from "./archive.ts"

export const trialName = (r: Round) =>
  "trials/" + r.setting + "-" + String(r.sequence.index).padStart(3, "0") + "-" + r.id + ".zip"

export function seriesZip(directory: string, id: string) {
  const rows = sequenceRows(directory, id)
  const requested = rows[0].sequence.total
  const groups = Object.fromEntries(
    [...new Set(rows.map((r) => r.setting))].map((setting) => {
      const subset = rows.filter((r) => r.setting === setting)
      return [
        setting,
        {
          candidate: summarize(subset),
          baseline: subset[0].baseline ? summarize(subset, "baseline") : undefined,
        },
      ]
    }),
  )
  const data = {
    completed: requested > 0 && requested === rows.length,
    requested,
    completedRounds: rows.length,
    verified: [],
    groups,
    rows,
  }
  const meta = strToU8(JSON.stringify(data, null, 2) + "\n")
  return buildBundle(directory, data, meta, strToU8(summaryCsv(rows)), 192 * 1024 * 1024)
}
export function buildBundle(
  worldFolder: string,
  data: { rows: Round[] },
  meta: Uint8Array,
  csv: Uint8Array,
  limit = Infinity,
) {
  const files: Record<string, Uint8Array> = {
    "results.json": meta,
    "summary.csv": csv,
    "report.html": strToU8(reviewHtml(worldFolder, data.rows)),
    "read_world.py": readFileSync(join(examples, "read_world.py")),
    "README.txt": strToU8(`EvoTerra VLN Drive | ${data.rows.length} recorded simulations

Open report.html in a browser. Expand a trial or filter B failures. summary.csv
has one row per role and results.json contains the full aggregate metadata.
A is the optional comparison policy. B is the policy under evaluation.
Only complete, scored episodes enter success rate. A valid STOP must end
inside the acceptance region after braking. Any required waypoint must have
been entered before issuing STOP. Use closest_m alongside error_m to spot
missed stops, and contacts to check the cost of success. SPL and nDTW use
the first available grid reference at the beginning of the episode.
A new reference is computed before each subsequent scored decision.
Consecutive trials may start at the previous B endpoint. See sequence.restarted.
Scores describe these simulations and inputs only. No real robot was driven.

Extract this outer ZIP. In VLN Drive > History, import a single ZIP from trials/.
Or use Python on one trial, for example

  python read_world.py "${trialName(data.rows[0])}" --frames

Omit --frames for standard-library summaries. Frame decoding uses NumPy and Pillow.
Each inner ZIP preserves the original start snapshot, result, report, per-step
CSV and JSONL, frames.zip and complete.json with checksums. The outer manifest
covers all files except itself. Instructions in frame metadata are the single
original text, including when delivered via the one-time instruction hook.
Code and model weights are excluded except for the Python data reader.
`),
  }
  const compress = (input: Record<string, Uint8Array>) =>
    zipSync(input, { level: 1, mtime: new Date(2000, 0, 1) })
  let size = 0
  for (const row of data.rows) {
    const trial = compress(trialFiles(worldFolder, row.id))
    size += trial.byteLength
    if (size > limit)
      throw Error("This export exceeds 192 MiB. Use individual trial ZIPs or the original files on disk.")
    files[trialName(row)] = trial
  }
  const sha256 = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, digest(v)]))
  files["manifest.json"] = strToU8(JSON.stringify({ protocol: FIELD_PROTOCOL, sha256 }, null, 2) + "\n")
  return compress(files)
}

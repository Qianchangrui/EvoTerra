import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
  statSync,
  lstatSync,
} from "node:fs"
import { join, relative, resolve } from "node:path"
import { regular } from "./registry"
export { runName, newId, listRuns } from "./registry"
import {
  summaryCsv,
  episodesCsv,
  pairedCsv,
  reportHtml,
  decisionsJsonl,
  manifest,
} from "../../src/vln/export"
import { validateBundle, MAX_FILE } from "../../src/vln/validate"
import { comparison, interpret } from "../../src/vln/score"
import type { Bundle } from "../../src/vln/protocol"
import { root, results, digest } from "./discovery"
import { compare, type Settings } from "./run"
export const fileNames = [
  "run.json",
  "config.json",
  "summary.csv",
  "paired.csv",
  "episodes.csv",
  "report.html",
  "actions.jsonl",
  "summary.json",
] as const
export function outputs(data: Bundle) {
  const { pairs, ...details } = data
  const list: Record<(typeof fileNames)[number], string> = {
    "run.json": JSON.stringify(data),
    "config.json": JSON.stringify(manifest(data), null, 2),
    "summary.csv": summaryCsv(data),
    "episodes.csv": episodesCsv(data),
    "paired.csv": pairedCsv(data),
    "actions.jsonl": decisionsJsonl(data),
    "report.html": reportHtml(data),
    "summary.json": JSON.stringify(
      {
        ...details,
        commandPairs: pairs.length,
        physicalRuns: pairs.length * 2,
        ...comparison(data),
        findings: interpret(data),
        zh: interpret(data, true),
      },
      null,
      2,
    ),
  }
  return list
}
export async function saveRun(options: Settings, out?: string) {
  const path = out ? resolve(out) : join(results, options.id)
  if (existsSync(path)) {
    if (!lstatSync(path).isDirectory() || readdirSync(path).length)
      throw Error("Use a new or empty results directory.")
  } else mkdirSync(path, { recursive: true })
  const write = (file: string, content: string) =>
    writeFileSync(join(path, file), content, { flag: "wx", encoding: "utf8" })
  try {
    const data = validateBundle(
      await compare({
        ...options,
        journal: (t, r, e) => {
          appendFileSync(
            join(path, "progress.jsonl"),
            JSON.stringify({ task: t.id, role: r, ...e.score }) + "\n",
          )
          options.journal?.(t, r, e)
        },
      }),
    )
    const hashes: Record<string, string> = {}
    for (const [filename, content] of Object.entries(outputs(data))) {
      if (options.signal.aborted) throw Error("Run canceled")
      write(filename, content)
      hashes[filename] = digest(content)
    }
    const marker = {
      protocol: data.protocol,
      run: data.run,
      outputVersion: 2,
      title: data.agents.candidate.name + " vs " + data.agents.baseline.name + " · " + data.suite,
      hashes,
    }
    write("pending.json", JSON.stringify(marker, null, 2))
    renameSync(join(path, "pending.json"), join(path, "complete.json"))
    return { data, path, label: relative(root, path) }
  } catch (e) {
    write(
      "incomplete.json",
      JSON.stringify({ run: options.id, suite: options.suite, error: (e as Error).message }, null, 2),
    )
    throw e
  }
}

export function loadForAudit(path: string) {
  const folder = resolve(path)
  if (!statSync(folder).isDirectory()) throw Error("Choose a run directory.")
  const meta = JSON.parse(regular(join(folder, "complete.json"), 8192).toString())
  const report = validateBundle(JSON.parse(regular(join(folder, "run.json"), MAX_FILE).toString()))
  if (report.run !== meta.run || report.protocol !== meta.protocol) throw Error("Completion stamp mismatch.")
  const fresh = outputs(report)
  for (const filename of fileNames) {
    const bytes = regular(join(folder, filename), MAX_FILE)
    const current = filename !== "report.html" && (filename !== "summary.json" || meta.outputVersion === 2)
    if (digest(bytes) !== meta.hashes[filename] || (current && !bytes.equals(Buffer.from(fresh[filename]))))
      throw Error("File mismatch: " + filename)
  }
  const progress = readFileSync(join(folder, "progress.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s))
  if (progress.length !== report.pairs.length * 2) throw Error("Journal length mismatch.")
  for (const [i, p] of report.pairs.entries()) {
    for (const role of ["baseline", "candidate"] as const) {
      const j = i * 2 + Number((i % 2 === 0) === (role === "candidate"))
      const line = progress[j]
      if (JSON.stringify(line) !== JSON.stringify({ task: p.task.id, role, ...p[role].score }))
        throw Error("Journal mismatch: " + p.task.id)
    }
  }
  return report
}

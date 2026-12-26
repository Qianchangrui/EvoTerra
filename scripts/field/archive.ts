import { existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync, renameSync } from "node:fs"
import { join, resolve } from "node:path"
import { zipSync, strToU8 } from "fflate"
import { encodeFrame } from "../../src/vln/frames.ts"
import { roles, type SensorPacket, type Role } from "../../src/vln/protocol.ts"
import { decisionCsv, reportHtml, seriesHtml, summaryCsv } from "../../src/field/report.ts"
import { roundOf, summarize } from "../../src/field/summary.ts"
import { FIELD_PROTOCOL, type WorldResult, type Start, type Round } from "../../src/field/types.ts"
import { root, digest } from "../vln/discovery.ts"
import { regular } from "../vln/registry.ts"
import { comparisonPage } from "./comparison.ts"

export const worldFolder = resolve(
  process.env.EVOTERRA_WORLD_RESULTS || join(root, "experiments", "runs", "world"),
)
export const worldName = /^world-[0-9]{8}T[0-9]{9}Z-[a-f0-9]{8}$/
const allowed = [
  "start.json",
  "world.json",
  "report.html",
  "summary.csv",
  "decisions.csv",
  "decisions.jsonl",
  "frames.zip",
] as const
type ExportName = (typeof allowed)[number]
type Receipt = { protocol: string; round: Round; files: Record<ExportName, string> }
const zipped = (files: Record<string, Uint8Array>) =>
  zipSync(files, { level: 1, mtime: new Date(2000, 0, 1) })
const newFile = (path: string, data: string | Uint8Array) => writeFileSync(path, data, { flag: "wx" })
const json = (v: unknown) => JSON.stringify(v) + "\n"
export function frameKey(role: Role, step: number) {
  return role + "/" + String(step).padStart(4, "0")
}
export function archiveSensors(data: Record<string, Uint8Array>, role: Role, p: SensorPacket) {
  const stem = frameKey(role, p.step)
  const { rgb, depth_mm, ...obs } = p
  data[stem + ".json"] = strToU8(json(obs))
  if (rgb) data[stem + "-rgb.png"] = encodeFrame(Buffer.from(rgb, "base64"))
  if (depth_mm) {
    const bytes = Buffer.from(depth_mm, "base64")
    data[stem + "-depth.png"] = encodeFrame(
      Uint16Array.from({ length: bytes.length / 2 }, (_, i) => bytes.readUInt16LE(i * 2)),
    )
  }
}
export function setupFolder(base: string, id: string, start: Start) {
  if (!worldName.test(id)) throw Error("Invalid run identifier.")
  mkdirSync(base, { recursive: true })
  if (!lstatSync(base).isDirectory()) throw Error("Use a local world result directory.")
  const path = join(base, id)
  mkdirSync(path)
  newFile(join(path, "start.json"), json(start))
  return path
}
export function writeResult(path: string, result: WorldResult, images: Record<string, Uint8Array>) {
  const decisions = roles
    .flatMap((k) => {
      const side = result[k]
      return side
        ? side.trip.steps.map((s, i) => json({ role: k, ...s, prediction: side.predictions[i] }))
        : []
    })
    .join("")
  const round = roundOf(result)
  const data: Record<Exclude<ExportName, "start.json">, string | Uint8Array> = {
    "world.json": json(result),
    "report.html": reportHtml(result),
    "summary.csv": summaryCsv([round]),
    "decisions.csv": decisionCsv(result),
    "decisions.jsonl": decisions,
    "frames.zip": zipped(images),
  }
  const receipt: Receipt = { protocol: FIELD_PROTOCOL, round, files: {} as Receipt["files"] }
  for (const file of allowed) {
    if (file !== "start.json") newFile(join(path, file), data[file])
    receipt.files[file] = digest(regular(join(path, file), 96 * 1024 * 1024))
  }
  newFile(join(path, "receipt.tmp"), json(receipt))
  renameSync(join(path, "receipt.tmp"), join(path, "complete.json"))
  return round
}
export function receiptAt(dir: string, id: string) {
  if (!worldName.test(id) || !lstatSync(join(dir, id)).isDirectory()) throw Error("Unknown world run.")
  const receipt: Receipt = JSON.parse(regular(join(dir, id, "complete.json"), 65536).toString())
  if (receipt.protocol !== FIELD_PROTOCOL || receipt.round?.id !== id) throw Error("Invalid world record.")
  return receipt
}
export function readPart(dir: string, id: string, file: ExportName) {
  if (!allowed.includes(file)) throw Error("Unsupported result file.")
  const meta = receiptAt(dir, id)
  const data = regular(join(dir, id, file), 96 * 1024 * 1024)
  if (meta.files[file] !== digest(data)) throw Error("World report hash mismatch for " + file)
  return data
}
export function storedRows(dir: string, limit = Infinity, latestInSeries = false) {
  if (!existsSync(dir) || !lstatSync(dir).isDirectory()) return []
  const rows: Round[] = []
  const seen = new Set<string>()
  for (const id of readdirSync(dir)
    .filter((id) => worldName.test(id))
    .sort()
    .reverse()) {
    if (rows.length >= limit) break
    try {
      const { round } = receiptAt(dir, id)
      if (latestInSeries) {
        if (seen.has(round.sequence.id)) continue
        seen.add(round.sequence.id)
      }
      rows.push(round)
    } catch {
      /* A pending drive has no receipt. */
    }
  }
  return rows
}
export function sequenceRows(dir: string, id: string) {
  const r = receiptAt(dir, id).round
  return storedRows(dir)
    .filter((s) => s.sequence.id === r.sequence.id)
    .sort((a, b) => a.sequence.index - b.sequence.index)
}
export function seriesData(rows: Round[]) {
  return {
    sequence: rows[0].sequence.id,
    completed: rows.length,
    candidate: summarize(rows),
    baseline: summarize(rows, "baseline"),
    rows,
  }
}
export function reviewHtml(dir: string, rows: Round[]) {
  return comparisonPage(
    rows,
    (id) => readWorld(dir, id),
    (id) => readPart(dir, id, "frames.zip"),
  )
}
export function saveSequence(dir: string, rows: Round[]) {
  const entry = rows.at(-1)!
  // Store a single summary on the last trial. Interrupted and open-ended
  // series can always be reconstructed from individual immutable receipts.
  const path = join(dir, entry.id)
  newFile(join(path, "series.csv"), summaryCsv(rows))
  newFile(join(path, "series.html"), reviewHtml(dir, rows))
  newFile(join(path, "series.json"), json(seriesData(rows)))
}
export function trialFiles(dir: string, id: string) {
  const files: Record<string, Uint8Array> = {}
  for (const file of allowed) files[file] = readPart(dir, id, file)
  files["complete.json"] = regular(join(dir, id, "complete.json"), 65536)
  return files
}
export function downloadWorld(dir: string, id: string, name: string) {
  if (name === "series.csv" || name === "series.html" || name === "series.json") {
    const rows = sequenceRows(dir, id)
    return Buffer.from(
      name === "series.csv"
        ? summaryCsv(rows)
        : name === "series.html"
          ? reviewHtml(dir, rows)
          : json(seriesData(rows)),
    )
  }
  if (name === "all.zip") {
    const files = trialFiles(dir, id)
    const rows = sequenceRows(dir, id)
    files["series.csv"] = strToU8(summaryCsv(rows))
    files["series.html"] = strToU8(seriesHtml(rows))
    files["series.json"] = strToU8(json(seriesData(rows)))
    return Buffer.from(zipped(files))
  }
  return readPart(dir, id, name as ExportName)
}
export function readWorld(dir: string, id: string): WorldResult {
  const result = JSON.parse(readPart(dir, id, "world.json").toString()) as WorldResult
  if (
    result.protocol !== FIELD_PROTOCOL ||
    result.id !== id ||
    JSON.stringify(roundOf(result)) !== JSON.stringify(receiptAt(dir, id).round)
  )
    throw Error("Report summary mismatch.")
  return result
}

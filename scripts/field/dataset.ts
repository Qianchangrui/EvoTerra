import assert from "node:assert/strict"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import { strFromU8, unzipSync } from "fflate"
import {
  FIELD_PROTOCOL,
  followsPrevious,
  sceneIndex,
  type Round,
  type WorldResult,
  type Start,
} from "../../src/field/types"
import { summaryCsv } from "../../src/field/report"
import { roundOf, summarize } from "../../src/field/summary"
import { digest } from "../vln/discovery"
import { verifyContents } from "../verify-world"
import { comparisonPage } from "./comparison"
import { worldName, worldFolder } from "./archive"
import { trialName, buildBundle } from "./bundle"

type Review = Awaited<ReturnType<typeof verifyContents>>
export async function packDirectory(folder: string, destination?: string) {
  const output = resolve(destination ?? join(folder, "trials.zip"))
  if (!output.toLowerCase().endsWith(".zip") || existsSync(output) || existsSync(output + ".sha256"))
    throw Error("Choose a new .zip file name.")
  const meta = readFileSync(join(folder, "results.json"))
  const csv = readFileSync(join(folder, "summary.csv"))
  const data: Collection = json(meta)
  checkSummary(data, csv)
  const zip = buildBundle(worldFolder, data, meta, csv)
  console.log("Replaying", data.rows.length, "recorded simulations from the packaged files")
  const proof = await checkDataset(zip)
  writeFileSync(output, zip, { flag: "wx" })
  if (proof.sha256 !== digest(readFileSync(output))) throw Error("Package changed on write.")
  writeFileSync(output + ".sha256", proof.sha256 + "  " + basename(output) + "\n", { flag: "wx" })
  console.log(output, JSON.stringify(proof))
}
type Group = { baseline?: ReturnType<typeof summarize>; candidate: ReturnType<typeof summarize> }
export type Collection = {
  completed: boolean
  requested: number
  completedRounds: number
  rows: Round[]
  groups: Record<string, Group>
  verified: Review[]
}
type Files = Record<string, Uint8Array>
export const json = (bytes: Uint8Array) => JSON.parse(strFromU8(bytes))

export function checkSummary(summary: Collection, csv: Uint8Array) {
  const { rows, completed, requested, completedRounds, verified } = summary
  assert.ok(Array.isArray(rows) && rows.length)
  assert.equal(rows.length, completedRounds)
  if (completed) assert.equal(completedRounds, requested)
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length)
  assert.ok(
    rows.every(
      (r) =>
        worldName.test(r.id) &&
        ["room", "world", "changing"].includes(r.setting) &&
        Number.isSafeInteger(r.sequence.index),
    ),
  )
  assert.equal(digest(csv), digest(summaryCsv(rows)), "CSV differs from the individual results.")
  for (const setting of new Set(rows.map((r) => r.setting))) {
    const group = summary.groups[setting]
    const subset = rows.filter((r) => r.setting === setting)
    assert.deepEqual(group.candidate, summarize(subset))
    if (subset[0].baseline) assert.deepEqual(group.baseline, summarize(subset, "baseline"))
    for (const [i, r] of subset.entries()) {
      assert.equal(sceneIndex(r.sequence), i + 1)
      assert.equal(r.sequence.id, subset[0].sequence.id)
    }
  }
  if (verified.length)
    assert.deepEqual(
      verified.map((v) => v.id),
      rows.map((r) => r.id),
    )
}

export async function checkTrial(bytes: Uint8Array, row?: Round, continuation?: Start) {
  const files = unzipSync(bytes)
  const result = json(files["world.json"]) as WorldResult
  if (row) assert.deepEqual(roundOf(result), row)
  const review = await verifyContents(files, result.id, continuation)
  return { result, review, frames: files["frames.zip"] }
}

export async function checkDataset(bytes: Uint8Array) {
  const files: Files = unzipSync(bytes)
  const manifest = json(files["manifest.json"])
  assert.equal(manifest.protocol, FIELD_PROTOCOL)
  delete files["manifest.json"]
  assert.deepEqual(Object.keys(files).sort(), Object.keys(manifest.sha256).sort())
  for (const key in files) assert.equal(digest(files[key]), manifest.sha256[key], key + " checksum")
  const data = json(files["results.json"]) as Collection
  checkSummary(data, files["summary.csv"])
  assert.equal(Object.keys(files).filter((n) => n.startsWith("trials/")).length, data.rows.length)
  const results = new Map<string, WorldResult>(),
    captured = new Map<string, Uint8Array>()
  const reviews: Review[] = []
  for (const [index, row] of data.rows.entries()) {
    const next = data.rows[index + 1]
    const handoff = next && followsPrevious(next.sequence)
    const continuation = handoff
      ? json(unzipSync(files[trialName(next)], { filter: (f) => f.name === "start.json" })["start.json"])
      : undefined
    const { result, review, frames } = await checkTrial(files[trialName(row)], row, continuation)
    reviews.push(review)
    if (data.verified.length) assert.deepEqual(data.verified[reviews.length - 1], review)
    if (followsPrevious(row.sequence)) {
      const previous = results.get(reviews[reviews.length - 2]?.id)
      assert.ok(previous && previous.sequence.id === row.sequence.id)
      assert.equal(result.source, "endpoint")
      assert.deepEqual(previous.candidate.trip.final, result.start)
      assert.equal(previous.tick + Math.round(previous.candidate.trip.elapsed * 60), result.tick)
    }
    results.set(row.id, result)
    captured.set(row.id, frames)
  }
  const report = comparisonPage(
    data.rows,
    (k) => results.get(k)!,
    (k) => captured.get(k)!,
  )
  assert.equal(digest(files["report.html"]), digest(report), "Review differs from the raw recordings.")
  const total = (k: "actions" | "ticks" | "plans" | "images" | "lasers") =>
    reviews.reduce((sum, r) => sum + r[k], 0)
  return {
    trials: data.rows.length,
    actions: total("actions"),
    ticks: total("ticks"),
    plans: total("plans"),
    images: total("images"),
    lasers: total("lasers"),
    sha256: digest(bytes),
  }
}

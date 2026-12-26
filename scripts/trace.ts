import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

type Reading = Record<string, number> & { started: string; at: string }

export function readTrace(file: string): Reading[] {
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((row) => JSON.parse(row))
}

export function inspectTrace(rows: Reading[]) {
  assert(rows.length, "Expected at least one sample")
  const first = rows[0],
    last = rows.at(-1)!
  const browser = first.t !== undefined
  const clock = browser ? "t" : "sim"
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    assert.equal(row.started, first.started, "Mixed run IDs")
    assert(
      Math.abs(Date.parse(row.at) - Date.parse(row.started) - row.wall * 1000) < 5000,
      "Wall clock drift",
    )
    assert(Number.isFinite(row[clock]) && row[clock] >= 0 && row.wall >= 0)
    assert.equal(row.chunks, 9)
    assert(row.bodies >= 1 && row.shapes >= row.bodies + 9)
    assert(row.logs <= 160 && row.memory <= 240 && row.replays <= 24)
    assert(row.localCells <= 11500 && row.archive <= 4096 && row.recipes <= 8192)
    if (browser) assert(row.draws > 0 && row.geometries > 0 && row.fps > 0)
    if (i === 0) continue
    const prev = rows[i - 1]
    assert(row[clock] > prev[clock] && row.wall > prev.wall, "Non-advancing clock")
    for (const key of ["observed", "crossings", "created", "trials", "distance", "goals"])
      assert(row[key] >= prev[key], key + " decreased")
  }
  const range = [
    "rss",
    "heapUsed",
    "external",
    "mainHeap",
    "domNodes",
    "eventListeners",
    "fps",
    "geometries",
    "textures",
    "programs",
    "draws",
    "localCells",
    "chunks",
    "shapes",
    "bodies",
    "archive",
    "recipes",
    "logs",
    "crossings",
    "memory",
    "replays",
    "trials",
    "goals",
    "observed",
  ]
  const distribution: Record<
    string,
    { min: number; max: number; last: number; earlyMedian: number; lateMedian: number }
  > = {}
  function median(values: number[]) {
    values.sort((a, b) => a - b)
    const n = values.length
    return (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2
  }
  const skipped = Math.floor(rows.length * 0.2)
  const size = Math.max(1, Math.floor((rows.length - skipped) / 4))
  for (const k of range) {
    if (first[k] === undefined) continue
    const values = rows.map((row) => row[k])
    assert(values.every(Number.isFinite), "Non-finite " + k)
    distribution[k] = {
      min: values.reduce((a, b) => Math.min(a, b)),
      max: values.reduce((a, b) => Math.max(a, b)),
      last: last[k],
      earlyMedian: median(values.slice(skipped, skipped + size)),
      lateMedian: median(values.slice(-size)),
    }
  }
  // A plateau is a lower bound from adjacent samples. Progress within a
  // sampling interval cannot be timed precisely from these logs.
  function plateau(metric: "observed" | "goals") {
    let start = first[clock],
      from = start,
      to = start
    for (let i = 1; i < rows.length; i++) {
      if (rows[i][metric] !== rows[i - 1][metric]) start = rows[i][clock]
      if (rows[i][clock] - start > to - from) {
        from = start
        to = rows[i][clock]
      }
    }
    return { from, to, seconds: to - from }
  }
  return {
    samples: rows.length,
    started: first.started,
    lastSample: last.at,
    wall: last.wall,
    simulationSeconds: last[clock],
    warmupSamples: skipped,
    medianWindow: size,
    longestFlatSamples: { observed: plateau("observed"), goals: plateau("goals") },
    distribution,
  }
}

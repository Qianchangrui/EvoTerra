import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { BIOMES } from "../src/core/config"
import { reserved, training } from "../src/experiments/protocol"
import { validateSnapshot } from "../src/storage/validate"
import type { FrontierEpisode } from "./frontier-study"
import { inspectTrace, readTrace } from "./trace"

const path = "experiments/evidence/"
type FrontierRow = FrontierEpisode["row"]
type Group = {
  archiveGain: boolean
  meanArea: number
  contacts: number
  distance: number
  per100m: number | null
  meanLongestFlatSeconds: number
  goals: number
  empty: number
  selected: number
}
type Study = { duration: number; checkpoint: string | null; episodes: FrontierEpisode[]; groups: Group[] }
export function checkFrontierStudy(
  name: "frontiers" | "desert-pair",
  read: (name: string) => Study,
  checkCsv: (name: string, rows: object[]) => void,
) {
  const data = read(name),
    desert = name === "desert-pair"
  assert.equal(data.duration, desert ? 900 : 1800)
  assert.equal(data.episodes.length, desert ? 2 : 16)
  const repeat = read(name + "-repeat")
  assert.deepEqual(data.episodes, repeat.episodes, "Paired frontier measurements changed on repeat")
  assert.equal(data.checkpoint, repeat.checkpoint)
  assert.equal(
    data.checkpoint,
    desert
      ? createHash("sha256")
          .update(readFileSync(path + "desert.json.gz"))
          .digest("hex")
      : null,
  )
  const rows: FrontierRow[] = []
  for (const { row: r, trace, targets, config: c } of data.episodes) {
    rows.push(r)
    assert.equal(c.planner, "D* Lite")
    assert.equal(c.archiveGain, r.archiveGain)
    assert.equal(c.seed, r.seed)
    assert(!reserved(c.seed) && !training.some((x) => x.seed === c.seed))
    assert.equal(r.base, desert ? 84300 : 0)
    assert.equal(r.duration, data.duration)
    assert.equal(c.evaluation, !desert)
    for (const flag of [c.learning, c.adaptive, c.events]) assert.equal(flag, desert)
    assert.equal(r.biome, desert ? "Desert" : BIOMES[r.seed - 66501])
    assert.match(r.signature, /^[0-9a-f]{64}$/)
    assert.equal(trace.length, data.duration / 10)
    assert.equal(r.per100m, r.distance > 0 ? (100 * r.contacts) / r.distance : null)
    assert(r.empty <= r.discounted && r.discounted <= r.selected)
    assert(r.longestFlatSeconds >= 0 && r.longestFlatSeconds <= data.duration)
    let prev = [0, 0, 0, 0, 0]
    for (const [i, t] of trace.entries()) {
      assert.equal(t[0], (i + 1) * 10)
      assert.equal(t.length, 5)
      assert(t.every((value, j) => Number.isFinite(value) && value >= prev[j]))
      prev = t
    }
    assert.deepEqual(prev, [r.duration, r.area, r.distance, r.contacts, r.goals])
    if (desert) {
      const file = path + (r.archiveGain ? "desert-archive" : "desert-local")
      const audit = JSON.parse(readFileSync(file + ".json", "utf8"))
      const raw = readTrace(file + ".jsonl")
      for (const [key, value] of Object.entries(inspectTrace(raw))) assert.deepEqual(audit[key], value)
      assert.deepEqual(audit.config, c)
      assert.equal(audit.initial, r.base)
      assert(audit.exactJournalCounts)
      assert.equal(audit.journals.failures, r.failures + audit.resumeCounters.reopened)
      assert.equal(audit.journals.policy, 75)
      const origin = readTrace(path + "accelerated-day.jsonl").find((x) => x.sim === r.base)!
      assert.equal(raw.length, 15)
      for (const entry of raw) {
        const elapsed: number = entry.sim - r.base
        assert.deepEqual(trace[elapsed / 10 - 1], [
          elapsed,
          entry.observed - origin.observed,
          entry.distance - origin.distance,
          entry.collisions - origin.collisions,
          entry.goals - origin.goals,
        ])
      }
      assert.equal(targets.length, r.selected)
      assert.equal(targets.filter((t) => t[4] === 0).length, r.empty)
      assert.equal(targets.filter((t) => t[4] < t[3]).length, r.discounted)
      for (const [i, t] of targets.entries()) {
        assert(t[0] > (targets[i - 1]?.[0] ?? 0) && t[0] <= r.duration)
        assert(t[3] > 0 && t[3] <= 49 && t[4] >= 0 && t[4] <= t[3])
      }
    } else assert.equal(targets.length, 0)
  }
  for (const seed of desert ? [31415] : BIOMES.map((_, i) => 66501 + i)) {
    const pair = data.episodes.filter((e) => e.row.seed === seed)
    assert.equal(pair.length, 2)
    assert.equal(pair[0].row.signature, pair[1].row.signature)
    assert.notEqual(pair[0].row.archiveGain, pair[1].row.archiveGain)
    assert.deepEqual({ ...pair[0].config, archiveGain: true }, { ...pair[1].config, archiveGain: true })
  }
  assert.deepEqual(
    data.groups.map((g) => g.archiveGain),
    [false, true],
  )
  for (const g of data.groups) {
    const matches = rows.filter((r) => r.archiveGain === g.archiveGain)
    const sum = (f: (r: FrontierRow) => number) => matches.reduce((n, r) => n + f(r), 0)
    assert.equal(g.meanArea, sum((r) => r.area) / matches.length)
    assert.equal(g.meanLongestFlatSeconds, sum((r) => r.longestFlatSeconds) / matches.length)
    for (const key of ["contacts", "distance", "goals", "empty", "selected"] as const)
      assert.equal(
        g[key],
        sum((r) => r[key]),
      )
    assert.equal(g.per100m, g.distance ? (g.contacts * 100) / g.distance : null)
  }
  checkCsv(name, rows)
  if (!desert) {
    const exclusions = [null, ...new Set(rows.map((r) => r.seed))]
    const sensitivity = exclusions.map((excludedSeed) => {
      const [a, b] = [false, true].map((flag) => {
        const group = rows.filter((r) => r.seed !== excludedSeed && r.archiveGain === flag)
        const sum = (key: "area" | "contacts" | "distance" | "failures" | "longestFlatSeconds") =>
          group.reduce((n, r) => n + r[key], 0)
        return {
          n: group.length,
          area: sum("area") / group.length,
          rate: (100 * sum("contacts")) / sum("distance"),
          failures: sum("failures"),
          longest: sum("longestFlatSeconds") / group.length,
        }
      })
      return {
        excludedSeed,
        worlds: a.n,
        localMeanArea: a.area,
        historyMeanArea: b.area,
        areaDelta: b.area - a.area,
        areaChangePct: 100 * (b.area / a.area - 1),
        localRate: a.rate,
        historyRate: b.rate,
        rateChangePct: 100 * (b.rate / a.rate - 1),
        localFailures: a.failures,
        historyFailures: b.failures,
        meanLongestDelta: b.longest - a.longest,
      }
    })
    checkCsv("frontiers-sensitivity", sensitivity)
  }
  console.log(name, rows.length, "drives and repeat, equal starts, area, contacts and time series")
}

export function checkDayCoverage(original: Record<string, number>[]) {
  const d = JSON.parse(gunzipSync(readFileSync(path + "day-coverage.json.gz")).toString("utf8"))
  const s = JSON.parse(gunzipSync(readFileSync(path + "desert.json.gz")).toString("utf8"))
  validateSnapshot(s)
  assert.equal(s.config.seed, 31415)
  assert.equal(s.tick, 84300 * 60)
  const start = original.find((r) => r.sim === 84300)!
  assert.equal(s.stats.distance, start.distance)
  assert.equal(s.stats.collisions, start.collisions)
  assert.equal(s.stats.success, start.goals)
  assert.equal(s.pilot.grid.area, start.observed)
  assert.equal(d.config.archiveGain, false)
  assert.equal(d.config.seed, 31415)
  assert.equal(d.series.length, 7200)
  assert.equal(d.checks.length, original.length)
  for (const [i, row] of original.entries()) {
    const reading = d.checks[i]
    assert(Object.keys(reading).length >= 18)
    for (const [key, value] of Object.entries(reading))
      assert.equal(value, row[key], "Daily replay mismatch at " + row.sim)
    assert.deepEqual(d.series[row.sim / 12 - 1], [
      row.sim,
      row.observed,
      row.distance,
      row.collisions,
      row.goals,
      row.failures,
      row.created,
    ])
  }
  let last = 0
  for (const [i, r] of d.series.entries()) {
    assert.equal(r[0], (i + 1) * 12)
    assert(r[1] >= last)
    last = r[1]
  }
  let prior = 0
  for (const r of d.targets) {
    assert(r[0] > prior && r[0] <= 86400)
    assert(r[3] > 0 && r[3] <= 49 && r[4] >= 0 && r[4] <= r[3])
    prior = r[0]
  }
  const interval = d.series.filter((r: number[]) => r[0] >= 84300 && r[0] <= 85200)
  assert.equal(interval.length, 76)
  assert(interval.every((r: number[]) => r[1] === start.observed && r[6] === start.created))
  const selected = d.targets.filter((r: number[]) => r[0] > 84300 && r[0] <= 85200)
  assert.equal(selected.length, 48)
  assert.equal(selected.filter((r: number[]) => r[4] === 0).length, 40)
  assert.equal(selected.filter((r: number[]) => r[4] < r[3]).length, 46)
  const longer = d.series.filter((r: number[]) => r[0] >= 84288 && r[0] <= 85308)
  assert.equal(longer.length, 86)
  assert(longer.every((r: number[]) => r[1] === start.observed))
  console.log(
    "Day coverage",
    d.targets.length,
    "selected targets,",
    original.length,
    "matched health readings, desert snapshot and plateau",
  )
}

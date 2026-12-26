import type { Role, Sensor } from "../vln/protocol"
import { latency } from "./scoring.ts"
import type { Grade, Round, RunSide, SideStats, WorldResult } from "./types"

export const sensorNames: Record<Sensor, string> = { rgb: "RGB", depth_mm: "Depth", lidar: "LiDAR" }
export const sensorsText = (s?: Sensor[]) => s?.map((k) => sensorNames[k]).join(" + ") || "—"
export const outcomes: Record<Grade["outcome"], string> = {
  complete: "到站停车",
  "wrong stop": "停错位置",
  "missed stop": "到过未停好",
  "missed waypoint": "漏过途经点",
  "no stop": "用尽步数",
  rollover: "翻覆",
  unscored: "仅观察",
}
export const pct = (v: number | null) => (v === null ? "—" : (v * 100).toFixed(1) + "%")
export const fmt = (v: number | null, n = 2) => (v === null ? "—" : v.toFixed(n))
export function stats(side: RunSide): SideStats {
  const { trip, controller } = side
  const { mean, p95 } = latency(side)
  return {
    ...side.grade,
    name: controller.name,
    sha256: controller.sha256,
    inputs: sensorsText(controller.sensors),
    contacts: trip.collisions,
    meters: trip.travel,
    steps: trip.steps.length,
    seconds: trip.elapsed,
    wh: trip.energy,
    meanMs: mean,
    p95Ms: p95,
    crossings: trip.crossings,
    ...(side.customScores ? { customScores: side.customScores } : {}),
  }
}
export function roundOf(r: WorldResult): Round {
  const { id, sequence, created, setting, seed, biome, initialWeather, far, mission } = r
  return {
    id,
    sequence,
    created,
    setting,
    seed,
    biome,
    initialWeather,
    far,
    goal: mission.goal?.id ?? "",
    instruction: mission.instruction,
    ...(mission.prompt ? { prompt: mission.prompt } : {}),
    ...(r.outOfView ? { outOfView: true } : {}),
    candidate: stats(r.candidate),
    ...(r.baseline ? { baseline: stats(r.baseline) } : {}),
    ...(r.customMetrics?.length ? { customMetrics: r.customMetrics } : {}),
  }
}
const mean = (items: (number | null)[]) => {
  const valid = items.filter((n): n is number => n !== null)
  return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null
}
export function summarize(rounds: Round[], role: Role = "candidate") {
  const all = rounds.flatMap((r) => (r[role] ? [r[role]!] : []))
  const scored = all.filter((s) => s.success !== null),
    n = scored.length
  const successes = scored.filter((s) => s.success).length
  const reached = scored.filter((s) => s.reached).length
  const failures: Partial<Record<Grade["outcome"], number>> = {}
  for (const s of scored) if (!s.success) failures[s.outcome] = (failures[s.outcome] ?? 0) + 1
  return {
    completed: all.length,
    scored: n,
    unscored: all.length - n,
    successes,
    reached,
    sr: n ? successes / n : null,
    osr: n ? reached / n : null,
    spl: mean(scored.map((s) => s.spl)),
    references: scored.filter((s) => s.spl !== null).length,
    ndtw: mean(scored.map((s) => s.ndtw)),
    error: mean(scored.map((s) => s.error)),
    contactRate: mean(all.map((s) => Number(s.contacts > 0))),
    meters: mean(all.map((s) => s.meters)),
    meanMs: mean(all.map((s) => s.meanMs)),
    failures,
  }
}
// Count consecutive B failures in one scene. Never join two different
// sequences, missing trials, ungraded commands, or adjacent scene groups.
export function longestFailures(rounds: Round[]) {
  let first = -1,
    length = 0,
    streak = 0
  for (const [index, row] of rounds.entries()) {
    const prev = rounds[index - 1]
    if (
      !prev ||
      prev.setting !== row.setting ||
      prev.sequence.id !== row.sequence.id ||
      prev.sequence.index + 1 !== row.sequence.index
    )
      streak = 0
    streak = row.candidate.success === false ? streak + 1 : 0
    if (streak > length) {
      first = index + 1 - streak
      length = streak
    }
  }
  return length ? { first: rounds[first], last: rounds[first + length - 1], length } : null
}
export function feedback(rounds: Round[], zh: boolean) {
  const s = summarize(rounds)
  if (!s.scored)
    return zh ? "未指定验收目标，单独记录行驶表现。" : "No success criterion. Motion is recorded separately."
  const errors = Object.entries(s.failures).sort((a, b) => b[1] - a[1])
  const pairs = rounds.filter(
    (r) => r.baseline && r.baseline.success !== null && r.candidate.success !== null,
  )
  const won = pairs.filter((r) => !r.baseline!.success && r.candidate.success).length
  const lost = pairs.filter((r) => r.baseline!.success && !r.candidate.success).length
  let note = zh
    ? `B 在 ${s.scored} 次有效任务中成功 ${s.successes} 次，成功率 ${pct(s.sr)}。`
    : `B completed ${s.successes} of ${s.scored} scored tasks (${pct(s.sr)}). `
  if (errors.length)
    note += zh
      ? "失败原因包括" +
        errors.map(([k, n]) => `“${outcomes[k as Grade["outcome"]]}” ${n} 次`).join("、") +
        "。"
      : "Failures included " + errors.map(([k, n]) => k + " (" + n + ")").join(", ") + ". "
  if (pairs.length)
    note += zh
      ? `配对任务中仅 B 成功 ${won} 次，仅 A 成功 ${lost} 次。`
      : `B alone succeeded ${won} times, A alone ${lost} times. `
  if (rounds[0]?.sequence.mode === "continuous")
    note += zh
      ? "连续任务可能沿用上轮终点，各轮数据相关。"
      : "Successive tasks may share endpoints and are correlated."
  return note
}

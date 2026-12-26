import type { Failure, Replay, Trail } from "../curriculum/failures"
import { recoveryAudit } from "./recovery"
export type Tag = "System" | "Mapping" | "Motion" | "World" | "Learning" | "Warning" | "Recovery"
export type Log = { t: number; tag: Tag; text: string }
export type Sample = {
  t: number
  area: number
  distance: number
  unique: number
  energy: number
  success: number | null
  collisions: number
  difficulty: number
  reward: number | null
}
const planner = () => ({ calls: 0, expanded: 0, ms: 0, repairs: 0, valid: 0 })
export const fresh = () => ({
  distance: 0,
  collisions: 0,
  success: 0,
  abort: 0,
  replans: 0,
  failures: 0,
  recoveries: 0,
  escaped: 0,
  audit: recoveryAudit(),
  rollovers: 0,
  lastFailure: 0,
  intervals: 0,
  planned: 0,
  atStart: 0,
  pathScore: 0,
  plans: { "A*": planner(), "D* Lite": planner() },
  distribution: {} as Record<string, number>,
  scenes: {} as Record<string, number>,
  outcomes: [] as boolean[],
  logs: [] as Log[],
  series: [] as Sample[],
  trajectory: [] as Trail[],
  beliefTrace: [] as Trail[],
  memory: [] as Failure[],
  replays: [] as Replay[],
  decimation: 1,
})
export type Stats = ReturnType<typeof fresh>
export const rate = (a: number, b: number) => (b ? a / b : null)
export function summary(s: Stats, t: number, area: number, unique: number, energy: number) {
  const attempts = s.success + s.abort,
    plans = Object.values(s.plans)
  return {
    simulationSeconds: t,
    area,
    unique,
    distance: s.distance,
    energy,
    goals: s.success,
    aborted: s.abort,
    efficiency: s.distance >= 1 ? rate(area, s.distance) : null,
    areaPerMinute: rate(60 * area, t),
    success: rate(s.success, attempts),
    recent: rate(s.outcomes.filter(Boolean).length, s.outcomes.length),
    collisions: s.collisions,
    collisionRate: rate(s.collisions * 100, s.distance),
    pathEfficiency: rate(s.pathScore, s.success),
    replans: s.replans,
    replanFrequency: rate(s.replans * 60, t),
    recoveries: s.recoveries,
    recoverySuccess: rate(s.escaped, s.recoveries),
    recoveryEvaluated: s.audit.evaluated,
    sustainedRecovery: rate(s.audit.resumed, s.audit.evaluated),
    failures: s.failures,
    mtbf: rate(s.intervals, s.failures - 1 > 0 ? s.failures - 1 : 0),
    rollovers: s.rollovers,
    latency: rate(
      plans.reduce((a, b) => a + b.ms, 0),
      plans.reduce((a, b) => a + b.calls, 0),
    ),
    plans: s.plans,
  }
}
export function sample(s: Stats, v: Sample) {
  if (s.series.length >= 1024) {
    s.series = s.series.filter((_, i) => i % 2 === 0)
    s.decimation *= 2
  }
  s.series.push(v)
}

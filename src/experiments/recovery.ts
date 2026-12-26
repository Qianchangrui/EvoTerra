import { dist, type Point } from "../core/math"
import type { Stats } from "./stats"

export type RecoveryCheck = Point & { id: number; at: number; area: number }
export type RecoveryOutcome = {
  t: number
  displacement: number
  newArea: number
  resumed: boolean
}
export function recoveryAudit() {
  return { queue: [] as RecoveryCheck[], evaluated: 0, resumed: 0 }
}

// Score exploration after the maneuver separately from immediate motor feedback.
// The simulator records displacement for evaluation only. The driver never sees it.
export function reviewRecoveries(s: Stats, t: number, position: Point, area: number) {
  const audit = s.audit
  while (audit.queue.length && t + 1e-7 >= audit.queue[0].at + 30) {
    const check = audit.queue.shift()!
    const displacement = dist(position, check)
    const newArea = area - check.area
    const resumed = displacement >= 5 && newArea >= 25
    const result = { t, displacement, newArea, resumed }
    audit.evaluated++
    if (resumed) audit.resumed++
    // JSON checkpoints do not preserve object identity between both records.
    const row = s.memory.find((v) => v.id === check.id)
    const replay = s.replays.find((v) => v.failure.id === check.id)
    if (row) row.followUp = result
    if (replay) replay.failure.followUp = result
  }
}

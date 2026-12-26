import { dist, type Point } from "../core/math.ts"
import { agreement } from "../vln/score.ts"
import type { EvalContext } from "../vln/evaluators.ts"
import {
  PAD_RADIUS,
  OBJECT_RADIUS,
  type Target,
  type Grade,
  type Mission,
  type Trip,
  type RunSide,
  type Start,
  type WorldResult,
} from "./types.ts"

export function distanceTo(p: Point, g: Target) {
  if (g.kind === "pad") return dist(p, g)
  if (g.object === "pine") return Math.max(0, dist(p, g) - g.w / 2)
  return Math.hypot(Math.max(0, Math.abs(g.x - p.x) - g.w / 2), Math.max(0, Math.abs(g.z - p.z) - g.d / 2))
}
export const tolerance = (target: Target) => (target.kind === "pad" ? PAD_RADIUS : OBJECT_RADIUS)
// Referee-side context for custom metrics. Distances use the real target footprint.
export function worldEvalContext(start: Start, m: Mission, side: RunSide): EvalContext {
  const { trip } = side,
    first = trip.steps[0],
    goal = m.goal,
    p0 = start.snapshot.body.pose
  const track = trip.steps.flatMap((s) => s.track.map(([x, z]) => ({ x, z })))
  const mean = latency(side).mean
  return {
    source: "world",
    id: m.instruction.slice(0, 40),
    instruction: m.instruction,
    start: { x: p0.x, z: p0.z, yaw: p0.yaw },
    final: { x: trip.final.x, z: trip.final.z, yaw: trip.final.yaw },
    track,
    goal: goal
      ? { x: goal.x, z: goal.z, tolerance: tolerance(goal), ...(goal.kind === "pad" ? { yaw: goal.yaw } : {}) }
      : null,
    trackGoalDist: goal ? [{ x: first.pose.x, z: first.pose.z }, ...track].map((p) => distanceTo(p, goal)) : [],
    finalGoalDist: goal ? distanceTo(trip.final, goal) : null,
    reference: first.reference?.points.map((p) => ({ x: p.x, z: p.z })) ?? null,
    shortest: first.reference?.distance ?? null,
    reason: trip.reason,
    travel: trip.travel,
    collisions: trip.collisions,
    elapsed: trip.elapsed,
    steps: trip.steps.length,
    maxSteps: m.steps,
    energyWh: trip.energy,
    meanLatencyMs: Number.isFinite(mean) ? mean : 0,
  }
}
export function grade(m: Mission, trip: Trip): Grade {
  const stopped = trip.reason === "stop"
  if (!m.goal)
    return {
      success: null,
      stopped,
      parked: null,
      closest: null,
      error: null,
      reached: null,
      via: null,
      outcome: "unscored",
      shortest: null,
      spl: null,
      ndtw: null,
      replans: 0,
      unavailable: 0,
    }
  const goal = m.goal,
    limit = tolerance(goal)
  let closest = Infinity,
    via: boolean | null = m.via ? false : null
  for (const step of trip.steps) {
    closest = Math.min(closest, distanceTo(step.pose, goal))
    for (const [x, z] of step.track) {
      const pt = { x, z }
      closest = Math.min(closest, distanceTo(pt, goal))
      if (m.via && !step.action.stop && distanceTo(pt, m.via) <= PAD_RADIUS) via = true
    }
  }
  const error = distanceTo(trip.final, goal)
  const parked = stopped && error <= limit
  const success = parked && via !== false
  const reached = closest <= limit
  const first = trip.steps[0],
    reference = first.reference,
    shortest = reference?.distance ?? null
  const spl =
    shortest === null || shortest === 0 ? null : success ? shortest / Math.max(shortest, trip.travel) : 0
  const actual = [
    { x: first.pose.x, z: first.pose.z },
    ...trip.steps.flatMap((s) => s.track.map(([x, z]) => ({ x, z }))),
  ]
  const ndtw = reference?.points.length ? agreement(reference.points, actual, limit) : null
  const unavailable = trip.steps.filter((s) => s.reference?.distance == null).length
  return {
    stopped,
    parked,
    success,
    reached,
    error,
    closest,
    via,
    shortest,
    spl,
    ndtw,
    unavailable,
    replans: trip.steps.length - 1,
    outcome: success
      ? "complete"
      : trip.reason === "rollover"
        ? "rollover"
        : parked
          ? "missed waypoint"
          : reached
            ? "missed stop"
            : stopped
              ? "wrong stop"
              : "no stop",
  }
}
export function latency(s: RunSide) {
  const ms = s.predictions.map((p) => p.ms).sort((a, b) => a - b)
  return { mean: ms.reduce((a, b) => a + b, 0) / ms.length, p95: ms[Math.ceil(ms.length * 0.95) - 1] }
}
export function insight(s: RunSide, zh: boolean) {
  const g = s.grade
  if (s.trip.reason === "rollover")
    return zh ? "车体翻覆，检查地形、转向和速度。" : "The rover rolled over. Check slope, steering and speed."
  if (g.success === null)
    return zh
      ? "自由指令没有指定验收位置，只记录轨迹、碰撞和停车。"
      : "No destination was specified. Inspect motion, contacts and the stop."
  if (g.success)
    return zh
      ? "按指定位置停车成功。核查行驶距离和接触次数，判断执行代价。"
      : "Stopped within the selected target. Review travel and contacts for the cost of this arrival."
  if (g.parked)
    return zh
      ? "停对终点，但发出停车指令前没有到过指定途经点。"
      : "Reached the destination but missed the required waypoint before braking."
  if (g.reached)
    return zh
      ? "进入过目标范围，最后没有停好。检查发出 STOP 时机和制动距离。"
      : "Entered the target zone. Check STOP timing and braking distance."
  if (s.trip.collisions)
    return zh
      ? "没有到达且发生接触。检查首次碰撞前的相机画面和绕行动作。"
      : "The rover made contact without reaching the zone. Check the frames before the first contact."
  return zh
    ? "未进入目标范围。对照目标位置、相机画面和每步动作检查方向。"
    : "Never entered the goal. Compare the target, camera view and steering."
}
export function compareWorld(data: WorldResult, zh: boolean) {
  const a = data.baseline,
    b = data.candidate
  if (!a) return insight(b, zh)
  const delta = (v: number) => (v > 0 ? "+" : "") + v.toFixed(2)
  const details = zh
    ? `B 相对 A 的路程变化 ${delta(b.trip.travel - a.trip.travel)} m，接触次数变化 ${b.trip.collisions - a.trip.collisions}。`
    : `B minus A travel ${delta(b.trip.travel - a.trip.travel)} m, contact change ${b.trip.collisions - a.trip.collisions}.`
  const conclusion =
    data.mission.goal === null
      ? zh
        ? "自由指令没有自动判定成败。"
        : "This instruction has no automatic success criterion."
      : a.grade.success === b.grade.success
        ? a.grade.success
          ? zh
            ? "双方都完成了本次目标。"
            : "Both completed this target."
          : zh
            ? "双方均未完成本次目标。"
            : "Neither completed this target."
        : b.grade.success
          ? zh
            ? "只有 B 完成本次目标。"
            : "Only B completed this target."
          : zh
            ? "只有 A 完成本次目标。"
            : "Only A completed this target."
  return (
    conclusion +
    " " +
    details +
    " " +
    (zh ? "单次结果不能代表整体性能。" : "One paired task does not establish overall performance.")
  )
}

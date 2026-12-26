import type { Biome, Challenge, Config, Weather } from "../core/config"
import { type Point } from "../core/math"
import type { Pose, Observation } from "../robot/interfaces"
import type { Notice } from "../navigation/pilot"
import { gaps, passage } from "../navigation/local"
import type { Obstacle } from "../world/generate"
import type { RecoveryOutcome } from "../experiments/recovery"

export type Cause =
  | "Unknown"
  | "Steep slope failure"
  | "Low friction failure"
  | "Narrow passage failure"
  | "Dynamic obstacle failure"
  | "Outdated map failure"
  | "Sensor degradation failure"
export type FailureNotice = Extract<Notice, { kind: "failure" }>
export type Trail = Point & { t: number; y: number; yaw: number }
export type Failure = FailureNotice & {
  id: number
  timestamp: string
  t: number
  seed: number
  position: Pose
  estimate: Pose
  biome: Biome
  slope: number
  density: number
  width: number | null
  friction: number
  visibility: number
  speed: number
  planner: Config["planner"]
  weather: Weather
  trajectory: Trail[]
  sensor: {
    front: number
    rear: number
    left: number | null
    right: number | null
    returns: number
    rays: number
    slip: number
    degraded: boolean
  }
  result: "Pending" | "Completed" | "Escaped" | "Unresolved"
  followUp?: RecoveryOutcome
  cause: Cause
  challenge: Challenge | null
}
export type Replay = { failure: Failure; objects: Obstacle[]; config: Config }
export function evidence(o: Observation) {
  const g = gaps(o)
  let hits = 0
  for (const b of o.scan) if (b.hit) hits++
  return {
    front: g.front,
    rear: g.rear,
    ...passage(o),
    returns: hits,
    rays: o.scan.length,
    slip: o.slip,
    degraded: o.degraded,
  }
}
export function contexts(o: Observation, moving: boolean, change: boolean) {
  const g = passage(o),
    out = new Set<Challenge>()
  if (g.width !== null && g.width < 3.9 && (g.left ?? Infinity) < 2.4 && (g.right ?? Infinity) < 2.4)
    out.add("Narrow")
  if (o.surface.mu < 0.46) out.add("Slippery")
  if (o.surface.slope > 0.22) out.add("Rough")
  if (moving) out.add("Moving")
  if (change) out.add("Change")
  return out
}
// Causes are hypotheses, stored separately from the observed failure.
export function diagnose(o: Observation, f: FailureNotice): [Cause, Challenge | null] {
  const seen = contexts(o, f.moving, f.stale)
  if (
    seen.has("Narrow") &&
    ["Dead end", "Stuck", "Collision", "Excessive replanning", "Path planning failure"].includes(f.symptom)
  )
    return ["Narrow passage failure", "Narrow"]
  if (seen.has("Slippery") && (o.slip > 0.54 || f.symptom === "Slip"))
    return ["Low friction failure", "Slippery"]
  if (seen.has("Rough") && (f.symptom === "Rollover" || o.slip > 0.42))
    return ["Steep slope failure", "Rough"]
  if (f.moving && ["Collision", "Excessive replanning"].includes(f.symptom))
    return ["Dynamic obstacle failure", "Moving"]
  if (f.stale && f.symptom === "Path planning failure") return ["Outdated map failure", "Change"]
  if (o.degraded && o.scan.length < 90 && f.symptom === "Collision")
    return ["Sensor degradation failure", null]
  return ["Unknown", null]
}

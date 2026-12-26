import { clamp, type Point } from "../core/math"
import type { Profile } from "../learning/profiles"
import type { Command, Observation } from "./interfaces"

// This is the complete, serializable inference boundary. The world, body,
// generator, validation flood and privileged metrics never cross it.
export type PolicyInput = {
  observation: Observation
  waypoints: Point[]
  parameters: Profile
  suggested: Command
}
export interface MotionPolicy {
  readonly id: string
  infer(input: PolicyInput): Command
}
export function inferBounded(policy: MotionPolicy, input: PolicyInput): Command {
  const limit = input.parameters
  const result = policy.infer(structuredClone(input))
  if (!Number.isFinite(result?.turn) || !Number.isFinite(result?.speed))
    throw Error("Invalid command from " + policy.id)
  return {
    turn: clamp(result.turn, -limit.turn, limit.turn),
    speed: clamp(result.speed, -Math.min(1.45, limit.speed), limit.speed),
  }
}

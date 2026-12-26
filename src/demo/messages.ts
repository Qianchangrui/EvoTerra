import type { Point } from "../core/math"
import type { Frame } from "../workers/frames"
import type { Chunk } from "../world/generate"
import type { LiveRecord } from "../field/live"
import type { LivePlan } from "../field/live-plan"
import type { Action, Motion } from "../vln/protocol"

export const colors = ["blue", "orange", "green"] as const
export type Color = (typeof colors)[number]
export type Direction = "up" | "down" | "left" | "right"
export type DemoMode = "ready" | "manual" | "running" | "paused" | "finished" | "limit" | "rollover"

export type Input =
  | { type: "reset" | "pause" | "resume" | "brake" }
  | { type: "start"; destination: Color | Point; text: string; zh: boolean }
  | { type: "steer"; speed: number; turn: number }
  | { type: "decision"; turn: number; step: number; action: Action; ms: number }

export type Output =
  | { type: "error" }
  | { type: "invalid"; issue: NonNullable<LivePlan["issue"]> }
  | { type: "view"; data: Frame; chunks?: Chunk[]; mode: DemoMode; observe?: Motion; result?: LiveRecord }

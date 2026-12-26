import type { Point } from "../core/math"
import type { CustomMetricDef, CustomMetricValue } from "./evaluators.ts"

export const PROTOCOL = "evoterra-depot-v1"
export const CAMERA = { width: 160, height: 96, hfov_deg: 92, max_depth_m: 40 } as const
export const RADIUS = 1.5
export const MAX_STEPS = 72
export const TICKS = 30
export const HZ = 60
export const STEP = TICKS / HZ
export const STOP_TICKS = 90
export const SPEED = 2.6
export const TURN = 1.6
export const CLEARANCE = 1.4
export const SAMPLE = 0.5
export const suites = ["quick", "development", "evaluation", "wording", "custom"] as const
export type Suite = (typeof suites)[number]
// A custom suite has as many commands as the user wrote. Its size comes from the task list.
export const suiteSize = (s: Suite) => (s === "evaluation" ? 24 : s === "quick" ? 6 : s === "custom" ? 0 : 12)
export const MAX_FILE = 24 * 1024 * 1024
export type Layout = "open" | "shelves" | "gates"
export type Position = Point & { y: number; yaw: number }
export type Action = { speed: number; turn: number; stop: boolean }
export const discrete = {
  STOP: [0, 0],
  MOVE_FORWARD: [2, 0],
  MOVE_BACKWARD: [-1.5, 0],
  TURN_LEFT: [0, 1.15],
  TURN_RIGHT: [0, -1.15],
  WAIT: [0, 0],
} as const

export function parseAction(raw: unknown): Action {
  if (typeof raw === "string" && Object.hasOwn(discrete, raw)) {
    const [speed, turn] = discrete[raw as keyof typeof discrete]
    return { speed, turn, stop: raw === "STOP" }
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const { speed, turn, stop } = raw as Record<string, unknown>
    if (Object.keys(raw).some((k) => !["speed", "turn", "stop"].includes(k)))
      throw Error("Unexpected action field. Use speed, turn and optional stop.")
    if (stop === true && (speed === undefined || speed === 0) && (turn === undefined || turn === 0))
      return { speed: 0, turn: 0, stop: true }
    if (
      (stop === undefined || stop === false) &&
      typeof speed === "number" &&
      Number.isFinite(speed) &&
      speed >= -1.5 &&
      speed <= SPEED &&
      typeof turn === "number" &&
      Number.isFinite(turn) &&
      Math.abs(turn) <= TURN
    )
      return { speed, turn, stop: false }
  }
  throw Error(
    "Expected STOP, MOVE_FORWARD, MOVE_BACKWARD, TURN_LEFT, TURN_RIGHT, WAIT or {speed: -1.5..2.6 m/s, turn: -1.6..1.6 rad/s}. Positive turn is left.",
  )
}

// Explicit allowlist. The task definition, verifier, other controller and map never enter this packet.
export type Packet = {
  instruction: string
  step: number
  max_steps: number
  dt: number
  collision: boolean
  speed: number
  heading: number
  previous: Action | null
  width: number
  height: number
  hfov_deg: number
  rgb: string
  depth_mm: string
}
export type Sensor = "rgb" | "depth_mm" | "lidar"
export type Laser = { lidar: number[]; lidar_angles: number[]; lidar_max_m: number }
export type SensorPacket = Omit<Packet, "rgb" | "depth_mm" | "hfov_deg" | "width" | "height"> &
  Partial<Pick<Packet, "rgb" | "depth_mm" | "hfov_deg" | "width" | "height"> & Laser>
export type Motion = { collision: boolean; speed: number; heading: number; previous: Action | null }
export type StopReason = "stop" | "budget" | "rollover"
export type Decision = {
  inputHash?: string
  sensors?: Sensor[]
  laser?: Laser
  step: number
  pose: Position
  action: Action
  ms: number
  collisions: number
  motion: Motion
  ticks: number
  // Tick-level evidence for path metrics. Each pair is the post-step body center in metres.
  track: [number, number][]
}
export type Route = {
  decisions: Decision[]
  final: Position
  reason: StopReason
  firstImage: string
}
export type Task = {
  phrase?: "named" | "relative"
  id: string
  seed: number
  layout: Layout
  instruction: string
  start: Position
  goal: Point
  gate: number | null
  reference: Point[]
  shortest: number
}
export type Score = {
  success: boolean
  compliant: boolean
  entered: boolean
  gateOk: boolean
  crossed: number | null
  error: number
  closest: number
  path: number
  spl: number
  ndtw: number
  sdtw: number
  contacts: number
  decisions: number
  seconds: number
  meanMs: number
  outcome: string
}
export type Episode = Route & { score: Score; customScores?: Record<string, CustomMetricValue> }
export type Pair = { task: Task; baseline: Episode; candidate: Episode }
export const roles = ["baseline", "candidate"] as const
export type Role = (typeof roles)[number]
export type ModelFile = { file: string; bytes: number; sha256: string }
export type Controller = {
  sensors?: Sensor[]
  sensorSource?: "declared" | "detected"
  instructionMode?: "callback" | "cached"
  name: string
  kind: "python" | "javascript"
  sha256: string
  runtime: string
  loadMs: number
  assets?: ModelFile[]
}
export type Bundle = {
  protocol: typeof PROTOCOL
  run: string
  suite: Suite
  created: string
  durationMs: number
  timeoutMs: number
  processMode: "reuse" | "isolated"
  agents: Record<Role, Controller>
  pairs: Pair[]
  // Present only for a user-written task list or when custom metrics were switched on.
  customTasks?: Task[]
  customMetrics?: CustomMetricDef[]
}
export type Registered = {
  id: string
  name: string
  kind: Controller["kind"]
  hash: string
  example: boolean
}
export type Probe = { agent: Controller; instruction: string; action: Action; ms: number; inputHash: string }
export type Job = {
  id: string
  state: "running" | "done" | "failed" | "canceled"
  completed: number
  total: number
  message: string
  candidate: string
  baseline: string
  suite: Suite
  checking: boolean
  probe?: Probe
}
export type Menu = {
  token: string
  agents: Registered[]
  runs: { id: string; title: string }[]
  evaluators?: CustomMetricDef[]
  job?: Job
  python: string | null
  folder: string
}

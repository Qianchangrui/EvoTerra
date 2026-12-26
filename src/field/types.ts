import type { Biome, Weather } from "../core/config"
import type { Point } from "../core/math"
import type { Snapshot } from "../simulation/simulation"
import type { Log } from "../experiments/stats"
import type { Pose } from "../robot/interfaces"
import type { Action, Controller, Motion, Role, StopReason, Sensor, Laser } from "../vln/protocol"
import type { Kind, Obstacle } from "../world/generate"
import type { CustomMetricDef, CustomMetricValue } from "../vln/evaluators"

export const FIELD_PROTOCOL = "evoterra-world-v1"
export const PAD_RADIUS = 1.65
export const OBJECT_RADIUS = 2.35
export const MAX_FIELD_STEPS = 180
export const conditions = ["Clear", "Fog", "Rain", "Dust", "Night"] as const
export const paint = { blue: 0x237bf9, orange: 0xff6719, green: 0x27d863, purple: 0xba42eb, yellow: 0xffdc15 }
export type Paint = keyof typeof paint
export type Station = Point & { kind: "pad"; id: string; color: Paint; yaw: number }
export type Landmark = Point & {
  kind: "landmark"
  id: string
  object: Kind
  w: number
  d: number
  side: "left" | "right" | "ahead" | "behind"
}
export type Target = Station | Landmark
export type WorldSource = "current" | "new" | "endpoint"
export type WorldSetup = {
  source: WorldSource
  biome?: Biome
  seed?: number
  weather?: Weather
  events?: boolean
  room?: boolean
  volatile?: boolean
  far?: boolean
  outOfView?: boolean
}
export type Reference = {
  points: Point[]
  distance: number | null
  expanded: number
  viaIndex: number | null
  blocked?: "start" | "window" | "unreachable"
}
export type Plan = { reference: Reference | null; en: string; zh: string }
export type Mission = {
  instruction: string
  prompt?: "goal" | "route" | "custom"
  goal: Target | null
  via: Station | null
  steps: number
}
export type Start = {
  obstacles: Obstacle[]
  source: WorldSource
  far: boolean
  outOfView?: boolean
  snapshot: Snapshot
  targets: Target[]
}
export type TrailStep = {
  actors: Obstacle[]
  reference: Reference | null
  step: number
  time: number
  pose: Pose
  end: Pose
  ticks: number
  track: [number, number][]
  action: Action
  motion: Motion
  collisions: number
  weather: Weather
  biome: Biome
  chunks: number
  event: string
}
export type Trip = {
  events: Log[]
  steps: TrailStep[]
  reason: StopReason
  final: Pose
  elapsed: number
  travel: number
  collisions: number
  crossings: number
  energy: number
}
export type WorldStatus = {
  reference: Reference | null
  key: number
  phase: "preview" | "thinking" | "driving" | "done"
  source: WorldSource
  role: Role
  step: number
  stations: Station[]
  action?: Action
  travel: number
  collisions: number
  elapsed: number
  crossings: number
  passed: boolean
  error: number | null
  closest: number | null
}
export type Grade = {
  shortest: number | null
  spl: number | null
  ndtw: number | null
  replans: number
  unavailable: number
  success: boolean | null
  stopped: boolean
  parked: boolean | null
  closest: number | null
  error: number | null
  reached: boolean | null
  via: boolean | null
  outcome: "complete" | "wrong stop" | "missed stop" | "missed waypoint" | "no stop" | "rollover" | "unscored"
}
export type Prediction = {
  action: Action
  inputHash: string
  ms: number
  laser?: Laser
  rgbHash?: string
  depthHash?: string
}
export type RunSide = {
  controller: Controller
  predictions: Prediction[]
  trip: Trip
  grade: Grade
  customScores?: Record<string, CustomMetricValue>
}
export type Sequence = {
  id: string
  index: number
  mode: "single" | "independent" | "continuous"
  total: number
  perScene?: number
  restarted?: "rollover" | "no route"
}
export const sceneIndex = (s: Sequence) => (s.perScene ? ((s.index - 1) % s.perScene) + 1 : s.index)
export const followsPrevious = (s: Sequence) =>
  s.mode === "continuous" && sceneIndex(s) > 1 && s.restarted === undefined
export const sceneAt = (s: Sequence) =>
  s.perScene ? (["room", "world", "changing"] as const)[Math.floor((s.index - 1) / s.perScene)] : undefined
export type Setting = "room" | "world" | "changing"
export type WorldResult = {
  grid: {
    spacing: number
    clearance: number
    maxSlopeRad: number
    margin: number
    maxSpan: number
    neighbors: number
  }
  tolerance: number | null
  sequence: Sequence
  setting: Setting
  far: boolean
  outOfView?: boolean
  obstacles: Obstacle[]
  protocol: typeof FIELD_PROTOCOL
  id: string
  created: string
  seed: number
  biome: Biome
  initialWeather: Weather
  events: boolean
  source: WorldSource
  mission: Mission
  stations: Station[]
  start: Pose
  tick: number
  timeoutMs: number
  quality: string
  candidate: RunSide
  baseline?: RunSide
  customMetrics?: CustomMetricDef[]
}
export type SideStats = Grade & {
  name: string
  sha256: string
  inputs: string
  contacts: number
  meters: number
  steps: number
  seconds: number
  wh: number
  meanMs: number
  p95Ms: number
  crossings: number
  customScores?: Record<string, CustomMetricValue>
}
export type Round = Pick<
  WorldResult,
  "id" | "created" | "sequence" | "setting" | "seed" | "biome" | "initialWeather" | "far" | "outOfView"
> & {
  prompt?: Mission["prompt"]
  goal: string
  instruction: string
  candidate: SideStats
  baseline?: SideStats
  customMetrics?: CustomMetricDef[]
}
export type OpenWorld = {
  key: string
  candidate: string
  candidateHash: string
  baseline?: string
  baselineHash?: string
  timeoutMs: number
  start: Start
  mission: Mission
  quality: string
  sequence: Sequence
}
export type LiveSide = { id: string; role: Role; controller: Controller }
export type ActWorld = {
  key: string
  id: string
  role: Role
  motion: Motion
  step: number
  rgb?: string
  depth_mm?: string
  laser?: Laser
}
export type CloseWorld = { key: string; id: string; role: Role; trip: Trip }
export type Ended = { next: LiveSide } | { result: WorldResult }
export type FieldRequest =
  | { type: "world-plan"; seq: number; goal: Target | null; via: Station | null }
  | { type: "world-config"; setup: WorldSetup }
  | { type: "world-begin"; trial: string; mission: Mission; role: Role; sensors: Sensor[] }
  | { type: "world-command"; trial: string; step: number; action: Action }
  | { type: "world-markers"; enabled: boolean }
  | { type: "world-return"; here: boolean; continuous?: boolean }
  | { type: "world-reset" }
export type FieldEvent =
  | { type: "world-planned"; seq: number; plan: Plan }
  | { type: "world-ready"; start: Start }
  | { type: "world-observe"; trial: string; step: number; motion: Motion; laser?: Laser }
  | { type: "world-finished"; trial: string; trip: Trip }
  | { type: "world-failed"; error: string }
  | { type: "world-closed" }
export const sideLabel = (side: Role) => (side === "candidate" ? "B" : "A")

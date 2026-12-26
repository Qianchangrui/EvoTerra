import { CONTROL } from "../core/config"
import { angle, dist, type Point } from "../core/math"
import type { Simulation } from "../simulation/simulation"
import { laser } from "../sensors/suite"
import {
  STOP_TICKS,
  TICKS,
  parseAction,
  type Action,
  type Laser,
  type Motion,
  type Sensor,
  type Controller,
} from "../vln/protocol"
import { evaluateDefinitions, type CustomMetricDef, type CustomMetricValue } from "../vln/evaluators"
import { distanceTo } from "./scoring"
import { planLive, type GoalChoice, type LivePlan, type LiveGoal } from "./live-plan"
import { WorldMap } from "./planner"
import type { Reference, Station } from "./types"
export type { GoalChoice, LiveGoal } from "./live-plan"

// A policy drives the ordinary streaming world with no step budget. The explorer, recovery and
// learning stay suspended while it holds the wheels. The referee-side goal below only feeds the HUD.
type Pose2 = Point & { yaw: number }
export type LiveEnd = "stop" | "rollover" | "interrupted" | "released" | "error" | "running"
export type ExportFormat = "zip" | "html" | "csv" | "json"
export type LiveRecord = {
  turn: number
  controller: Controller
  instruction: string
  memory: "fresh" | "keep" | "reset"
  seed: number
  biome: string
  weather: string
  startTick: number
  endTick: number
  start: Pose2
  final: Pose2
  stations: Station[]
  goal: LiveGoal | null
  reference: Reference | null
  track: Point[]
  sampleEvery: number
  ended: LiveEnd
  steps: number
  decisions: number
  travel: number
  elapsed: number
  collisions: number
  energyWh: number
  meanLatencyMs: number | null
  closest: number | null
  error: number | null
  success: boolean | null
  spl: number | null
  customScores?: Record<string, CustomMetricValue>
}
export type LiveVlnStatus = {
  key: string
  turn: number
  choice: GoalChoice
  stations: Station[]
  route: Point[]
  shortest: number | null
  name: string
  phase: "thinking" | "driving" | "idle"
  step: number
  instruction: string
  sensors: Sensor[]
  action?: Action
  travel: number
  collisions: number
  elapsed: number
  goal: LiveGoal | null
  closest: number | null
  error: number | null
  yawErrorDeg: number | null
  ended?: "stop" | "rollover"
  customScores?: Record<string, CustomMetricValue>
}
export type LiveRequest =
  | {
      type: "live-vln-start"
      key: string
      controller: Controller
      instruction: string
      goal: GoalChoice
      evaluators: CustomMetricDef[]
    }
  | { type: "live-vln-command"; key: string; turn: number; step: number; action: Action; ms: number }
  | { type: "live-vln-prompt"; key: string; instruction: string; goal: GoalChoice; reset: boolean }
  | { type: "live-vln-plan"; id: number; goal: GoalChoice }
  | { type: "live-vln-export"; format: ExportFormat }
  | { type: "live-vln-evaluators"; specs: CustomMetricDef[] }
  | { type: "live-vln-stop"; failed?: boolean; dismiss?: boolean }
export type LiveEvent =
  | {
      type: "live-vln-observe"
      key: string
      turn: number
      step: number
      instruction: string
      motion: Motion
      laser?: Laser
    }
  | { type: "live-vln-record"; row: LiveRecord }
  | { type: "live-vln-exported"; format: ExportFormat; active?: LiveRecord }
  | { type: "live-vln-preview"; id: number; plan: LivePlan }
  | { type: "live-vln-stopped"; key: string; reason: string }

export class LiveDrive {
  phase: LiveVlnStatus["phase"] = "thinking"
  step = 0
  action?: Action
  previous: Action | null = null
  travel = 0
  collisions = 0
  closest: number | null = null
  ended?: "stop" | "rollover"
  awaiting = false
  readonly plan: LivePlan
  private planner: WorldMap
  private route: Point[]
  private sampled: Point[] = []
  private interval = 1
  private latency = 0
  private decisions = 0
  private initialEnergy: number
  private biome: string
  private weather: string
  private recorded = false
  private ticks = 0
  private limit = 0
  private lastContacts = 0
  private actionContacts = 0
  private lastContact = false
  private initialYaw: number
  private startTick: number
  private start: { x: number; z: number; yaw: number }
  private evaluators: CustomMetricDef[]
  constructor(
    readonly sim: Simulation,
    readonly key: string,
    readonly controller: Controller,
    readonly instruction: string,
    evaluators: CustomMetricDef[],
    choice: GoalChoice,
    readonly turn = 1,
    readonly memory: LiveRecord["memory"] = "fresh",
    stations: Station[] = [],
  ) {
    const p = sim.phy.pose()
    this.initialYaw = sim.obs?.pose.yaw ?? p.yaw
    this.startTick = sim.tick
    this.initialEnergy = sim.phy.energy
    this.biome = sim.obs!.surface.biome
    this.weather = sim.events.weather
    this.start = { x: p.x, z: p.z, yaw: p.yaw }
    this.evaluators = evaluators
    this.plan = planLive(sim, choice, stations)
    this.route = this.plan.reference?.points ?? []
    this.planner = new WorldMap(sim)
    this.closest = this.distance(p)
    this.sampled.push({ x: p.x, z: p.z })
    sim.pilot.mode = "VLN"
    sim.log("Motion", "Live VLN · " + controller.name + " · prompt " + turn)
  }
  get goal() {
    return this.plan.goal
  }
  get sensors() {
    return this.controller.sensors ?? []
  }
  get name() {
    return this.controller.name
  }
  get elapsed() {
    return (this.sim.tick - this.startTick) / 60
  }
  setEvaluators(specs: CustomMetricDef[]) {
    this.evaluators = specs
  }
  private distance(p: Point) {
    if (!this.goal) return null
    return this.plan.target ? distanceTo(p, this.plan.target) : dist(p, this.goal)
  }
  next(instruction: string, choice: GoalChoice, reset: boolean) {
    return new LiveDrive(
      this.sim,
      this.key,
      this.controller,
      instruction,
      this.evaluators,
      choice,
      this.turn + 1,
      reset ? "reset" : "keep",
      this.plan.stations,
    )
  }
  motion(): Motion {
    const s = this.sim,
      v = s.phy.body.linvel(),
      p = s.phy.pose()
    return {
      collision: this.lastContacts > 0,
      previous: this.previous,
      speed: Math.sin(p.yaw) * v.x + Math.cos(p.yaw) * v.z,
      heading: angle(s.obs!.pose.yaw - this.initialYaw),
    }
  }
  request(): LiveEvent | undefined {
    if (this.phase !== "thinking" || this.awaiting) return
    this.awaiting = true
    const { phy, t, obs, events } = this.sim
    return {
      type: "live-vln-observe",
      key: this.key,
      turn: this.turn,
      step: this.step,
      instruction: this.instruction,
      motion: this.motion(),
      laser: this.sensors.includes("lidar") ? laser(phy, t, obs!.surface, events.weather) : undefined,
    }
  }
  command(step: number, raw: Action, ms = 0) {
    if (this.phase !== "thinking" || !this.awaiting || step !== this.step)
      throw Error("Out-of-order policy command.")
    const action = parseAction(raw)
    this.latency += ms
    this.decisions++
    this.action = action
    this.limit = action.stop ? STOP_TICKS : TICKS
    this.ticks = 0
    this.actionContacts = 0
    this.awaiting = false
    this.phase = "driving"
  }
  // One ordinary 100 ms exploration interval with the policy command held constant.
  advance() {
    const action = this.action
    if (this.phase !== "driving" || !action) throw Error("No active live action.")
    const s = this.sim
    let rolled = false,
      previous = s.phy.pose()
    s.advance({
      command: { speed: action.speed, turn: action.turn },
      tick: (phy) => {
        const p = phy.pose()
        this.travel += dist(previous, p)
        previous = p
        if (phy.collided && !this.lastContact) {
          this.collisions++
          this.actionContacts++
        }
        this.lastContact = phy.collided
        if (Math.abs(p.roll) > 1.5 || Math.abs(p.pitch) > 1.5 || p.y < s.land.height(p.x, p.z) - 1)
          rolled = true
        const d = this.distance(p)
        if (d !== null) this.closest = Math.min(this.closest ?? Infinity, d)
      },
    })
    this.ticks += CONTROL
    if (rolled || this.ticks >= this.limit) {
      this.previous = action
      this.lastContacts = this.actionContacts
      this.step++
      if (this.step % this.interval === 0) {
        this.sampled.push({ x: previous.x, z: previous.z })
        if (this.sampled.length >= 512) {
          this.sampled = this.sampled.filter((_, i) => i % 2 === 0)
          this.interval *= 2
        }
      }
      if (this.plan.target && this.step % 5 === 0 && !rolled && !action.stop)
        this.route = this.planner.plan(this.plan.target, null).points
      if (rolled) {
        this.phase = "idle"
        this.ended = "rollover"
        s.log("Motion", "Live VLN · rollover")
      } else if (action.stop) {
        this.phase = "idle"
        this.ended = "stop"
        s.log("Motion", "Live VLN · stopped, waiting for a new instruction")
      } else this.phase = "thinking"
    }
  }
  status(): LiveVlnStatus {
    const p = this.sim.phy.pose()
    const error = this.distance(p)
    const face = this.goal ? (this.goal.yaw ?? Math.atan2(this.goal.x - p.x, this.goal.z - p.z)) : null
    const out: LiveVlnStatus = {
      key: this.key,
      turn: this.turn,
      choice: this.plan.choice,
      stations: this.plan.stations,
      route: this.route,
      shortest: this.plan.reference?.distance ?? null,
      name: this.name,
      phase: this.phase,
      step: this.step,
      instruction: this.instruction,
      sensors: this.sensors,
      action: this.action,
      travel: this.travel,
      collisions: this.collisions,
      elapsed: this.elapsed,
      goal: this.goal,
      closest: this.closest,
      error,
      yawErrorDeg: face === null ? null : (Math.abs(angle(p.yaw - face)) * 180) / Math.PI,
      ...(this.ended ? { ended: this.ended } : {}),
    }
    const defs = this.evaluators.filter((d) => d.kind !== "script")
    if (defs.length)
      out.customScores = evaluateDefinitions(defs, {
        source: "live",
        id: this.key,
        instruction: this.instruction,
        start: this.start,
        final: { x: p.x, z: p.z, yaw: p.yaw },
        track: this.sampled,
        goal: this.goal
          ? { x: this.goal.x, z: this.goal.z, tolerance: this.goal.tolerance, yaw: this.goal.yaw }
          : null,
        trackGoalDist: this.closest === null ? [] : [this.closest],
        finalGoalDist: error,
        reference: this.plan.reference?.points ?? null,
        shortest: this.plan.reference?.distance ?? null,
        reason: this.ended ?? "live",
        travel: this.travel,
        collisions: this.collisions,
        elapsed: this.elapsed,
        steps: this.step,
        maxSteps: Math.max(1, this.step),
        energyWh: this.sim.phy.energy - this.initialEnergy,
        meanLatencyMs: this.latency / Math.max(this.decisions, 1),
      })
    return out
  }
  record(reason: LiveEnd): LiveRecord | undefined {
    if (this.recorded) return
    const ended = this.ended ?? reason
    if (ended !== "running") this.recorded = true
    const { error, goal, customScores, shortest } = this.status()
    const success =
      goal && !this.plan.issue && error !== null && (ended === "stop" || ended === "rollover")
        ? ended === "stop" && error <= goal.tolerance
        : null
    const spl =
      success === null || shortest === null || shortest === 0
        ? null
        : success
          ? shortest / Math.max(this.travel, shortest)
          : 0
    const { x, z, yaw } = this.sim.phy.pose()
    const track = this.sampled.slice()
    if (dist(track[track.length - 1], { x, z }) > 0) track.push({ x, z })
    return {
      turn: this.turn,
      controller: this.controller,
      instruction: this.instruction,
      memory: this.memory,
      seed: this.sim.config.seed,
      biome: this.biome,
      weather: this.weather,
      startTick: this.startTick,
      endTick: this.sim.tick,
      start: this.start,
      final: { x, z, yaw },
      stations: this.plan.stations,
      goal,
      reference: this.plan.reference,
      track,
      sampleEvery: this.interval,
      ended,
      steps: this.step,
      decisions: this.decisions,
      travel: this.travel,
      elapsed: this.elapsed,
      collisions: this.collisions,
      energyWh: this.sim.phy.energy - this.initialEnergy,
      meanLatencyMs: this.decisions ? this.latency / this.decisions : null,
      closest: this.closest,
      error,
      success,
      spl,
      customScores,
    }
  }
}

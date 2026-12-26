import { CONTROL } from "../core/config"
import { angle, dist, type Point } from "../core/math"
import type { Simulation } from "../simulation/simulation"
import { laser } from "../sensors/suite"
import { STOP_TICKS, TICKS, parseAction, type Action, type Laser, type Motion, type Sensor } from "../vln/protocol"
import { evaluateDefinitions, type CustomMetricDef, type CustomMetricValue } from "../vln/evaluators"
import { distanceTo, tolerance } from "./scoring"
import { targetName, targetsFor } from "./targets"
import { WorldMap } from "./planner"
import { PAD_RADIUS, type Target } from "./types"

// A policy drives the ordinary streaming world with no step budget. The explorer, recovery and
// learning stay suspended while it holds the wheels. The referee-side goal below only feeds the HUD.
export type LiveGoal = { x: number; z: number; yaw?: number; label: string; tolerance: number }
export type GoalChoice = "none" | "ahead" | "nearest"
export type LiveVlnStatus = {
  key: string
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
      name: string
      instruction: string
      sensors: Sensor[]
      goal: GoalChoice
      evaluators: CustomMetricDef[]
    }
  | { type: "live-vln-command"; key: string; step: number; action: Action }
  | { type: "live-vln-prompt"; key: string; instruction: string }
  | { type: "live-vln-goal"; goal: GoalChoice }
  | { type: "live-vln-evaluators"; specs: CustomMetricDef[] }
  | { type: "live-vln-stop" }
export type LiveEvent =
  | { type: "live-vln-observe"; key: string; step: number; instruction: string; motion: Motion; laser?: Laser }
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
  goal: LiveGoal | null = null
  private target?: Target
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
    readonly name: string,
    readonly sensors: Sensor[],
    public instruction: string,
    evaluators: CustomMetricDef[],
    choice: GoalChoice,
  ) {
    const p = sim.phy.pose()
    this.initialYaw = sim.obs?.pose.yaw ?? p.yaw
    this.startTick = sim.tick
    this.start = { x: p.x, z: p.z, yaw: p.yaw }
    this.evaluators = evaluators
    this.setGoal(choice)
    sim.pilot.mode = "VLN"
    sim.log("Motion", "Live VLN · " + name + " · exploration suspended")
  }
  get elapsed() {
    return (this.sim.tick - this.startTick) / 60
  }
  setEvaluators(specs: CustomMetricDef[]) {
    this.evaluators = specs
  }
  private distance(p: Point) {
    if (!this.goal) return null
    return this.target ? distanceTo(p, this.target) : dist(p, this.goal)
  }
  setGoal(choice: GoalChoice) {
    const p = this.sim.phy.pose()
    this.target = undefined
    this.goal = null
    if (choice === "ahead")
      this.goal = {
        x: p.x + Math.sin(p.yaw) * 15,
        z: p.z + Math.cos(p.yaw) * 15,
        label: "15 m ahead",
        tolerance: PAD_RADIUS,
      }
    else if (choice === "nearest") {
      const list = targetsFor(this.sim, new WorldMap(this.sim))
      const pick = list.find((t) => t.kind === "pad") ?? list[0]
      if (pick) {
        this.target = pick
        this.goal = {
          x: pick.x,
          z: pick.z,
          ...(pick.kind === "pad" ? { yaw: pick.yaw } : {}),
          label: targetName(pick, false),
          tolerance: tolerance(pick),
        }
      }
    }
    this.closest = this.distance(p)
  }
  prompt(instruction: string) {
    this.instruction = instruction
    if (this.phase === "idle" && this.ended !== "rollover") {
      this.phase = "thinking"
      this.ended = undefined
    }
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
      step: this.step,
      instruction: this.instruction,
      motion: this.motion(),
      laser: this.sensors.includes("lidar") ? laser(phy, t, obs!.surface, events.weather) : undefined,
    }
  }
  command(step: number, raw: Action) {
    if (this.phase !== "thinking" || !this.awaiting || step !== this.step) throw Error("Out-of-order policy command.")
    const action = parseAction(raw)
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
        if (Math.abs(p.roll) > 1.5 || Math.abs(p.pitch) > 1.5 || p.y < s.land.height(p.x, p.z) - 1) rolled = true
        const d = this.distance(p)
        if (d !== null) this.closest = Math.min(this.closest ?? Infinity, d)
      },
    })
    this.ticks += CONTROL
    if (rolled || this.ticks >= this.limit) {
      this.previous = action
      this.lastContacts = this.actionContacts
      this.step++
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
        track: [],
        goal: this.goal
          ? { x: this.goal.x, z: this.goal.z, tolerance: this.goal.tolerance, yaw: this.goal.yaw }
          : null,
        trackGoalDist: this.closest === null ? [] : [this.closest],
        finalGoalDist: error,
        reference: null,
        shortest: null,
        reason: this.ended ?? "live",
        travel: this.travel,
        collisions: this.collisions,
        elapsed: this.elapsed,
        steps: this.step,
        maxSteps: Math.max(1, this.step),
        energyWh: this.sim.phy.energy,
        meanLatencyMs: 0,
      })
    return out
  }
}

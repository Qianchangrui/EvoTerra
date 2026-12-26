import { CONTROL, defaults } from "../core/config"
import { angle, dist } from "../core/math"
import { Bandit } from "../learning/bandit"
import { Curriculum } from "../curriculum/engine"
import { Pilot } from "../navigation/pilot"
import { fresh } from "../experiments/stats"
import { stopped } from "../robot/interfaces"
import { Simulation, type Snapshot } from "../simulation/simulation"
import {
  PAD_RADIUS,
  type WorldSetup,
  type WorldStatus,
  type Mission,
  type Start,
  type Station,
  type Trip,
  type TrailStep,
} from "./types"
import { validateMission } from "./contract"
import {
  STOP_TICKS,
  TICKS,
  parseAction,
  type Action,
  type Motion,
  type Role,
  type StopReason,
} from "../vln/protocol"
import { distanceTo } from "./scoring"
import { targetsFor } from "./targets"
import { guidance, WorldMap } from "./planner"
import type { Reference, Target } from "./types"

export function cleanOrigin(sim: Simulation): Snapshot {
  const s = sim.snapshot()
  s.config.learning = false
  s.config.adaptive = false
  s.stats = fresh()
  s.command = stopped()
  s.pilot = new Pilot(s.config.planner).save()
  s.bandit = new Bandit(s.config).state
  s.curriculum = new Curriculum(s.config).state
  delete s.start
  s.seen = []
  s.energy = 0
  return s
}

// Preserve physical and sensor state and the stream's recipes, never the
// user's exploration journal. Each contestant gets an independent copy.
export function originFor(sim: Simulation, setup: WorldSetup): Start {
  const seed = setup.seed ?? sim.config.seed
  let base = sim
  if (setup.source === "new") {
    base = new Simulation({
      ...defaults,
      seed,
      biome: setup.room ? "Warehouse" : (setup.biome ?? sim.config.biome),
      room: !!setup.room,
      volatile: !!setup.volatile,
      learning: false,
      adaptive: false,
      events: setup.room ? false : (setup.events ?? true),
    })
    try {
      for (let i = 0; i < 10; i++) base.advance({ command: stopped(), tick: () => {} })
    } catch (e) {
      base.close()
      throw e
    }
  }
  try {
    const snapshot = cleanOrigin(base)
    if (setup.weather) snapshot.events.weather = setup.weather
    if (setup.events !== undefined && !snapshot.config.evaluation && !snapshot.config.room)
      snapshot.config.events = setup.events
    if (snapshot.config.volatile && setup.source === "new") {
      snapshot.events.next = base.t + 2
      snapshot.events.nextWeather = base.t + 5.5
    }
    if (!snapshot.obs) throw Error("Wait for the first sensor frame.")
    snapshot.obs.surface = base.stream.surface(snapshot.body.pose, snapshot.events.weather)
    const far = !!setup.far && !snapshot.config.room
    return {
      snapshot,
      source: setup.source,
      far,
      ...(setup.outOfView ? { outOfView: true } : {}),
      obstacles: structuredClone(base.objects),
      targets: targetsFor(base, new WorldMap(base), far, setup.outOfView),
    }
  } finally {
    if (base !== sim) base.close()
  }
}

export const stations = (origin: Start) => origin.targets.filter((t): t is Station => t.kind === "pad")

export class WorldDrive {
  readonly map: WorldMap
  reference: Reference | null = null
  readonly sim: Simulation
  readonly steps: TrailStep[] = []
  private initialHeading: number
  private firstCrossing: number
  private active?: TrailStep
  private reason?: StopReason
  private lastContact = false
  closest: number | null = null
  passed = false
  travel = 0
  contacts = 0
  constructor(
    readonly origin: Start,
    readonly mission?: Mission,
    readonly role: Role = "candidate",
  ) {
    if (mission) validateMission(origin, mission)
    const s = structuredClone(origin.snapshot)
    this.sim = new Simulation(s.config, s)
    this.map = new WorldMap(this.sim)
    if (mission?.goal) this.reference = this.map.plan(mission.goal, mission.via)
    this.sim.pilot.mode = "VLN"
    this.initialHeading = this.sim.obs!.pose.yaw
    this.firstCrossing = this.sim.stream.crossed
    if (mission?.goal) this.closest = distanceTo(this.sim.phy.pose(), mission.goal)
    if (mission) this.sim.log("Motion", "VLN · " + role + " · pilot suspended")
  }
  get finished() {
    return !!this.reason
  }
  preview(goal: Target | null, via: Station | null) {
    const plan = guidance(this.map, this.sim.phy.pose().yaw, goal, via)
    this.reference = plan.reference
    return plan
  }
  get moving() {
    return !!this.active
  }
  get phase(): WorldStatus["phase"] {
    return !this.mission ? "preview" : this.reason ? "done" : this.active ? "driving" : "thinking"
  }
  get elapsed() {
    return (this.sim.tick - this.origin.snapshot.tick) / 60
  }
  get crossings() {
    return this.sim.stream.crossed - this.firstCrossing
  }
  motion(): Motion {
    const s = this.sim,
      last = this.steps.at(-1),
      v = s.phy.body.linvel(),
      p = s.phy.pose()
    return {
      collision: !!last?.collisions,
      previous: last?.action ?? null,
      speed: Math.sin(p.yaw) * v.x + Math.cos(p.yaw) * v.z,
      heading: angle(s.obs!.pose.yaw - this.initialHeading),
    }
  }
  command(step: number, action: Action) {
    if (this.phase !== "thinking" || step !== this.steps.length) throw Error("Out-of-order policy command.")
    const s = this.sim,
      p = s.phy.pose()
    this.active = {
      step,
      time: s.t,
      pose: p,
      end: p,
      ticks: 0,
      track: [],
      reference: this.reference,
      action: parseAction(action),
      motion: this.motion(),
      actors: structuredClone([...s.stream.movers(), ...s.events.objects]),
      collisions: 0,
      weather: s.events.weather,
      biome: s.obs!.surface.biome,
      chunks: s.stream.created,
      event: s.events.active,
    }
  }
  // Advance one ordinary 100 ms exploration control interval, with the model
  // response held constant. There is no simulation time between requests.
  advance() {
    const entry = this.active,
      s = this.sim
    if (!entry || !this.mission || this.finished) throw Error("No active world action.")
    const goal = this.mission.goal,
      via = this.mission.via
    const { speed, turn, stop } = entry.action
    let rollover = false
    let previous = entry.end
    s.advance({
      command: { speed, turn },
      tick: (phy) => {
        const p = phy.pose()
        this.travel += dist(previous, p)
        previous = p
        entry.track.push([p.x, p.z])
        if (phy.collided && !this.lastContact) {
          this.contacts++
          entry.collisions++
        }
        this.lastContact = phy.collided
        if (Math.abs(p.roll) > 1.5 || Math.abs(p.pitch) > 1.5 || p.y < s.land.height(p.x, p.z) - 1)
          rollover = true
        if (goal) this.closest = Math.min(this.closest ?? Infinity, distanceTo(p, goal))
        if (via && !stop && dist(p, via) <= PAD_RADIUS) this.passed = true
      },
    })
    entry.end = previous
    entry.ticks += CONTROL
    if (rollover || entry.ticks === (stop ? STOP_TICKS : TICKS)) {
      this.steps.push(entry)
      this.active = undefined
      if (rollover) this.reason = "rollover"
      else if (stop) this.reason = "stop"
      else if (this.steps.length === this.mission.steps) this.reason = "budget"
      if (this.reason) s.log("Motion", "VLN · " + this.reason)
      else if (goal) this.reference = this.map.plan(goal, this.passed ? null : via)
    }
  }
  complete(): Trip {
    if (!this.reason) throw Error("World drive is still running.")
    return {
      steps: this.steps,
      events: this.sim.stats.logs.filter((row) => row.tag === "World"),
      reason: this.reason,
      final: this.sim.phy.pose(),
      elapsed: this.elapsed,
      travel: this.travel,
      collisions: this.contacts,
      crossings: this.crossings,
      energy: this.sim.phy.energy,
    }
  }
  status(key: number, markers: boolean): WorldStatus {
    const goal = this.mission?.goal
    return {
      key,
      reference: this.reference,
      phase: this.phase,
      source: this.origin.source,
      role: this.role,
      step: this.steps.length,
      action: this.active?.action ?? this.steps.at(-1)?.action,
      stations: markers ? stations(this.origin) : [],
      travel: this.travel,
      collisions: this.contacts,
      elapsed: this.elapsed,
      crossings: this.crossings,
      passed: this.passed,
      error: goal ? distanceTo(this.sim.phy.pose(), goal) : null,
      closest: this.closest,
    }
  }
  close() {
    this.sim.close()
  }
}

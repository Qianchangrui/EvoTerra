import { CONTROL, DT, defaults, baseRecipe, type Config, type Challenge } from "../core/config"
import { append, clamp, dist, type Point } from "../core/math"
import { Physics, type BodyState } from "../physics/engine"
import { Land } from "../terrain/land"
import { Stream, type StreamState } from "../world/stream"
import { Events, type EventState } from "../world/events"
import { Sensors, type Encoders } from "../sensors/suite"
import { Pilot, type Notice, type PilotState } from "../navigation/pilot"
import { point } from "../mapping/grid"
import { stopped, type Command, type Observation } from "../robot/interfaces"
import { Bandit, type BanditState } from "../learning/bandit"
import { profiles } from "../learning/profiles"
import { Curriculum, type CurriculumState } from "../curriculum/engine"
import { contexts, diagnose, evidence, type Failure } from "../curriculum/failures"
import { fresh, summary, sample, type Stats, type Tag } from "../experiments/stats"
import { recoveryAudit, reviewRecoveries } from "../experiments/recovery"
import { heldOut } from "../experiments/protocol"
import { validateConfig } from "../core/validate"
import { validateSnapshot } from "../storage/validate"
import type { MotionPolicy } from "../robot/policy"

type Start = Point & {
  area: number
  unique: number
  distance: number
  goals: number
  collisions: number
  energy: number
  failures: number
}
export type Experience = { bandit: BanditState; curriculum: CurriculumState }
export type Snapshot = Experience & {
  version: 1
  config: Config
  tick: number
  body: BodyState
  pilot: PilotState
  events: EventState
  stream: StreamState
  sensors: Encoders
  energy: number
  stats: Stats
  command: Command
  obs?: Observation
  start?: Start
  seen: Challenge[]
  profile: string
}
export class Simulation {
  readonly config: Config
  readonly land: Land
  readonly phy: Physics
  readonly stream: Stream
  readonly events: Events
  readonly sensors: Sensors
  readonly pilot: Pilot
  curriculum: Curriculum
  learner: Bandit
  stats: Stats
  tick = 0
  command = stopped()
  obs?: Observation
  seen = new Set<Challenge>()
  start?: Start
  constructor(config: Partial<Config> = {}, s?: Snapshot, experience?: Experience, policy?: MotionPolicy) {
    const cfg = (this.config = { ...defaults, ...(s?.config ?? config) })
    const testScene = heldOut.find((scene) => scene.seed === cfg.seed)
    if (testScene) {
      cfg.evaluation = true
      cfg.events = false
      if (!s) cfg.biome = testScene.biome
    }
    validateConfig(cfg)
    if (s) validateSnapshot(s)
    this.stats = s?.stats ?? fresh()
    this.stats.beliefTrace ??= []
    this.stats.audit ??= recoveryAudit()
    this.tick = s?.tick ?? 0
    this.land = new Land(cfg)
    this.phy = new Physics(this.land, s?.body)
    this.phy.energy = s?.energy ?? 0
    this.learner = new Bandit(cfg, s?.bandit ?? experience?.bandit)
    this.curriculum = new Curriculum(cfg, s?.curriculum ?? experience?.curriculum)
    this.stream = new Stream(
      this.phy,
      (seed, id) => {
        const spec = id === "0,0" ? baseRecipe(cfg.difficulty, seed) : this.curriculum.choose(seed)
        if (spec.source !== "Base" && this.tick > 0)
          this.log("World", spec.source + " · " + spec.challenge + " · " + id)
        return spec
      },
      s?.stream,
    )
    this.stream.sync(this.phy.pose(), s ? new Map(s.events.positions) : undefined)
    this.events = new Events(this.stream, (msg) => this.log("World", msg), s?.events)
    this.pilot = new Pilot(cfg.planner, s?.pilot, policy, cfg.exitSearch, cfg.archiveGain)
    this.sensors = new Sensors(cfg, this.phy, s?.sensors)
    if (s) {
      this.pilot.profile = profiles.find((p) => p.name === s.profile) ?? profiles[0]
      this.command = s.command
      this.start = s.start
      this.obs = s.obs
      this.seen = new Set(s.seen)
    }
    this.log("System", s ? "Checkpoint restored" : "Rover online · " + cfg.biome + " / seed " + cfg.seed)
  }
  get t() {
    return this.tick * DT
  }
  get metrics() {
    return summary(this.stats, this.t, this.pilot.grid.area, this.pilot.grid.unique, this.phy.energy)
  }
  get objects() {
    return [...this.stream.objects, ...this.events.objects]
  }
  log(tag: Tag, text: string) {
    append(this.stats.logs, { t: this.t, tag, text }, 160)
  }
  private baseline(p: Point): Start {
    const { area, unique } = this.pilot.grid,
      { distance, collisions, success, failures } = this.stats
    return {
      x: p.x,
      z: p.z,
      area,
      unique,
      distance,
      goals: success,
      collisions,
      energy: this.phy.energy,
      failures,
    }
  }
  private policy(o: Observation) {
    if (this.start) {
      const s = this.start,
        n = this.baseline(o.pose)
      const row = this.learner.finish(this.t, {
        area: n.area - s.area,
        unique: n.unique - s.unique,
        distance: n.distance - s.distance,
        progress: dist(s, n),
        collisions: n.collisions - s.collisions,
        energy: n.energy - s.energy,
        goals: n.goals - s.goals,
        failures: n.failures - s.failures,
      })
      if (row) this.log("Learning", row.context + " · " + row.policy + " reward " + row.reward.toFixed(2))
    }
    this.start = this.baseline(o.pose)
    this.pilot.tune(this.learner.select(o))
  }
  private closeEncounter(f?: Failure) {
    this.curriculum.settle(this.t, this.seen, f)
    if (f?.challenge && this.curriculum.enabled) {
      const p = this.curriculum.probabilities()[f.challenge]
      this.log("Learning", f.challenge + " · targeted share " + Math.round(p * 100) + "%")
    }
    this.seen.clear()
  }
  private notice(n: Notice, o: Observation) {
    const s = this.stats,
      t = this.t
    switch (n.kind) {
      case "log":
        this.log("Motion", n.message)
        break
      case "plan": {
        const row = s.plans[this.pilot.algorithm]
        row.calls++
        row.expanded += n.expanded
        row.ms += n.elapsed
        if (n.reused) row.repairs++
        if (n.replan) s.replans++
        if (n.ok) row.valid++
        break
      }
      case "goal":
        s.atStart = s.distance
        s.planned = n.length
        this.log("Mapping", "New frontier · " + n.length.toFixed(1) + " m route")
        break
      case "arrived":
        s.success++
        s.pathScore += clamp(s.planned / Math.max(0.1, s.distance - s.atStart))
        append(s.outcomes, true, 30)
        this.closeEncounter()
        this.log("Mapping", "Frontier reached")
        break
      case "failure": {
        if (s.failures) s.intervals += t - s.lastFailure
        s.lastFailure = t
        s.failures++
        if (n.goal) {
          s.abort++
          append(s.outcomes, false, 30)
        }
        const [cause, challenge] = diagnose(o, n),
          sensor = evidence(o)
        const failure: Failure = {
          ...n,
          t,
          id: s.failures,
          timestamp: new Date().toISOString(),
          seed: this.config.seed,
          position: this.phy.pose(),
          estimate: o.pose,
          biome: o.surface.biome,
          slope: o.surface.slope,
          density: sensor.returns / sensor.rays,
          width: sensor.width,
          friction: o.surface.mu,
          visibility: o.range,
          speed: o.speed,
          planner: this.pilot.algorithm,
          trajectory: s.trajectory.slice(-38),
          weather: this.events.weather,
          sensor,
          cause,
          challenge,
          result: "Pending",
        }
        append(s.memory, failure, 240)
        const objects = this.objects.filter((b) => dist(b, failure.position) < 30).map((b) => ({ ...b }))
        append(s.replays, { failure, objects, config: { ...this.config } }, 24)
        s.distribution[n.symptom] = (s.distribution[n.symptom] ?? 0) + 1
        s.scenes[failure.biome] = (s.scenes[failure.biome] ?? 0) + 1
        this.log("Warning", n.symptom + " · " + n.action)
        this.closeEncounter(failure)
        break
      }
      case "recovered": {
        s.recoveries++
        if (n.ok) s.escaped++
        const f = s.memory.at(-1)
        if (f) {
          f.result = n.ok ? "Completed" : "Unresolved"
          const { x, z } = this.phy.pose()
          s.audit.queue.push({ id: f.id, at: t, x, z, area: this.pilot.grid.area })
          const r = s.replays.at(-1)
          if (r) r.failure.result = f.result
        }
        this.log("Recovery", n.ok ? "Recovery maneuver completed" : "Maneuver inconclusive · rescanning")
        break
      }
      case "right":
        s.rollovers++
        this.phy.right(this.phy.pose(), o.pose.yaw)
        this.log("Warning", "Rollover · physical reset scored")
        break
    }
  }
  // A control interval is six immutable 1/60 s steps at every playback rate.
  advance(external?: { command: Command; tick: (phy: Physics) => void }) {
    const phy = this.phy,
      p = phy.pose()
    if (external) this.command = external.command
    const surface = this.stream.surface(p, this.events.weather)
    for (let j = 0; j < CONTROL; j++) {
      this.events.step(this.t, p)
      phy.step(this.command, surface)
      this.tick++
      external?.tick(phy)
    }
    const pos = phy.pose(),
      t = this.t,
      s = this.stats
    if (!Number.isFinite(pos.y) || !Number.isFinite(pos.x) || !Number.isFinite(pos.z))
      throw Error("Non-finite physics state at " + t)
    if (this.stream.sync(pos)) this.events.refresh()
    this.events.schedule(t, pos)
    const o = (this.obs = this.sensors.observe(
      phy,
      t,
      this.stream.surface(pos, this.events.weather),
      this.events.weather,
      !external,
    ))
    if (o.impact) s.collisions++
    s.distance += dist(p, pos)
    if (!s.trajectory.length || this.tick % 18 === 0) {
      append(s.trajectory, { x: pos.x, y: pos.y, z: pos.z, t, yaw: pos.yaw }, 720)
      append(s.beliefTrace, { x: o.pose.x, y: o.pose.y, z: o.pose.z, t, yaw: o.pose.yaw }, 720)
    }
    if (external) {
      // Preserve motion telemetry. Requested scans happen only at policy
      // boundaries. Exploration and recovery cannot override a policy step.
      this.pilot.grid.update(o)
      this.pilot.mode = "VLN"
      return
    }
    const moving = this.events.moving.some((b) => dist(b, pos) < 6)
    for (const c of contexts(
      o,
      moving,
      this.events.objects.some((b) => dist(b, pos) < 6),
    ))
      this.seen.add(c)
    if (!this.start || this.tick % 720 === 0) this.policy(o)
    this.command = this.pilot.cycle(o, (n) => this.notice(n, o))
    reviewRecoveries(s, t, pos, this.pilot.grid.area)
    if (this.tick % (120 * s.decimation) === 0) {
      const m = this.metrics
      sample(s, {
        t,
        area: m.area,
        distance: m.distance,
        unique: m.unique,
        energy: m.energy,
        success: m.success,
        collisions: m.collisionRate ?? 0,
        difficulty: this.stream.current.recipe.difficulty,
        reward: this.learner.state.updates.at(-1)?.reward ?? null,
      })
    }
  }
  run(seconds: number) {
    for (let i = 0; i < Math.round(seconds * 10); i++) this.advance()
  }
  // The diagnostic operator may obstruct a route. No reference to this method enters Pilot.
  obstruct() {
    const route = this.pilot.path
    for (let i = Math.floor(route.length * 0.68); i < route.length; i++) {
      const pt = point(route[i])
      if (dist(pt, this.phy.pose()) > 5 && this.events.trigger("Road closure", this.phy.pose(), this.t, pt))
        return true
    }
    this.log("System", "No safe route segment · wait for a new frontier")
    return false
  }
  resetLearning() {
    this.learner = new Bandit(this.config)
    this.curriculum = new Curriculum(this.config)
    this.start = undefined
    this.seen.clear()
    this.pilot.tune(profiles[0])
    this.log("System", "Learning tables and curriculum reset")
  }
  // A new drive starts a new incident counter and clock. Preserve references
  // within the source drive, then carry the learning tables across the reset.
  carryExperience(): Experience {
    const curriculum = structuredClone(this.curriculum.state)
    const drive = (curriculum.carriedDrives ?? 0) + 1
    for (const row of curriculum.history) row.origin ??= { seed: this.config.seed, drive }
    for (const exposure of Object.values(curriculum.stats)) exposure.ids = []
    curriculum.carriedDrives = drive
    return { bandit: structuredClone(this.learner.state), curriculum }
  }
  snapshot(): Snapshot {
    return structuredClone({
      version: 1,
      config: this.config,
      tick: this.tick,
      body: this.phy.snapshot(),
      pilot: this.pilot.save(),
      events: this.events.save(),
      stream: this.stream.save(),
      sensors: this.sensors.state,
      energy: this.phy.energy,
      stats: this.stats,
      command: this.command,
      obs: this.obs,
      start: this.start,
      seen: [...this.seen],
      profile: this.pilot.profile.name,
      bandit: this.learner.state,
      curriculum: this.curriculum.state,
    })
  }
  counters() {
    const phy = this.phy
    return {
      chunks: this.stream.chunks.size,
      created: this.stream.created,
      crossings: this.stream.crossed,
      shapes: phy.world.colliders.len(),
      bodies: phy.world.bodies.len(),
      logs: this.stats.logs.length,
      localCells: this.pilot.grid.cells.size,
      archive: this.pilot.grid.archive.size,
      recipes: this.stream.specs.size,
      events: this.events.objects.length,
      memory: this.stats.memory.length,
      replays: this.stats.replays.length,
      trials: this.learner.state.trials,
      observed: this.pilot.grid.area,
    }
  }
  close() {
    this.phy.close()
  }
}

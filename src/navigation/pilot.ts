import { angle, append, dist, offset, toward, type Point } from "../core/math"
import type { PlannerName } from "../core/config"
import { Grid, cell, point, type GridState } from "../mapping/grid"
import { stopped, type Observation, type Command } from "../robot/interfaces"
import { rank } from "../exploration/frontiers"
import { profiles, type Profile } from "../learning/profiles"
import { aStar, Costs, DStarLite } from "./planners"
import { gaps, pursue } from "./local"
import { driveExit, selectExit, reverseExit, sideReach, sideOpening } from "./escape"
import { inferBounded, type MotionPolicy } from "../robot/policy"

export type Symptom =
  | "Collision"
  | "Stuck"
  | "Dead end"
  | "Path planning failure"
  | "Excessive replanning"
  | "Navigation loop"
  | "Slip"
  | "Rollover"
  | "Unreachable"
  | "Spin"
export type Notice =
  | { kind: "log"; message: string }
  | { kind: "plan"; elapsed: number; expanded: number; replan: boolean; reused: boolean; ok: boolean }
  | { kind: "goal"; length: number }
  | { kind: "arrived" }
  | { kind: "failure"; symptom: Symptom; action: string; goal: Point | null; stale: boolean; moving: boolean }
  | { kind: "recovered"; ok: boolean }
  | { kind: "right" }
export type Reporter = (n: Notice) => void
type RecordPoint = Point & { yaw: number; t: number; drive: number; area: number }
type Escape = {
  start: RecordPoint
  turn: number
  back: boolean
  reason: Symptom
  slide?: number
  exit?: Point
  reverse?: boolean
  transverse?: number
}
export type PilotState = {
  grid: GridState
  path: number[]
  goal: number | null
  avoid: [number, number][]
  escape?: Escape
  history: RecordPoint[]
  since: number
  lastPlan: number
  lastFront: number
  replans: number[]
  strikes: number
  anchor?: Point & { since: number }
  mode?: string
  upsideDown?: number
  lastMoving?: number
  previous?: Command
}
export interface Controller {
  cycle(observation: Observation, report: Reporter): Command
}
export class Pilot implements Controller {
  grid: Grid
  graph = new Costs()
  dstar = new DStarLite(this.graph)
  path: number[] = []
  goal: number | null = null
  avoid = new Map<number, number>()
  mode = "Scanning"
  profile = profiles[0]
  history: RecordPoint[] = []
  escape?: Escape
  since = 0
  lastPlan = -100
  lastFront = 100
  replans: number[] = []
  strikes = 0
  private anchor?: Point & { since: number }
  private lastMoving = -100
  private previous: Command = stopped()
  private upsideDown?: number
  private switched = false
  constructor(
    public algorithm: PlannerName,
    state?: PilotState,
    readonly policy?: MotionPolicy,
    readonly exitSearch = true,
    public archiveGain = false,
  ) {
    this.grid = new Grid(state?.grid)
    if (state) {
      this.path = state.path
      this.goal = state.goal
      this.avoid = new Map(state.avoid)
      this.escape = state.escape
      this.history = state.history
      this.since = state.since
      this.lastPlan = state.lastPlan
      this.lastFront = state.lastFront
      this.replans = state.replans
      this.strikes = state.strikes
      this.anchor = state.anchor
      this.mode = state.mode ?? "Scanning"
      this.upsideDown = state.upsideDown
      this.lastMoving = state.lastMoving ?? -100
      this.previous = state.previous ?? stopped()
      this.grid.changes = new Set(this.grid.cells.keys())
    }
  }
  save(): PilotState {
    const { path, goal, escape, history, since, lastPlan, lastFront, replans, strikes } = this
    return {
      grid: this.grid.save(),
      path,
      goal,
      escape,
      history,
      since,
      lastPlan,
      lastFront,
      replans,
      strikes,
      anchor: this.anchor,
      avoid: [...this.avoid],
      mode: this.mode,
      upsideDown: this.upsideDown,
      lastMoving: this.lastMoving,
      previous: this.previous,
    }
  }
  tune(profile: Profile) {
    if (profile.name === this.profile.name) return
    this.profile = profile
    for (const k of this.grid.cells.keys()) this.grid.changes.add(k)
    for (const k of this.graph.weights.keys()) this.grid.changes.add(k)
  }
  switchPlanner(name: PlannerName) {
    if (name === this.algorithm) return
    this.algorithm = name
    this.dstar = new DStarLite(this.graph)
    this.switched = true
    this.path = []
  }
  cycle(o: Observation, report: Reporter) {
    const cmd = this.decide(o, report)
    this.previous = cmd
    return cmd
  }
  private decide(o: Observation, report: Reporter): Command {
    const { pose, t } = o,
      g = gaps(o)
    if (!this.anchor || dist(this.anchor, pose) > 1.8) this.anchor = { x: pose.x, z: pose.z, since: t }
    const pinnedLong = t - this.anchor.since > 45
    const here = cell(pose),
      record = { x: pose.x, z: pose.z, yaw: pose.yaw, t, drive: Math.abs(o.travel), area: this.grid.area }
    const closing = this.lastFront - g.front > Math.max(0.7, o.speed * 0.18) && g.front < 5
    if (closing) this.lastMoving = t
    this.lastFront = g.front
    let stale = false
    for (const k of this.path) {
      const tile = this.grid.cells.get(k)
      if (tile && t - tile.seen > 2) stale = true
    }
    this.grid.update(o)
    append(this.history, record, 150)
    for (const [k, end] of this.avoid) if (t > end) this.avoid.delete(k)
    const log = (message: string) => report({ kind: "log", message })
    const fail = (symptom: Symptom) => {
      const tip = cell(offset(pose, pose.yaw, 1.9))
      this.grid.penalize(tip, t)
      if (this.goal !== null) {
        this.avoid.set(this.goal, t + 28)
        this.grid.penalize(this.goal, t)
      }
      const back = g.rear > 1.8 && symptom !== "Spin"
      // A near-parallel wall can jam a pivot. Move along the clear longitudinal
      // axis first, using a corridor just inside the shell to reject flank returns.
      const pinned = Math.min(g.left, g.right) < 1.28 || this.strikes >= 2
      const slide = pinned && Math.max(g.straight, g.reverse) > 1.88 ? (g.straight > g.reverse ? 1 : -1) : 0
      const exit =
        !this.exitSearch || symptom === "Rollover" ? undefined : selectExit(o, this.grid, this.strikes + 1)
      const reverse = !!exit && pinnedLong && Math.cos(toward(pose, exit) - pose.yaw) < 0
      const transverse =
        this.exitSearch && pinnedLong && !exit && symptom !== "Rollover" && this.strikes >= 8
          ? sideOpening(o)
          : 0
      const action =
        symptom === "Rollover"
          ? "Right chassis and rescan"
          : transverse
            ? "Crab steer toward sensed side opening"
            : reverse
              ? "Align rear with sensed exit and reverse"
              : exit
                ? "Traverse sensed exit and rescan"
                : slide
                  ? "Clear flank, pivot and rescan"
                  : (back ? "Reverse, " : "") + "pivot and change frontier"
      report({
        kind: "failure",
        symptom,
        action,
        goal: this.goal === null ? null : point(this.goal),
        stale,
        moving: t - this.lastMoving < 1.5,
      })
      if (symptom === "Rollover") report({ kind: "right" })
      if (["Stuck", "Collision", "Dead end", "Slip"].includes(symptom)) this.grid.block(tip, t, 14)
      this.path = []
      this.goal = null
      this.replans = []
      this.strikes++
      this.escape = {
        reason: symptom,
        start: record,
        turn: (g.left > g.right ? 1 : -1) * (this.strikes % 4 === 0 ? -1 : 1),
        back,
        slide,
        exit,
        reverse,
        transverse,
      }
      this.mode = "Recovering"
      this.history = []
      return stopped()
    }
    if (this.escape) {
      const e = this.escape,
        elapsed = t - e.start.t
      if (e.transverse && elapsed < 7.5 && dist(pose, e.start) < 3.8) {
        const reach = sideReach(o, e.transverse)
        if (reach > 1.24)
          return { crab: true, turn: 0, speed: e.transverse * Math.min(1.15, (reach - 1.2) * 1.5) }
      }
      if (
        e.exit &&
        e.reverse &&
        elapsed < 10 &&
        dist(pose, e.exit) > 0.95 &&
        (!o.impact || (elapsed < 3 && dist(pose, e.start) < 1))
      )
        return reverseExit(o, e.exit)
      if (e.exit && !e.reverse && elapsed < 8 && !o.impact && dist(pose, e.exit) > 0.95)
        return driveExit(o, e.exit)
      if (
        !e.exit &&
        e.slide &&
        elapsed < 2.6 &&
        dist(pose, e.start) < 2.65 &&
        (e.slide === 1 ? g.straight : g.reverse) > 1.56
      )
        return { speed: e.slide * 1.42, turn: 0 }
      if (!e.exit && !e.slide && elapsed < 1.25 && e.back && g.rear > 1.58) return { speed: -1.36, turn: 0 }
      const sweep = e.reason === "Dead end" ? 2.53 : 1.18 + Math.min(this.strikes, 4) * 0.3
      if (!e.exit && !e.transverse && Math.abs(angle(pose.yaw - e.start.yaw)) < sweep && elapsed < 4.6)
        return { speed: 0, turn: e.turn * 1.51 }
      const ok =
        (e.transverse
          ? dist(pose, e.start) > 1.8
          : e.exit
            ? dist(pose, e.exit) <= 0.95
            : dist(pose, e.start) > 0.65 || Math.abs(angle(pose.yaw - e.start.yaw)) > 1.04) && !o.impact
      report({ kind: "recovered", ok })
      this.escape = undefined
      this.history = []
      this.lastPlan = -100
      this.mode = "Scanning"
      return stopped()
    }
    if (Math.abs(pose.roll) > 1.86 || Math.abs(pose.pitch) > 1.45) {
      // Wait for settling. An airborne or briefly tilted chassis may land by itself.
      this.mode = "Checking tilt"
      if (o.speed > 0.14 || Math.hypot(o.omega.x, o.omega.y, o.omega.z) > 0.2) this.upsideDown = t
      this.upsideDown ??= t
      if (t - this.upsideDown < 2.5) return stopped()
      this.upsideDown = undefined
      return fail("Rollover")
    }
    this.upsideDown = undefined
    if (o.impact) return fail("Collision")
    if (g.front < 2.8 && g.left < 2.6 && g.right < 2.6 && g.fan >= 40 && g.rear > 2.2) return fail("Dead end")
    const recent = this.history.slice(-42)
    if (recent.length >= 42 && dist(pose, recent[0]) < 0.62) {
      const drive = recent.reduce((s, p) => s + p.drive, 0)
      if (drive > 2) return fail(o.slip > 0.68 ? "Slip" : "Stuck")
      const spin = recent.slice(1).reduce((s, p, i) => s + Math.abs(angle(p.yaw - recent[i].yaw)), 0)
      if (spin > 4.5) return fail("Spin")
      if (g.front < 1.9 || (this.history.length > 66 && dist(pose, this.history.at(-66)!) < 0.8))
        return fail("Stuck")
    }
    if (
      this.history.length >= 140 &&
      dist(pose, this.history[0]) < 3 &&
      this.grid.area - this.history[0].area < 28
    )
      return fail("Navigation loop")
    if (this.goal !== null && t - this.since > 27) return fail("Unreachable")
    if (this.goal !== null && dist(pose, point(this.goal)) < 1.42) {
      report({ kind: "arrived" })
      this.goal = null
      this.path = []
      this.strikes = 0
      this.replans = []
    }
    if (this.path.length) {
      let near = 0
      for (let j = 1; j < Math.min(6, this.path.length); j++)
        if (dist(pose, point(this.path[j])) < dist(pose, point(this.path[near]))) near = j
      this.path.splice(0, near)
    }
    const blocked = this.path.some((k, i) => i > 0 && this.grid.clearance(k) < this.profile.inflation)
    const off = this.path.length && dist(pose, point(this.path[0])) > 2.5
    const hazard = g.front < this.profile.replan + o.speed * 0.38 && this.previous.speed > 0.08
    const need =
      this.goal === null || this.path.length === 0 || ((blocked || off || hazard) && t - this.lastPlan > 0.55)
    if (need) {
      const start = performance.now()
      const repairing = this.goal !== null
      this.lastPlan = t
      if (repairing) {
        log(this.switched ? "Planner changed · replanning" : "Route obstructed · replanning")
        this.replans = this.replans.filter((a) => t - a < 8)
        this.replans.push(t)
        if (this.replans.length > 7) return fail("Excessive replanning")
      }
      const changed = this.graph.update(this.grid, here, this.profile)
      this.switched = false
      const candidates = repairing
        ? [this.goal!]
        : rank(this.grid, this.graph, o, this.profile, new Set(this.avoid.keys()), this.archiveGain)
      let attemptStart = start
      for (const k of candidates) {
        const result =
          this.algorithm === "D* Lite" ? this.dstar.plan(here, k, changed) : aStar(this.graph, here, k)
        const finish = performance.now()
        report({
          kind: "plan",
          elapsed: finish - attemptStart,
          expanded: result.expanded,
          replan: repairing,
          reused: result.reused,
          ok: result.path.length > 1,
        })
        attemptStart = finish
        if (result.path.length > 1) {
          this.goal = k
          this.path = result.path
          if (!repairing) {
            this.since = t
            const length = result.path
              .slice(1)
              .reduce((sum, c, i) => sum + dist(point(c), point(result.path[i])), 0)
            report({ kind: "goal", length })
          } else log("Alternative route found")
          break
        }
        this.avoid.set(k, t + 12)
        if (repairing) {
          this.grid.penalize(k, t)
          this.path = []
          return fail("Path planning failure")
        }
      }
      if (!this.path.length) return fail(candidates.length ? "Path planning failure" : "Dead end")
    }
    const suggested = pursue(o, this.path, this.profile, closing)
    const cmd = this.policy
      ? inferBounded(this.policy, {
          observation: o,
          waypoints: this.path.map(point),
          parameters: this.profile,
          suggested,
        })
      : suggested
    this.mode = cmd.speed < 0.18 ? "Turning" : closing ? "Braking" : "Exploring"
    return cmd
  }
}

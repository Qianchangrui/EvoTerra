import { dist } from "../core/math.ts"
import { goalInstruction } from "./targets.ts"
import { validateSnapshot } from "../storage/validate.ts"
import { TICKS, STOP_TICKS } from "../vln/protocol.ts"
import {
  MAX_FIELD_STEPS,
  sceneAt,
  sceneIndex,
  followsPrevious,
  type Mission,
  type Start,
  type OpenWorld,
  type Prediction,
  type Trip,
} from "./types.ts"

export function validateMission(start: Start, mission: Mission) {
  if (mission.prompt !== undefined && !["goal", "route", "custom"].includes(mission.prompt))
    throw Error("Invalid prompt style.")
  if (
    typeof mission.instruction !== "string" ||
    !mission.instruction.trim() ||
    mission.instruction.length > 800
  )
    throw Error("Use an instruction with 1 to 800 characters.")
  if (!Number.isInteger(mission.steps) || mission.steps < 1 || mission.steps > MAX_FIELD_STEPS)
    throw Error("Invalid action budget.")
  for (const goal of [mission.goal, mission.via]) {
    if (goal !== null && !start.targets.some((t) => JSON.stringify(t) === JSON.stringify(goal)))
      throw Error("Target is not in this world.")
  }
  if (
    mission.via &&
    (mission.via.kind !== "pad" || mission.goal?.kind !== "pad" || mission.goal.id === mission.via.id)
  )
    throw Error("Choose a different station as a waypoint.")
  if (
    mission.prompt === "goal" &&
    ![true, false].some((zh) =>
      [false, true].some(
        (parking) => goalInstruction(mission.goal, mission.via, zh, parking) === mission.instruction,
      ),
    )
  )
    throw Error("The goal-only prompt must match the selected target and waypoint.")
}

export function validateOpen(req: Pick<OpenWorld, "start" | "sequence" | "quality" | "mission">) {
  const { start, sequence, mission } = req
  validateSnapshot(start.snapshot)
  if (
    !["current", "endpoint", "new"].includes(start.source) ||
    typeof start.far !== "boolean" ||
    (start.outOfView !== undefined && typeof start.outOfView !== "boolean") ||
    !Array.isArray(start.targets) ||
    start.targets.length > 64 ||
    !Array.isArray(start.obstacles) ||
    start.obstacles.length > 5000 ||
    !["Research", "High", "Medium", "Low"].includes(req.quality)
  )
    throw Error("Invalid world selection.")
  if (
    !sequence ||
    typeof sequence.id !== "string" ||
    !/^[a-f0-9-]{36}$/.test(sequence.id) ||
    !["single", "continuous", "independent"].includes(sequence.mode) ||
    !Number.isSafeInteger(sequence.index) ||
    sequence.index < 1 ||
    !Number.isSafeInteger(sequence.total) ||
    sequence.total < 0 ||
    sequence.total > 10000 ||
    (sequence.total !== 0 && sequence.total < sequence.index)
  )
    throw Error("Invalid sequence.")
  if (sequence.perScene !== undefined) {
    const scene = start.snapshot.config.room ? "room" : start.snapshot.config.volatile ? "changing" : "world"
    if (
      !Number.isInteger(sequence.perScene) ||
      sequence.perScene < 1 ||
      sequence.total !== sequence.perScene * 3 ||
      sceneAt(sequence) !== scene ||
      sequence.mode !== (scene === "changing" ? "continuous" : "independent")
    )
      throw Error("Inconsistent scene order.")
  }
  if (
    sequence.restarted !== undefined &&
    (!["rollover", "no route"].includes(sequence.restarted) ||
      sequence.mode !== "continuous" ||
      sceneIndex(sequence) < 2 ||
      start.source !== "new")
  )
    throw Error("Invalid continuous restart.")
  if (followsPrevious(sequence) && start.source !== "endpoint")
    throw Error("Continuous trials must resume at the previous endpoint or record a restart.")
  if (start.snapshot.config.adaptive || start.snapshot.config.learning)
    throw Error("An evaluation requires a frozen exploration policy.")
  for (const t of start.targets) {
    if (
      !Number.isFinite(t.x) ||
      !Number.isFinite(t.z) ||
      dist(t, start.snapshot.body.pose) > 80 ||
      typeof t.id !== "string" ||
      !["landmark", "pad"].includes(t.kind)
    )
      throw Error("Invalid target.")
  }
  validateMission(start, mission)
}
export function validateTrip(start: Start, m: Mission, trip: Trip, predictions: Prediction[]) {
  const n = trip.steps.length
  if (!n || n > m.steps || n !== predictions.length || !["stop", "budget", "rollover"].includes(trip.reason))
    throw Error("Invalid number of decisions.")
  let travel = 0,
    ticks = 0,
    contacts = 0,
    prev = start.snapshot.body.pose
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-5
  for (const [i, row] of trip.steps.entries()) {
    const last = i === n - 1,
      stop = row.action.stop
    if (
      i !== row.step ||
      JSON.stringify(predictions[i].action) !== JSON.stringify(row.action) ||
      !near(dist(prev, row.pose), 0) ||
      !near(row.time, (start.snapshot.tick + ticks) / 60) ||
      (stop && !last) ||
      row.ticks !== row.track.length ||
      row.ticks < 6 ||
      row.ticks % 6 ||
      row.ticks > (stop ? STOP_TICKS : TICKS) ||
      (!(last && trip.reason === "rollover") && row.ticks !== (stop ? STOP_TICKS : TICKS))
    )
      throw Error("Action, pose or timing mismatch at " + i)
    if (!Number.isInteger(row.collisions) || row.collisions < 0 || row.collisions > row.ticks)
      throw Error("Invalid contact count.")
    ticks += row.ticks
    contacts += row.collisions
    let point = { x: row.pose.x, z: row.pose.z }
    for (const [x, z] of row.track) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) throw Error("Invalid trajectory.")
      travel += dist(point, { x, z })
      point = { x, z }
    }
    if (!near(dist(point, row.end), 0)) throw Error("Decision endpoint mismatch.")
    prev = row.end
    const r = row.reference
    if (
      !!m.goal !== !!r ||
      (r &&
        (!Array.isArray(r.points) ||
          r.points.length > 4096 ||
          (r.distance !== null &&
            (!r.points.length ||
              !near(dist(row.pose, r.points[0]), 0) ||
              !near(
                r.distance,
                r.points.slice(1).reduce((sum, p, i) => sum + dist(p, r.points[i]), 0),
              )))))
    )
      throw Error("Invalid reference path.")
  }
  if (
    !near(trip.travel, travel) ||
    !near(trip.elapsed, ticks / 60) ||
    !near(dist(prev, trip.final), 0) ||
    trip.collisions !== contacts ||
    (trip.reason === "budget" && (n !== m.steps || predictions[n - 1].action.stop)) ||
    (trip.reason === "stop" && !predictions[n - 1].action.stop) ||
    !Number.isFinite(trip.energy) ||
    trip.energy < 0
  )
    throw Error("Inconsistent drive totals or stop reason.")
}

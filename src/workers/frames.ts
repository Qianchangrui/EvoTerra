import type { Config, PlannerName, Weather } from "../core/config"
import type { Simulation, Snapshot } from "../simulation/simulation"
import type { Chunk } from "../world/generate"
import { point, solid } from "../mapping/grid"
import { frontierWindow } from "../exploration/frontiers"
import type { EventName } from "../world/events"
import type { Slot } from "../storage/checkpoints"
import type { report } from "../experiments/export"
import type { FieldRequest, FieldEvent, WorldStatus } from "../field/types"
import type { LiveEvent, LiveRequest, LiveVlnStatus } from "../field/live"

export type Request =
  | FieldRequest
  | LiveRequest
  | { type: "start"; config?: Config; fresh: boolean; incident?: Snapshot; paused?: boolean }
  | { type: "pause"; paused: boolean }
  | { type: "speed"; value: number }
  | { type: "planner"; planner: PlannerName }
  | { type: "archiveGain" | "showHistory"; enabled: boolean }
  | { type: "save" | "load"; slot: Slot }
  | { type: "reset"; config: Config; keep: boolean }
  | { type: "import"; state: Snapshot }
  | { type: "event"; name: EventName }
  | { type: "weather"; name: Weather }
  | { type: "fault"; enabled: boolean }
  | { type: "inspect"; file: "json" | "csv" | "config" | "snapshot" | "dashboard" | "failures" }
  | { type: "block" | "forget" | "step" }
export function mapFrame(s: Simulation, includeHistory = false) {
  const grid = s.pilot.grid,
    { x, z } = s.obs?.pose ?? s.phy.pose(),
    front = new Set(grid.frontiers({ x, z }, 31))
  const values: number[] = []
  for (const [k, v] of grid.cells) {
    const p = point(k)
    if (Math.abs(p.x - x) > 36 || Math.abs(p.z - z) > 36) continue
    values.push(
      p.x,
      p.z,
      v.state === "Blocked"
        ? 4
        : v.state === "High risk"
          ? 3
          : solid(v.state)
            ? 2
            : front.has(k)
              ? 5
              : v.visits
                ? 6
                : 1,
    )
  }
  const failures = s.stats.memory.slice(-120)
  // The browser asks for this bounded crop only while the history layer
  // is visible. The two bit planes contain observations and wheel visits.
  const originX = (Math.round(x) >> 5) - 6
  const originZ = (Math.round(z) >> 5) - 6
  const tiles: { x: number; z: number; bits: Int32Array }[] = []
  if (includeHistory) {
    for (let i = 0; i < 13; i++)
      for (let j = 0; j < 13; j++) {
        const bits = grid.archive.get(originX + i + "," + (originZ + j))
        if (bits) tiles.push({ x: i * 32, z: j * 32, bits: Int32Array.from(bits) })
      }
  }
  const k = s.pilot.goal
  return {
    history: includeHistory
      ? {
          x: originX * 32,
          z: originZ * 32,
          tiles,
          disk:
            k === null
              ? null
              : {
                  ...point(k),
                  local: frontierWindow(grid, k).gain,
                  unseen: frontierWindow(grid, k, true).gain,
                },
        }
      : null,
    values: new Int32Array(values),
    trace: s.stats.trajectory.slice(-480),
    belief: s.stats.beliefTrace.slice(-480),
    failures: failures.map((f) => f.position),
    estimates: failures.map((f) => f.estimate ?? f.position),
  }
}
export function frame(
  s: Simulation,
  paused: boolean,
  speed: number,
  field?: WorldStatus,
  liveVln?: LiveVlnStatus,
) {
  const { pilot, stats, stream, events } = s
  const dominant = Object.entries(stats.distribution).sort((a, b) => b[1] - a[1])[0]
  return {
    t: s.t,
    field,
    liveVln,
    config: s.config,
    paused,
    speed,
    pose: s.phy.pose(),
    wheels: s.phy.wheels,
    obs: s.obs!,
    metrics: s.metrics,
    mode: pilot.mode,
    profile: pilot.profile,
    goal: liveVln ? liveVln.goal : pilot.goal === null ? null : point(pilot.goal),
    path: field?.reference?.points ?? liveVln?.route ?? pilot.path.map(point),
    worldTrace: field || liveVln ? stats.trajectory.slice(-480) : undefined,
    difficulty: stream.current.recipe.difficulty,
    mutation: events.active,
    recipe: stream.current.recipe,
    weather: events.weather,
    dominant: dominant?.[0] ?? "None",
    log: stats.logs.slice(-40),
    trials: s.learner.state.trials,
    probs: s.curriculum.probabilities(),
    counters: s.counters(),
    reward: s.learner.state.updates.at(-1)?.reward,
    movers: events.moving,
    temporary: events.objects,
    impact: s.phy.collided,
    version: stream.version,
    center: stream.center,
    trend: stats.series.slice(-40),
    exposures: s.curriculum.state.stats,
  }
}
export type Frame = ReturnType<typeof frame>
export type MapFrame = ReturnType<typeof mapFrame>
export type Analysis = ReturnType<typeof report> & { replays: Simulation["stats"]["replays"] }
export type Response =
  | FieldEvent
  | LiveEvent
  | { type: "frame"; data: Frame; map?: MapFrame; chunks?: Chunk[] }
  | { type: "message"; text: string; error?: boolean }
  | { type: "dashboard"; data: Analysis }
  | { type: "file"; content: string; filename: string }

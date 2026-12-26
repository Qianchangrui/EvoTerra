import { dist, type Point } from "../core/math"
import type { Simulation } from "../simulation/simulation"
import { directionsFor, GRID, WorldMap } from "./planner"
import { tolerance } from "./scoring"
import { targetName, targetsFor } from "./targets"
import { PAD_RADIUS, type Station, type Reference, type Target } from "./types"

export type LiveGoal = Point & { yaw?: number; label: string; tolerance: number }
export type GoalChoice = "none" | "ahead" | "nearest" | "blue" | "orange" | "green" | Point
export type LivePlan = {
  choice: GoalChoice
  at: number
  goal: LiveGoal | null
  target?: Target
  stations: Station[]
  reference: Reference | null
  issue?: "blocked" | "close" | "range" | "missing" | "unreachable" | "start"
  en: string
  zh: string
}
export function planLive(sim: Simulation, choice: GoalChoice, existing: Station[] = []): LivePlan {
  const p = sim.phy.pose()
  const draft: LivePlan = {
    choice,
    at: sim.tick,
    goal: null,
    stations: existing,
    reference: null,
    en: "",
    zh: "",
  }
  if (choice === "none") return draft
  const map = new WorldMap(sim)
  let target: Target | undefined
  const point = typeof choice === "object"
  if (point || choice === "ahead") {
    const q = point ? choice : { x: p.x + Math.sin(p.yaw) * 15, z: p.z + Math.cos(p.yaw) * 15 }
    if (!Number.isFinite(q.x) || !Number.isFinite(q.z) || dist(q, p) > GRID.maxSpan)
      return { ...draft, issue: "range" }
    if (dist(q, p) <= PAD_RADIUS) return { ...draft, issue: "close" }
    if (point && !map.clear(q)) return { ...draft, issue: "blocked" }
    // Use the same arrival disk as a station. This synthetic target is never
    // added to the camera scene or sent in the controller's observation.
    target = { kind: "pad", id: "point", x: q.x, z: q.z, color: "purple", yaw: 0 }
    draft.goal = { x: q.x, z: q.z, label: point ? "Picked point" : "15 m ahead", tolerance: PAD_RADIUS }
  } else {
    const candidates: Target[] = existing.length ? [...existing] : targetsFor(sim, map)
    draft.stations = candidates.filter((t): t is Station => t.kind === "pad")
    target =
      choice === "nearest"
        ? ([...draft.stations].sort((a, b) => dist(p, a) - dist(p, b)).at(0) ?? candidates.at(0))
        : draft.stations.find((s) => s.color === choice)
    if (!target) return { ...draft, issue: "missing" }
    draft.goal = {
      x: target.x,
      z: target.z,
      label: targetName(target, false),
      tolerance: tolerance(target),
      ...(target.kind === "pad" ? { yaw: target.yaw } : {}),
    }
  }
  draft.target = target
  if (target.kind === "pad" && dist(p, target) <= PAD_RADIUS) return { ...draft, issue: "close" }
  const route = (draft.reference = map.plan(target, null))
  if (route.distance === null && point)
    return { ...draft, issue: route.blocked === "start" ? "start" : "unreachable" }
  if (target.kind === "pad" && target.id !== "point") {
    const color = { blue: "蓝", orange: "橙", green: "绿", purple: "紫", yellow: "黄" }[target.color]
    draft.zh = "帮我找到" + color + "色板子，在它前面的圈里停下。"
    draft.en = "Find the " + target.color + " sign and stop in the circle in front of it."
  } else if (target.kind === "landmark") {
    draft.zh = "找到" + targetName(target, true) + "，在旁边停下。"
    draft.en = "Find the " + targetName(target, false) + " and stop next to it."
  } else if (route.distance !== null) {
    // The scoring reference ends upon entry into the acceptance disk.
    // Aim the spoken directions at the clicked center if the short final
    // segment is clear, leaving stopping room without moving the goal.
    const last = route.points.at(-1)!
    const center = { x: target.x, z: target.z }
    const clear = [0.25, 0.5, 0.75, 1].every((u) =>
      map.clear({ x: last.x + u * (center.x - last.x), z: last.z + u * (center.z - last.z) }),
    )
    const spoken =
      clear && dist(last, center) > 0.01 ? { ...route, points: [...route.points, center] } : route
    draft.zh = directionsFor(spoken, p.yaw, true).replace(/。$/, "，然后停下。")
    draft.en = directionsFor(spoken, p.yaw, false).trim().replace(/\.$/, ", then stop.")
  }
  return draft
}

import { angle, clamp, dist, toward } from "../core/math"
import { cell, adjacent, point, STRIDE, type Grid } from "../mapping/grid"
import type { Profile } from "../learning/profiles"
import type { Observation } from "../robot/interfaces"
import type { Costs } from "../navigation/planners"

// This disk is the same in both modes. A local hole can be an area we
// observed earlier and evicted. Discount only its information gain. It may
// still be the safest way back to an unexplored part of the map.
export function frontierWindow(grid: Grid, k: number, archiveGain = false) {
  let gain = 0,
    revisit = 0,
    fail = 0,
    n = 0
  for (let i = -4; i <= 4; i++) {
    for (let j = -4; j <= 4; j++) {
      if (i * i + j * j > 16) continue
      const id = k + i + j * STRIDE,
        v = grid.cells.get(id)
      n++
      if (!v) {
        if (!archiveGain || !grid.wasObserved(id)) gain++
      } else {
        revisit += v.visits
        fail += v.failed
      }
    }
  }
  return { gain, revisit, fail, n }
}

export function rank(
  grid: Grid,
  graph: Costs,
  o: Observation,
  p: Profile,
  avoid: Set<number>,
  archiveGain = false,
) {
  // Filter inaccessible pockets before dispatching a cost-optimal search. This
  // flood carries no parent links, so it cannot supply the chosen route.
  const origin = cell(o.pose),
    distances = new Map([[origin, 0]])
  for (const [k, steps] of distances) {
    if (dist(point(k), o.pose) > 38) continue
    for (const step of adjacent) {
      const next = k + step
      if (distances.has(next) || !isFinite(graph.cost(k, next))) continue
      const edge = Math.abs(step) === 1 || Math.abs(step) === STRIDE ? 1 : Math.SQRT2
      distances.set(next, steps + edge)
    }
  }
  const candidates = grid
    .frontiers(o.pose, 36)
    .filter((k) => distances.has(k) && !avoid.has(k) && dist(point(k), o.pose) > 2.2)
  const scored = candidates
    .map((k) => {
      const tile = grid.cells.get(k)!,
        target = point(k),
        d = distances.get(k)!
      const { gain, revisit, fail, n } = frontierWindow(grid, k, archiveGain)
      // Bounded terms avoid letting a change of length units dominate the score.
      const turn = Math.abs(angle(toward(o.pose, target) - o.pose.yaw)) / Math.PI
      const energy = clamp((d * (0.5 + tile.risk + o.surface.drag)) / 24)
      const collision = clamp((4 - grid.clearance(k)) / 3)
      const score =
        (p.gain * gain) / n -
        0.18 * clamp(d / 24) -
        0.14 * p.terrain * tile.risk -
        0.31 * p.safety * collision -
        0.33 * clamp(revisit / n) -
        0.45 * clamp(fail / 2) -
        0.1 * energy -
        0.45 * turn -
        0.55 * clamp((5 - d) / 5)
      return { k, score }
    })
    .sort((a, b) => b.score - a.score)
  // Sample different boundary clusters if one frontier is isolated.
  const picks: number[] = []
  for (const c of scored)
    if (picks.every((k) => dist(point(k), point(c.k)) > 2.4)) {
      picks.push(c.k)
      if (picks.length === 10) break
    }
  return picks
}

import { angle, clamp, dist, offset, toward, type Point } from "../core/math"
import { cell, solid, type Grid } from "../mapping/grid"
import type { Command, Observation } from "../robot/interfaces"
import { gaps } from "./local"

// Only try transverse steering when both ends have been pinned for a long time.
// The central strip gates the crawl. Corners can brush adjacent walls, so this
// is a low-speed escape attempt, not a certificate of collision-free motion.
export function sideReach(o: Observation, direction: number) {
  let clear = o.range,
    observed = 0
  for (const beam of o.scan) {
    const cross = Math.sin(beam.bearing) * direction
    if (cross <= 0) continue
    const projection = Math.cos(beam.bearing)
    if (Math.abs(projection) < 0.3) observed++
    if (beam.hit && Math.abs(projection) * beam.range < 0.78) clear = Math.min(clear, cross * beam.range)
  }
  return observed >= 7 ? clear : 0
}
export function sideOpening(o: Observation) {
  const { straight, reverse } = gaps(o)
  if (Math.max(straight, reverse) > 1.86) return 0
  const positive = sideReach(o, 1),
    negative = sideReach(o, -1)
  return Math.max(positive, negative) > 2.2 ? (positive > negative ? 1 : -1) : 0
}

// A pivot can succeed repeatedly while the rover stays inside the same basin.
// Score body-width corridors in the last scan and in previously observed cells.
// Only the chosen endpoint is kept. A changing scene can still abort the move.
export function selectExit(o: Observation, grid: Grid, strikes: number): Point | undefined {
  if (strikes < 6 || strikes % 3 === 0) return
  let best = -Infinity,
    target: Point | undefined
  for (let i = 0; i < 36; i++) {
    const relative = angle((i * Math.PI) / 18)
    const heading = o.pose.yaw + relative
    let reach = Math.min(o.range - 1.4, 8)
    let visible = false
    for (const beam of o.scan) {
      const delta = angle(beam.bearing - relative)
      if (Math.abs(delta) < 0.062) visible = true
      if (!beam.hit || Math.cos(delta) < 0) continue
      const cross = Math.abs(beam.range * Math.sin(delta))
      if (cross < 1.12) reach = Math.min(reach, beam.range * Math.cos(delta) - 1.55)
    }
    if (!visible || reach < 3) continue
    let cost = 0
    for (let d = 1.5; d <= reach; d += 0.5) {
      const k = cell(offset(o.pose, heading, d))
      const tile = grid.cells.get(k)
      if (!tile || solid(tile.state) || grid.clearance(k) < 1.36) {
        reach = d - 0.5
        break
      }
      cost += 0.22 * tile.risk + 0.13 * clamp(tile.visits / 3) + 0.22 * clamp(tile.failed)
    }
    if (reach < 3) continue
    const score = reach - cost - 0.38 * Math.abs(relative)
    if (score > best) {
      best = score
      target = offset(o.pose, heading, reach)
    }
  }
  return target
}

// Between opposing corners the shell may be unable to turn through 180°.
// Align the nearer end with the observed exit. Crawl during alignment and
// brake if the center of the rear corridor becomes obstructed.
export function reverseExit(o: Observation, target: Point): Command {
  const error = angle(toward(o.pose, target) - o.pose.yaw - Math.PI)
  const rear = gaps(o).reverse
  const braking = Math.sqrt(2 * Math.max(0.8, 3.9 * o.surface.mu) * Math.max(0, rear - 1.12))
  const speed = Math.min(braking, 1.6 * clamp(1.45 - Math.abs(error) * 1.65, 0.25, 1), dist(o.pose, target))
  return { speed: -speed, turn: clamp(error * 2.6, -1.48, 1.48) }
}

export function driveExit(o: Observation, target: Point): Command {
  const error = angle(toward(o.pose, target) - o.pose.yaw)
  const stopping = Math.sqrt(2 * Math.max(0.8, 3.9 * o.surface.mu) * Math.max(0, gaps(o).front - 1.66))
  const speed = Math.min(2.3, stopping, 1.48 * dist(o.pose, target)) * clamp(1.4 - Math.abs(error) * 1.85)
  return { speed, turn: clamp(error * 2.6, -1.48, 1.48) }
}

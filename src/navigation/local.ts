import { angle, clamp, dist, toward } from "../core/math"
import { point } from "../mapping/grid"
import type { Observation, Command } from "../robot/interfaces"
import { chassisWidth } from "../robot/interfaces"
import type { Profile } from "../learning/profiles"

export function gaps(o: Observation) {
  let front = o.range,
    rear = o.range,
    left = o.range,
    right = o.range,
    nearest = o.range
  let fan = 0,
    straight = o.range,
    reverse = o.range
  for (const b of o.scan) {
    if (!b.hit) continue
    nearest = Math.min(nearest, b.range)
    const f = Math.cos(b.bearing) * b.range,
      l = Math.sin(b.bearing) * b.range
    if (Math.abs(l) < 1.06) {
      if (f > 0) front = Math.min(front, f)
      else rear = Math.min(rear, -f)
    }
    if (Math.abs(l) < 0.82) {
      if (f > 0) straight = Math.min(straight, f)
      else reverse = Math.min(reverse, -f)
    }
    if (Math.abs(f) < 1.6) {
      if (l > 0) left = Math.min(left, l)
      else right = Math.min(right, -l)
    }
    if (Math.abs(b.bearing) < 1.88 && b.range < 4) fan++
  }
  return { front, rear, left, right, nearest, fan, straight, reverse }
}

// The swept envelope above also includes frontal and rear impacts. For width,
// take robust perpendicular offsets in two separate, +/- 17.5 degree side fans.
export function passage(o: Observation) {
  const sides: [number[], number[]] = [[], []]
  for (const beam of o.scan) {
    if (!beam.hit || Math.abs(Math.cos(beam.bearing)) > 0.3) continue
    const lateral = Math.sin(beam.bearing) * beam.range
    sides[lateral > 0 ? 0 : 1].push(Math.abs(lateral))
  }
  function estimate(values: number[]) {
    if (values.length < 3) return null
    values.sort((a, b) => a - b)
    const mid = (values.length - 1) / 2
    const distance = (values[Math.floor(mid)] + values[Math.ceil(mid)]) / 2
    return distance < chassisWidth / 2 - 0.06 ? null : distance
  }
  const left = estimate(sides[0]),
    right = estimate(sides[1])
  const width = left !== null && right !== null && left + right >= chassisWidth ? left + right : null
  return { left, right, width }
}
export function pursue(o: Observation, path: number[], profile: Profile, closing: boolean): Command {
  const { front, left, right } = gaps(o)
  const target = point(path.find((k) => dist(o.pose, point(k)) >= profile.lookahead) ?? path[path.length - 1])
  const error = angle(toward(o.pose, target) - o.pose.yaw)
  const abs = Math.abs(error)
  const bias = (clamp(1.85 - right) - clamp(1.85 - left)) * 0.56
  const turn = clamp(error * 2.4 + bias, -profile.turn, profile.turn)
  const braking = Math.sqrt(
    2 * Math.max(0.85, 3.9 * o.surface.mu) * Math.max(0, front - 1.05 - profile.safety),
  )
  const trail = clamp(1.07 - o.surface.slope * 1.45 - o.surface.drag, 0.39, 1)
  const speed = profile.speed * trail * clamp(1.25 - abs * 1.19, 0, 1) * clamp(o.range / 10, 0.4, 1)
  const goal = dist(o.pose, point(path[path.length - 1]))
  return {
    turn,
    speed:
      Math.min(speed, braking, goal * 1.42) * (closing ? clamp(1 - 0.45 * profile.dynamic, 0.1, 0.75) : 1),
  }
}

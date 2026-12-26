import { type Config, type Weather } from "../core/config"
import { angle, clamp, offset, rng, TAU, type Vec } from "../core/math"
import type { Physics } from "../physics/engine"
import type { Surface } from "../terrain/land"
import type { Beam, Observation, Sample } from "../robot/interfaces"

export const visibility: Record<Weather, number> = {
  Clear: 1,
  Fog: 0.57,
  Rain: 0.84,
  Dust: 0.46,
  Night: 0.84,
}
export type Encoders = { x: number; z: number; yaw: number; spin: number[]; velocity: Vec }
export class Sensors {
  state: Encoders
  constructor(
    private config: Config,
    phy: Physics,
    history?: Encoders,
  ) {
    const p = phy.pose()
    this.state = history ?? {
      x: p.x,
      z: p.z,
      yaw: p.yaw,
      spin: phy.wheels.map((w) => w.spin),
      velocity: { ...phy.body.linvel() },
    }
  }
  observe(phy: Physics, t: number, surface: Surface, weather: Weather, scanEnabled = true): Observation {
    const p = phy.pose(),
      s = this.state,
      velocity = phy.body.linvel(),
      omega = phy.body.angvel()
    const random = rng(this.config.seed ^ Math.round(t * 60)),
      err = () => random() + random() + random() - 1.5
    const distance = phy.wheels.map((w, i) => {
      const d = (w.spin - s.spin[i]) * 0.36
      s.spin[i] = w.spin
      return d * (1 + this.config.noise * err() + 0.002 * (i % 2 ? 1 : -1))
    })
    const travel = distance.reduce((a, b) => a + b, 0) / 6
    const dyaw = distance.reduce((sum, v, i) => sum + (i % 2 ? -v : v), 0) / (6 * 0.71)
    // Fuse encoder turns with the gyro. Pose truth is explicitly optional.
    const steering = phy.wheels[0].steering ?? 0
    s.yaw = angle(s.yaw + (steering ? omega.y * 0.1 : 0.18 * dyaw + 0.82 * omega.y * 0.1))
    Object.assign(s, offset(s, s.yaw + steering, travel))
    const pose =
      this.config.localization === "Ideal"
        ? p
        : {
            ...p,
            x: s.x,
            z: s.z,
            yaw: s.yaw,
            q: { x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) },
          }
    const acceleration = {
      x: (velocity.x - s.velocity.x) * 10,
      y: (velocity.y - s.velocity.y) * 10,
      z: (velocity.z - s.velocity.z) * 10,
    }
    s.velocity = { ...velocity }
    const range = this.config.range * visibility[weather] * (surface.biome === "Snow" ? 0.78 : 1)
    const scan: Beam[] = [],
      samples: Sample[] = []
    // Bumper-height horizontal rays see solid surfaces, including rising ground.
    const origin = { x: p.x, y: p.y + 0.13, z: p.z }
    for (let i = 0; scanEnabled && i < 108; i++) {
      const bearing = angle((i * TAU) / 108)
      if (this.config.dropout && (i % 3 === 0 || (bearing > 0.35 && bearing < 1.74))) continue
      const a = p.yaw + bearing,
        { distance: d, ground } = phy.scan(origin, { x: Math.sin(a), y: 0, z: Math.cos(a) }, range)
      const depth = clamp(d + err() * this.config.noise, 0.08, range)
      scan.push({ bearing, range: depth, hit: !ground && d < range - 0.015 })
      // Interleave the surviving rays so dropout degrades, but does not erase,
      // all local grade samples when every third LiDAR channel is missing.
      if (i % 6 !== (this.config.dropout ? 1 : 0)) continue
      let prev = p.y - 0.66,
        prevD = 0
      for (const r of [1.5, 3, 5, 8, 11]) {
        if (r > depth - 0.36) break
        const pt = offset(p, a, r)
        const down = phy.ray({ ...pt, y: origin.y + 2.5 }, { x: 0, y: -1, z: 0 }, 16)
        if (down >= 15.99) continue
        const height = origin.y + 2.5 - down
        const grade = Math.abs(height - prev) / (r - prevD)
        samples.push({
          ...offset(pose, pose.yaw + bearing, r),
          risk: clamp(grade * 1.55 + 0.13 * (1 - surface.mu)),
        })
        prev = height
        prevD = r
      }
    }
    const impact = phy.impact
    phy.impact = false
    return {
      t,
      pose,
      speed: Math.hypot(velocity.x, velocity.z),
      acceleration,
      omega: { ...omega },
      travel,
      encoderYaw: s.yaw,
      slip: phy.slip,
      impact,
      scan,
      samples,
      surface,
      range,
      degraded: this.config.dropout || range < this.config.range * 0.7,
    }
  }
}

// A policy that asks for laser ranges takes a single scan at the decision
// boundary. This cannot consume the impact latch or advance encoder history.
export function laser(phy: Physics, t: number, surface: Surface, weather: Weather) {
  const impact = phy.impact
  try {
    const { scan, range } = new Sensors(phy.land.config, phy).observe(phy, t, surface, weather)
    return { lidar: scan.map((b) => b.range), lidar_angles: scan.map((b) => b.bearing), lidar_max_m: range }
  } finally {
    phy.impact = impact
  }
}

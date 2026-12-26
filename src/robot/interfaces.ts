import type { Point, Quat, Vec } from "../core/math"
import type { Surface } from "../terrain/land"
export type Command = { speed: number; turn: number; crab?: boolean }
export const chassisWidth = 1.72
export const stopped = (): Command => ({ speed: 0, turn: 0 })
export type Pose = Vec & { yaw: number; roll: number; pitch: number; q: Quat }
export type Wheel = { extension: number; spin: number; speed: number; contact: boolean; steering?: number }
export type Beam = { bearing: number; range: number; hit: boolean }
export type Sample = Point & { risk: number }
export type Observation = {
  t: number
  pose: Pose
  speed: number
  omega: Vec
  acceleration: Vec
  travel: number
  slip: number
  impact: boolean
  scan: Beam[]
  samples: Sample[]
  surface: Surface
  range: number
  degraded: boolean
  encoderYaw: number
}
export const axle = [-0.83, 0, 0.83].flatMap((z) => [-0.71, 0.71].map((x) => ({ x, y: 0, z })))

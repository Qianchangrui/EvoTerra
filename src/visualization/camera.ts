import * as T from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import type { Pose } from "../robot/interfaces"
import type { Land } from "../terrain/land"
import type { Obstacle } from "../world/generate"

export const views = ["Follow", "First person", "Satellite", "Free", "Cinematic", "Sensors"] as const
export type View = (typeof views)[number]

// Trunk dimensions belong to the physics engine. For the chase view we must
// also account for the taper and low branches of the rendered canopy.
function obstructs(o: Obstacle, x: number, y: number, z: number) {
  if (y > o.y + o.h + 0.22 || (o.kind === "arch" && y < o.y + o.h - 0.36)) return false
  const dx = x - o.x,
    dz = z - o.z
  if (o.kind === "pine") {
    const u = (y - o.y) / o.h
    const radius = u < 0.13 ? o.w * 0.5 : Math.max(o.w * 0.5, o.h * (0.34 - 0.25 * u))
    return dx * dx + dz * dz < (radius + 0.27) ** 2
  }
  const pad = o.kind === "boulder" ? 0.38 : 0.22
  return Math.abs(dx) < o.w * 0.5 + pad && Math.abs(dz) < o.d * 0.5 + pad
}

// Shorten the horizontal boom while gaining elevation. A simple length
// clamp can place the lens inside the lidar mast when a wall is very close.
export function adjustBoom(body: T.Vector3, dest: T.Vector3, aim: T.Vector3, obstacles: Obstacle[]) {
  const near = obstacles.filter(
    (o) => Math.abs(o.x - body.x) < 12 + o.w / 2 && Math.abs(o.z - body.z) < 12 + o.d / 2,
  )
  const dx = dest.x - body.x,
    dz = dest.z - body.z,
    dy = dest.y - body.y
  for (const fraction of [1, 0.76, 0.54, 0.36, 0.22, 0.09]) {
    const y = dy + (5.15 - dy) * (1 - fraction)
    let clear = true
    for (let i = 2; i <= 20 && clear; i++) {
      const u = i / 20
      const x = body.x + dx * fraction * u,
        z = body.z + dz * fraction * u,
        h = body.y + 0.46 + (y - 0.46) * u
      for (const o of near)
        if (obstructs(o, x, h, z)) {
          clear = false
          break
        }
    }
    if (clear || fraction === 0.09) {
      dest.set(body.x + dx * fraction, body.y + y, body.z + dz * fraction)
      aim.lerp(body, 1 - fraction)
      return
    }
  }
}
export function mountEye(eye: T.PerspectiveCamera, p: Pose) {
  const q = new T.Quaternion().copy(p.q)
  eye.position.set(0, 1.18, 0.66).applyQuaternion(q).add(p)
  eye.up.set(0, 1, 0).applyQuaternion(q)
  eye.lookAt(new T.Vector3(0, -0.19, 1).applyQuaternion(q).add(eye.position))
}
export class Cameras {
  main = new T.PerspectiveCamera(55, 1, 0.06, 340)
  eye = new T.PerspectiveCamera(74, 1, 0.06, 340)
  orbit: OrbitControls
  mode: View = "Follow"
  target = new T.Vector3()
  fresh = true
  constructor(canvas: HTMLCanvasElement) {
    this.orbit = new OrbitControls(this.main, canvas)
    this.orbit.enableDamping = true
    this.orbit.maxDistance = 64
    this.orbit.minDistance = 1.6
    this.orbit.maxPolarAngle = Math.PI * 0.48
    this.orbit.enabled = false
  }
  set(view: View) {
    if (view === this.mode) return
    this.mode = view
    this.fresh = true
    this.orbit.enabled = view === "Free"
    if (this.orbit.enabled) this.orbit.target.copy(this.target)
  }
  update(p: Pose, t: number, dt: number, land: Land, obstacles: Obstacle[]) {
    const body = new T.Vector3(p.x, p.y, p.z)
    mountEye(this.eye, p)
    if (this.mode === "First person") return this.eye
    if (this.mode === "Free") {
      this.orbit.update()
      return this.main
    }
    const cine = this.mode === "Cinematic",
      sat = this.mode === "Satellite"
    const a = p.yaw + (cine ? t * 0.19 : 0.55)
    const sensor = this.mode === "Sensors"
    const d = cine ? 7 + 2 * Math.sin(t * 0.23) : sensor ? 7.8 : 6.45
    const dest = sat
      ? body.clone().add(new T.Vector3(0, 34, 0.05))
      : body
          .clone()
          .add(
            new T.Vector3(
              -Math.sin(a) * d,
              cine ? 2.5 + 1.1 * Math.sin(t * 0.51) : sensor ? 4.3 : 2.73,
              -Math.cos(a) * d,
            ),
          )
    const aim = body.clone()
    if (!sat)
      aim.add(new T.Vector3(Math.sin(p.yaw), 0.79, Math.cos(p.yaw)).multiplyScalar(cine ? 0.68 : 1.18))
    if (sensor) aim.y -= 1.42
    if (!sat) adjustBoom(body, dest, aim, obstacles)
    const k = this.fresh ? 1 : 1 - Math.exp(-dt * 6)
    this.main.position.lerp(dest, k)
    this.target.lerp(aim, k)
    const c = this.main.position
    c.y = Math.max(c.y, land.height(c.x, c.z) + 0.55)
    this.main.lookAt(this.target)
    this.fresh = false
    return this.main
  }
}

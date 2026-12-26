import { defaults, baseRecipe } from "../core/config"
import { angle } from "../core/math"
import { Physics } from "../physics/engine"
import { Land } from "../terrain/land"
import type { Obstacle } from "../world/generate"
import { buildDepot, type Solid } from "./depot"
import {
  STOP_TICKS,
  TICKS,
  type Task,
  type Position,
  type Motion,
  type Action,
  type Decision,
} from "./protocol"

// Visual boxes and physical colliders are generated together. A raised sign is a 0.52 m beam.
export function collider(b: Solid, i: number): Obstacle {
  const overhead = b.kind === "gate"
  return {
    id: "depot-" + i,
    kind: overhead ? "arch" : "crate",
    x: b.x,
    z: b.z,
    y: 0,
    w: b.w,
    d: b.d,
    h: overhead ? (b.low + b.high) / 2 : b.high,
    style: 0,
  }
}
export class Drive {
  readonly depot
  readonly physics
  private motion: Motion = { collision: false, previous: null, speed: 0, heading: 0 }
  private initialYaw: number
  rolled = false
  constructor(task: Task) {
    this.depot = buildDepot(task.layout, task.seed)
    const land = new Land({
      ...defaults,
      seed: task.seed,
      biome: "Warehouse",
      adaptive: false,
      learning: false,
      events: false,
      evaluation: true,
      noise: 0,
    })
    this.physics = new Physics(land)
    const { x, y, z, yaw } = task.start
    const p = this.physics
    p.body.setTranslation({ x, y, z }, true)
    p.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true)
    p.attach({
      i: 0,
      j: 0,
      key: "0,0",
      biome: "Warehouse",
      recipe: baseRecipe(0, 0),
      reachable: 1,
      obstacles: this.depot.solids.map(collider),
    })
    for (let n = 0; n < 60; n++) p.step({ speed: 0, turn: 0 }, land.surface(p.pose(), "Clear"))
    p.impact = false
    this.initialYaw = p.pose().yaw
  }
  pose(): Position {
    const { x, y, z, yaw } = this.physics.pose()
    return { x, y, z, yaw }
  }
  observation() {
    return this.motion
  }
  execute(step: number, action: Action, ms: number): Decision {
    const p = this.physics,
      pose = this.pose(),
      motion = this.motion
    const track: [number, number][] = []
    let collisions = 0
    for (let n = 0; n < (action.stop ? STOP_TICKS : TICKS); n++) {
      p.step(action, p.land.surface(p.pose(), "Clear"))
      const q = p.pose()
      if (![q.x, q.y, q.z, q.yaw].every(Number.isFinite)) throw Error("Non-finite body state")
      track.push([q.x, q.z])
      if (p.impact) {
        collisions++
        p.impact = false
      }
      if (Math.abs(q.roll) > 1.5 || Math.abs(q.pitch) > 1.5 || q.y < 0) {
        this.rolled = true
        break
      }
    }
    const q = p.pose(),
      v = p.body.linvel()
    this.motion = {
      collision: collisions > 0,
      previous: action,
      speed: Math.sin(q.yaw) * v.x + Math.cos(q.yaw) * v.z,
      heading: angle(q.yaw - this.initialYaw),
    }
    return { pose, step, action, ms, collisions, motion, ticks: track.length, track }
  }
  close() {
    this.physics.close()
  }
}

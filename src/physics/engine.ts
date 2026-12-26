import R from "@dimforge/rapier3d-compat"
import { DT } from "../core/config"
import { add, clamp, dot, rotate, scale, type Vec, type Point } from "../core/math"
import { axle, chassisWidth, type Command, type Pose, type Wheel } from "../robot/interfaces"
import type { Land, Surface } from "../terrain/land"
import type { Chunk, Obstacle } from "../world/generate"
import { collisionHull } from "../world/hull"

let ready: Promise<void> | undefined
export const initPhysics = () => (ready ??= R.init())
const mass = 132
const up = { x: 0, y: 1, z: 0 }
const forward = { x: 0, y: 0, z: 1 }
const side = { x: 1, y: 0, z: 0 }
export const radius = 0.36
export type BodyState = { pose: Pose; velocity: Vec; angular: Vec; wheels: Wheel[] }
export class Physics {
  world = new R.World({ x: 0, y: -9.81, z: 0 })
  body: R.RigidBody
  shell: R.Collider
  wheels: Wheel[] = axle.map(() => ({ extension: 0.28, contact: false, spin: 0, speed: 0 }))
  floors = new Map<string, R.Collider>()
  solids = new Map<string, R.Collider>()
  movers = new Map<string, R.RigidBody>()
  materials = new Map<number, string>()
  private pending = new Set<R.Collider>()
  collided = false
  impact = false
  slip = 0
  energy = 0
  constructor(
    readonly land: Land,
    state?: BodyState,
  ) {
    this.world.timestep = DT
    const initial = state?.pose ?? { x: 0, y: 0.68, z: 1, q: { x: 0, y: 1, z: 0, w: 0 } }
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(initial.x, initial.y, initial.z)
      .setRotation(initial.q)
      .setCanSleep(false)
      .setLinearDamping(0.08)
      .setAngularDamping(0.88)
      .setCcdEnabled(true)
    this.body = this.world.createRigidBody(desc)
    this.shell = this.world.createCollider(
      R.ColliderDesc.cuboid(chassisWidth / 2, 0.31, 1.08)
        .setMass(mass)
        .setFriction(0.35)
        .setRestitution(0),
      this.body,
    )
    if (state) {
      this.body.setLinvel(state.velocity, true)
      this.body.setAngvel(state.angular, true)
      this.wheels = structuredClone(state.wheels)
    }
  }
  attach(chunk: Chunk) {
    const { xyz, idx } = this.land.mesh(chunk.i, chunk.j)
    const collider = this.world.createCollider(R.ColliderDesc.trimesh(xyz, idx).setFriction(0.76))
    this.floors.set(chunk.key, collider)
    this.pending.add(collider)
    for (const b of chunk.obstacles) this.insert(b)
  }
  detach(chunk: Chunk) {
    const c = this.floors.get(chunk.key)
    if (c) {
      this.pending.delete(c)
      this.world.removeCollider(c, true)
    }
    this.floors.delete(chunk.key)
    for (const o of chunk.obstacles) this.remove(o.id)
  }
  insert(o: Obstacle) {
    if (this.solids.has(o.id)) throw Error("Duplicate collider " + o.id)
    const { h, y, round } = collisionHull(o)
    const desc = round
      ? R.ColliderDesc.cylinder(h / 2, o.w / 2)
      : R.ColliderDesc.cuboid(o.w / 2, h / 2, o.d / 2)
    let body: R.RigidBody | undefined
    if (o.motion) {
      body = this.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(o.x, y, o.z))
      this.movers.set(o.id, body)
    } else desc.setTranslation(o.x, y, o.z)
    const collider = this.world.createCollider(desc.setFriction(0.48), body)
    this.solids.set(o.id, collider)
    this.materials.set(collider.handle, o.id)
    this.pending.add(collider)
  }
  move(o: Obstacle) {
    this.movers.get(o.id)?.setNextKinematicTranslation({ x: o.x, y: o.y + o.h / 2 - 0.24, z: o.z })
  }
  remove(id: string) {
    const c = this.solids.get(id),
      body = this.movers.get(id)
    if (!c) return
    this.materials.delete(c.handle)
    this.pending.delete(c)
    if (body) {
      this.world.removeRigidBody(body)
      this.movers.delete(id)
    } else this.world.removeCollider(c, true)
    this.solids.delete(id)
  }
  pose(): Pose {
    const p = this.body.translation(),
      q = this.body.rotation(),
      f = rotate(q, forward),
      s = rotate(q, side),
      u = rotate(q, up)
    return {
      ...p,
      q: { ...q },
      yaw: Math.atan2(f.x, f.z),
      pitch: Math.asin(clamp(f.y, -1, 1)),
      roll: Math.atan2(s.y, u.y),
    }
  }
  snapshot(): BodyState {
    return {
      pose: this.pose(),
      velocity: { ...this.body.linvel() },
      angular: { ...this.body.angvel() },
      wheels: structuredClone(this.wheels),
    }
  }
  scan(p: Vec, d: Vec, max: number) {
    const ray = new R.Ray(p, d)
    let hit = this.world.castRayAndGetNormal(ray, max, true, undefined, undefined, undefined, this.body)
    let distance = hit?.timeOfImpact ?? max,
      ground = !!hit && !this.materials.has(hit.collider.handle) && hit.normal.y > 0.8
    for (const c of this.pending) {
      const h = c.castRayAndGetNormal(ray, distance, true)
      if (h && h.timeOfImpact >= 0 && h.timeOfImpact < distance) {
        distance = h.timeOfImpact
        ground = !this.materials.has(c.handle) && h.normal.y > 0.8
      }
    }
    return { distance, ground }
  }
  ray(p: Vec, d: Vec, max: number) {
    const ray = new R.Ray(p, d)
    let depth =
      this.world.castRay(ray, max, true, undefined, undefined, undefined, this.body)?.timeOfImpact ?? max
    // The broad phase incorporates newly added shapes on the next world step.
    for (const c of this.pending) {
      const toi = c.castRay(ray, depth, true)
      if (toi >= 0) depth = Math.min(depth, toi)
    }
    return depth
  }
  // Spring + damper suspension. Each wheel applies a friction-circle limited impulse.
  // Differential wheel rates generate yaw torque at their actual mounting points.
  step(command: Command, surface: Surface) {
    const q = this.body.rotation(),
      pos = this.body.translation()
    // The six steering knuckles can index together for a transverse escape.
    // Brake while rotating. Motor forces still act only at loaded wheel mounts.
    const target = command.crab ? Math.PI / 2 : 0
    const previous = this.wheels[0].steering ?? 0
    const steering = previous + clamp(target - previous, -1.25 * DT, 1.25 * DT)
    const aligned = Math.abs(target - steering) < 0.04
    const normal = rotate(q, up),
      f = rotate(q, steering ? { x: Math.sin(steering), y: 0, z: Math.cos(steering) } : forward),
      s = rotate(q, steering ? { x: Math.cos(steering), y: 0, z: -Math.sin(steering) } : side),
      down = scale(normal, -1)
    let slip = 0,
      work = 0,
      n = 0
    for (let i = 0; i < axle.length; i++) {
      const mount = add(pos, rotate(q, axle[i])),
        wheel = this.wheels[i]
      const hit = this.world.castRayAndGetNormal(
        new R.Ray(mount, down),
        0.87,
        true,
        undefined,
        undefined,
        undefined,
        this.body,
      )
      wheel.steering = steering
      const desired = aligned
        ? command.crab
          ? clamp(command.speed, -1.3, 1.3)
          : command.speed - command.turn * axle[i].x
        : 0
      wheel.speed += clamp(desired - wheel.speed, -6 * DT, 6 * DT)
      wheel.spin += (wheel.speed * DT) / radius
      wheel.contact = !!hit && normal.y > 0.12
      wheel.extension = clamp((hit?.timeOfImpact ?? 0.87) - radius, 0.06, 0.49)
      if (!hit || !wheel.contact) continue
      const v = this.body.velocityAtPoint(mount)
      const load = clamp((0.785 - hit.timeOfImpact) * 1770 - 245 * dot(v, normal), 0, 720)
      const vf = dot(v, f),
        delta = wheel.speed - vf
      const thrust = delta * 128 - vf * surface.drag * 21
      const lateral = -dot(v, s) * 67
      const grip = Math.min(1, (surface.mu * load) / (Math.hypot(thrust, lateral) + 0.0001))
      const tire = add(scale(f, thrust * grip), scale(s, lateral * grip))
      const suspension = scale(hit.normal, load)
      this.body.applyImpulseAtPoint(scale(suspension, DT), mount, true)
      this.body.applyImpulseAtPoint(scale(tire, DT), add(mount, scale(down, 0.21)), true)
      slip += Math.abs(delta)
      work += Math.abs(thrust * grip * wheel.speed)
      n++
    }
    this.energy += ((28 + work / 0.76 + (steering === previous ? 0 : 18)) * DT) / 3600
    this.slip = n ? slip / n : Math.abs(command.speed)
    this.world.step()
    this.pending.clear()
    let touching = false
    this.world.contactPairsWith(this.shell, (c) => {
      if (this.materials.has(c.handle))
        this.world.contactPair(this.shell, c, (m) => {
          if (m.numSolverContacts() > 0) touching = true
        })
    })
    if (touching && !this.collided) this.impact = true
    this.collided = touching
  }
  // Used only on a scored rollover, never as a navigation command.
  right(p: Point, yaw: number) {
    this.body.setTranslation({ ...p, y: this.land.height(p.x, p.z) + 0.82 }, true)
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true)
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
  }
  close() {
    this.world.free()
  }
}

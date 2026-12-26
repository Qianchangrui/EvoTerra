import { type Point, clamp, dist, hash, offset, rng } from "../core/math"
import { region, type Weather } from "../core/config"
import { gap, obstacle, type Obstacle, type Kind } from "./generate"
import type { Stream } from "./stream"

export const eventNames = [
  "Road closure",
  "Fallen tree",
  "Rockfall",
  "Wall collapse",
  "Bridge closure",
  "Moving freight",
  "Narrow lane",
  "Crossing vehicle",
  "Clear route",
] as const
export type EventName = (typeof eventNames)[number]
export type EventState = {
  serial: number
  weather: Weather
  objects: Obstacle[]
  next: number
  nextWeather: number
  active: string
  positions: [string, Point][]
}
export class Events {
  serial = 0
  weather: Weather = "Clear"
  objects: Obstacle[] = []
  next = 19
  nextWeather = 44
  active = "Stable"
  moving: Obstacle[] = []
  constructor(
    readonly stream: Stream,
    readonly log: (s: string) => void,
    s?: EventState,
  ) {
    if (s) {
      this.serial = s.serial
      this.weather = s.weather
      this.objects = s.objects
      this.next = s.next
      this.nextWeather = s.nextWeather
      this.active = s.active
      for (const o of this.objects) this.stream.phy.insert(o)
    }
    this.refresh()
  }
  refresh() {
    this.moving = [...this.stream.movers(), ...this.objects.filter((o) => o.motion)]
  }
  save(): EventState {
    return {
      serial: this.serial,
      weather: this.weather,
      objects: this.objects,
      next: this.next,
      nextWeather: this.nextWeather,
      active: this.active,
      positions: this.moving.map((o) => [o.id, { x: o.x, z: o.z }]),
    }
  }
  changeWeather(w: Weather) {
    this.weather = w
    this.log("Weather · " + w)
  }
  // Called by the world scheduler or the operator. Never writes into belief or the controller.
  trigger(name: EventName, p: Point, t: number, at?: Point) {
    const phy = this.stream.phy,
      land = phy.land
    const random = rng(hash(land.config.seed, ++this.serial, 902))
    if (name === "Clear route") {
      const n = this.objects.length
      for (const o of this.objects) phy.remove(o.id)
      this.objects = []
      this.refresh()
      this.active = "Stable"
      this.log(n ? "Temporary routes reopened" : "No temporary closures")
      return !!n
    }
    const choice: Record<Exclude<EventName, "Clear route">, [Kind, number, number, number]> = {
      "Road closure": ["gate", 2.5, 0.94, 1.52],
      "Fallen tree": ["log", 4.5, 0.88, 1.02],
      Rockfall: ["boulder", 2, 1.9, 2.1],
      "Wall collapse": ["rubble", 3.6, 2, 1.9],
      "Bridge closure": ["bridge", 4.2, 1.6, 1.3],
      "Moving freight": ["crate", 1.6, 1.6, 1.61],
      "Narrow lane": ["barrier", 0.62, 5, 1.5],
      "Crossing vehicle": ["truck", 2.7, 1.4, 1.61],
    }
    const [kind, w, d, h] = choice[name],
      solids = [...this.stream.objects, ...this.objects]
    let best: Obstacle[] = [],
      score = -Infinity
    for (let trial = 0; trial < (at ? 1 : 28); trial++) {
      const loc = at ?? offset(p, random() * Math.PI * 2, 9 + random() * 9)
      const pieces = (name === "Narrow lane" ? [-1, 1] : [0]).map((side, i) =>
        obstacle(
          land,
          "event/" + this.serial + "/" + i,
          kind,
          loc.x + side * 1.87,
          loc.z,
          w,
          d,
          h,
          this.serial,
        ),
      )
      if (
        pieces.some(
          (o) =>
            gap(p, o) < 3.1 ||
            !this.stream.chunks.has(region(o)) ||
            land.slope(o.x, o.z) > 0.47 ||
            solids.some(
              (b) =>
                Math.abs(o.x - b.x) < (o.w + b.w) * 0.5 + 0.1 &&
                Math.abs(o.z - b.z) < (o.d + b.d) * 0.5 + 0.1,
            ),
        )
      )
        continue
      const value = land.road(loc.x, loc.z) + random() * 0.2
      if (value > score) {
        best = pieces
        score = value
      }
    }
    if (!best.length) {
      this.log("No safe clearance for " + name.toLowerCase())
      return false
    }
    for (const o of best) {
      if (kind === "truck" || kind === "crate" || name === "Rockfall") {
        o.motion = {
          origin: o.x,
          axis: "x",
          span: kind === "truck" ? 5 : 2.8,
          rate: kind === "truck" ? 0.51 : 0.32,
        }
      }
      o.until = t + 24 + random() * 22
      this.objects.push(o)
      phy.insert(o)
    }
    this.refresh()
    this.active = name
    this.log(name + " · " + best[0].x.toFixed(0) + ", " + best[0].z.toFixed(0) + " m")
    return true
  }
  schedule(t: number, p: Point) {
    const { config } = this.stream.phy.land
    let removed = false
    this.objects = this.objects.filter((b) => {
      if (t < (b.until ?? Infinity) && dist(b, p) < 58) return true
      this.stream.phy.remove(b.id)
      removed = true
      return false
    })
    if (removed) {
      this.refresh()
      if (!this.objects.length) this.active = "Stable"
      this.log("Temporary obstruction cleared")
    }
    if (!config.events) return
    if (t >= this.nextWeather) {
      const choices: Weather[] = ["Rain", "Clear", "Fog", "Clear", "Dust", "Clear", "Night", "Clear"]
      if (config.volatile) {
        const alternatives = choices.filter((c) => c !== this.weather)
        this.changeWeather(alternatives[hash(config.seed, Math.floor(t), 819) % alternatives.length])
        this.nextWeather = t + 9
      } else {
        this.changeWeather(choices[Math.max(0, Math.floor(t / 44 - 1)) % choices.length])
        this.nextWeather += 44
      }
    }
    if (t < this.next) return
    const { recipe: r, biome } = this.stream.current
    const random = rng(hash(config.seed, Math.floor(t), 54))
    const list: EventName[] =
      r.challenge === "Moving"
        ? ["Crossing vehicle", "Moving freight", "Road closure"]
        : r.challenge === "Change"
          ? ["Narrow lane", "Road closure", "Wall collapse", "Bridge closure"]
          : biome === "Warehouse"
            ? ["Moving freight", "Narrow lane"]
            : biome === "Forest"
              ? ["Fallen tree", "Rockfall"]
              : biome === "Urban"
                ? ["Crossing vehicle", "Bridge closure", "Wall collapse"]
                : ["Road closure", "Rockfall", "Fallen tree", "Narrow lane"]
    this.trigger(list[Math.floor(random() * list.length)], p, t)
    this.next = config.volatile
      ? t + 5 + random() * 3
      : t + (r.challenge === "Moving" || r.challenge === "Change" ? 19 : 32) - r.difficulty * 8
  }
  step(t: number, p: Point) {
    for (const b of this.moving) {
      const m = b.motion!
      const desired = m.origin + m.span * Math.sin(t * m.rate)
      const delta = clamp(desired - b[m.axis], -0.046, 0.046)
      const candidate = { ...b, [m.axis]: b[m.axis] + delta }
      // Prevent a kinematic actor from pinning the chassis against a wall.
      if (gap(p, candidate) < 1.35 && gap(p, candidate) < gap(p, b)) continue
      b[m.axis] += delta
      b.y = this.stream.phy.land.height(b.x, b.z)
      this.stream.phy.move(b)
    }
  }
}

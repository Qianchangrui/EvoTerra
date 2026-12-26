import { chunkIndex, chunkKey, region, RADIUS, type Recipe, type Weather } from "../core/config"
import { type Point, hash } from "../core/math"
import { generate, type Chunk, type Obstacle } from "./generate"
import type { Physics } from "../physics/engine"
export type StreamState = { specs: [string, Recipe][]; created: number; crossed: number; center: string }
export type RecipeFactory = (seed: number, id: string) => Recipe

export class Stream {
  chunks = new Map<string, Chunk>()
  specs = new Map<string, Recipe>()
  created = 0
  crossed = 0
  center = ""
  version = 0
  constructor(
    readonly phy: Physics,
    public select: RecipeFactory,
    s?: StreamState,
  ) {
    if (s) {
      this.specs = new Map(s.specs)
      this.created = s.created
      this.crossed = s.crossed
      this.center = s.center
    }
  }
  sync(p: Point, restored?: ReadonlyMap<string, Point>) {
    if (this.center === region(p) && this.chunks.size) return false
    const a = chunkIndex(p.x),
      b = chunkIndex(p.z)
    if (this.center && this.center !== region(p)) this.crossed++
    this.center = region(p)
    this.version++
    for (const [id, c] of this.chunks)
      if (Math.abs(c.i - a) > RADIUS || Math.abs(c.j - b) > RADIUS) {
        this.phy.detach(c)
        this.chunks.delete(id)
      }
    for (let i = a - RADIUS; i <= a + RADIUS; i++)
      for (let j = b - RADIUS; j <= b + RADIUS; j++) {
        const id = chunkKey(i, j)
        if (this.chunks.has(id)) continue
        let spec = this.specs.get(id)
        if (!spec) {
          spec = this.select(hash(this.phy.land.config.seed, i, j), id)
          this.specs.set(id, spec)
          this.created++
        }
        const chunk = generate(this.phy.land, i, j, spec)
        // Set each saved mover's pose before its rigid body is created. The
        // ordinary streaming path must never replay a stale initial transform.
        if (restored)
          for (const b of chunk.obstacles) {
            const at = b.motion && restored.get(b.id)
            if (at) {
              b.x = at.x
              b.z = at.z
              b.y = this.phy.land.height(at.x, at.z)
            }
          }
        this.phy.attach(chunk)
        this.chunks.set(id, chunk)
      }
    if (this.specs.size > 8192)
      for (const k of this.specs.keys()) {
        if (!this.chunks.has(k)) this.specs.delete(k)
        if (this.specs.size <= 8192) break
      }
    return true
  }
  get current() {
    return this.chunks.get(this.center)!
  }
  get objects() {
    return [...this.chunks.values()].flatMap((c) => c.obstacles)
  }
  surface(p: Point, weather: Weather) {
    return this.phy.land.surface(p, weather, this.chunks.get(region(p))?.recipe)
  }
  movers(): Obstacle[] {
    const list: Obstacle[] = []
    for (const c of this.chunks.values()) for (const b of c.obstacles) if (b.motion) list.push(b)
    return list
  }
  save(): StreamState {
    return { specs: [...this.specs], created: this.created, crossed: this.crossed, center: this.center }
  }
}

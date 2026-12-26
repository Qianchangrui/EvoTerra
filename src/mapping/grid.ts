import { dist, type Point } from "../core/math"
import type { Observation } from "../robot/interfaces"

export const STRIDE = 1048576
export const key = (x: number, z: number) => Math.round(x) + STRIDE * Math.round(z)
export const cell = (p: Point) => key(p.x, p.z)
export function point(k: number): Point {
  const z = Math.round(k / STRIDE)
  return { x: k - STRIDE * z, z }
}
export const adjacent = [1, -1, STRIDE, -STRIDE, STRIDE + 1, STRIDE - 1, -STRIDE + 1, -STRIDE - 1]
export type State = "Free" | "Occupied" | "High risk" | "Blocked" | "Explored"
export type Tile = {
  state: State
  seen: number
  until: number
  risk: number
  visits: number
  failed: number
  clears: number
}
export type GridState = {
  entries: [number, Tile][]
  area: number
  unique: number
  previous: number | null
  archive: [string, number[]][]
}
export const solid = (s?: State) => s === "Occupied" || s === "Blocked" || s === "High risk"
const blank = (t: number): Tile => ({
  state: "Free",
  seen: t,
  until: 0,
  risk: 0,
  visits: 0,
  failed: 0,
  clears: 0,
})

export class Grid {
  cells = new Map<number, Tile>()
  // Two 1-bit masks per 32 m tile preserve observed and traversed areas outside the working set.
  archive = new Map<string, number[]>()
  area = 0
  unique = 0
  previous: number | null = null
  changes = new Set<number>()
  changedOccupied = new Set<number>()
  private due = new Set<number>()
  constructor(s?: GridState) {
    if (!s) return
    this.cells = new Map(s.entries)
    this.archive = new Map(s.archive)
    this.area = s.area
    this.unique = s.unique
    this.previous = s.previous
    for (const [k, v] of this.cells) if (v.until) this.due.add(k)
  }
  save(): GridState {
    return {
      entries: [...this.cells],
      area: this.area,
      unique: this.unique,
      previous: this.previous,
      archive: [...this.archive],
    }
  }
  // Membership says only that this cell was once observed. It supplies no
  // traversal state, no current clearance and no hidden obstacle information.
  wasObserved(k: number) {
    const { x, z } = point(k)
    const bits = this.archive.get((x >> 5) + "," + (z >> 5))
    return !!(bits && bits[z & 31] & (1 << (x & 31)))
  }
  private mark(k: number, visited: boolean) {
    const { x, z } = point(k),
      id = (x >> 5) + "," + (z >> 5)
    let bits = this.archive.get(id)
    if (!bits) {
      bits = Array(64).fill(0)
      this.archive.set(id, bits!)
      if (this.archive.size > 4096) this.archive.delete(this.archive.keys().next().value!)
    }
    const row = (z & 31) + (visited ? 32 : 0),
      mask = 1 << (x & 31)
    if (bits![row] & mask) return false
    bits![row] |= mask
    return true
  }
  private get(k: number, t: number) {
    let tile = this.cells.get(k)
    if (!tile) {
      tile = blank(t)
      this.cells.set(k, tile)
      this.changes.add(k)
      if (this.mark(k, false)) this.area++
    }
    return tile
  }
  block(k: number, t: number, duration = 7, state: State = "Blocked") {
    const tile = this.get(k, t)
    if (!solid(tile.state)) this.changedOccupied.add(k)
    tile.state = state
    tile.until = t + duration
    tile.seen = t
    tile.clears = 0
    this.due.add(k)
    this.changes.add(k)
  }
  penalize(k: number, t: number) {
    const v = this.get(k, t)
    v.failed = Math.min(v.failed + 1, 8)
    this.changes.add(k)
  }
  update(o: Observation) {
    const { pose, t } = o
    this.changedOccupied.clear()
    for (const k of this.due) {
      const v = this.cells.get(k)
      if (!v || v.until <= t) {
        if (v) {
          v.state = v.visits ? "Explored" : "Free"
          v.until = 0
          v.risk *= 0.5
          this.changes.add(k)
        }
        this.due.delete(k)
      }
    }
    const hits = new Set<number>(),
      clear = new Set<number>()
    for (const b of o.scan) {
      const a = b.bearing + pose.yaw,
        dx = Math.sin(a),
        dz = Math.cos(a)
      const end = b.range - (b.hit ? 0.3 : 0)
      for (let d = 0.2; d < end; d += 0.49) clear.add(key(pose.x + dx * d, pose.z + dz * d))
      if (b.hit) hits.add(key(pose.x + dx * b.range, pose.z + dz * b.range))
    }
    for (const k of clear) {
      if (hits.has(k)) continue
      const v = this.get(k, t)
      v.seen = t
      if (v.state === "Occupied" && ++v.clears >= 3) {
        v.state = v.visits ? "Explored" : "Free"
        v.until = 0
        this.due.delete(k)
        this.changes.add(k)
      }
    }
    for (const k of hits) this.block(k, t, 26, "Occupied")
    for (const sample of o.samples) {
      const k = cell(sample),
        v = this.get(k, t)
      if (v.state === "Occupied" || v.state === "Blocked") continue
      const risk = Math.round(sample.risk * 5) / 5
      if (v.risk !== risk) {
        v.risk = risk
        this.changes.add(k)
      }
      if (risk >= 0.8) this.block(k, t, 15, "High risk")
    }
    const k = cell(pose),
      v = this.get(k, t)
    if (this.previous !== k) {
      this.previous = k
      v.visits++
      if (this.mark(k, true)) this.unique++
    }
    if (v.state !== "Explored") this.changes.add(k)
    v.state = "Explored"
    v.until = 0
    this.due.delete(k)
    if (o.impact)
      this.block(key(pose.x + Math.sin(pose.yaw) * 1.18, pose.z + Math.cos(pose.yaw) * 1.18), t, 6)
    if (this.cells.size > 10500) {
      for (const k of this.cells.keys())
        if (dist(point(k), pose) > 44) {
          this.cells.delete(k)
          this.due.delete(k)
          this.changes.add(k)
        }
    }
  }
  frontiers(p: Point, range = 24) {
    const list: number[] = []
    for (const [k, v] of this.cells) {
      if (solid(v.state) || dist(point(k), p) > range) continue
      if (adjacent.slice(0, 4).some((n) => !this.cells.has(k + n))) list.push(k)
    }
    return list
  }
  clearance(k: number) {
    let min = 4
    for (let x = -3; x <= 3; x++)
      for (let z = -3; z <= 3; z++)
        if (solid(this.cells.get(k + x + STRIDE * z)?.state)) min = Math.min(min, Math.sqrt(x * x + z * z))
    return min
  }
}

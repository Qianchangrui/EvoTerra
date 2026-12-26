import { chunkIndex, chunkKey } from "../core/config.ts"
import { angle, dist, toward, type Point } from "../core/math.ts"
import type { Simulation } from "../simulation/simulation"
import { generate, gap, type Obstacle } from "../world/generate.ts"
import { distanceTo, tolerance } from "./scoring.ts"
import { describe } from "./targets.ts"
import { PAD_RADIUS, type Plan, type Reference, type Station, type Target } from "./types.ts"

export const GRID = {
  spacing: 0.75,
  clearance: 1.4,
  maxSlopeRad: 0.55,
  margin: 18,
  maxSpan: 156,
  neighbors: 8,
} as const
type Node = { id: number; cost: number; f: number }
const first = (a: Node, b: Node) => a.f < b.f || (a.f === b.f && a.cost > b.cost)
class Open {
  list: Node[] = []
  push(n: Node) {
    let i = this.list.length
    while (i > 0) {
      const p = (i - 1) >> 1
      if (!first(n, this.list[p])) break
      this.list[i] = this.list[p]
      i = p
    }
    this.list[i] = n
  }
  pop() {
    const out = this.list[0],
      tail = this.list.pop()!
    if (this.list.length) {
      let i = 0
      while (2 * i + 1 < this.list.length) {
        let k = 2 * i + 1
        if (k + 1 < this.list.length && first(this.list[k + 1], this.list[k])) k++
        if (!first(this.list[k], tail)) break
        this.list[i] = this.list[k]
        i = k
      }
      this.list[i] = tail
    }
    return out
  }
}
const directions = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1],
]
export const safeGap = (p: Point, o: Obstacle) =>
  o.kind === "arch" ? Infinity : o.kind === "pine" ? dist(p, o) - o.w / 2 : gap(p, o)

// The referee can ask for neighboring chunks without changing the live stream,
// its generation counter, recipes or random state. Cached geometry is static.
// Current movers and temporary events are tested again at every decision.
export class WorldMap {
  private cache = new Map<string, Obstacle[]>()
  private changing: Obstacle[] = []
  constructor(private sim: Simulation) {
    this.refresh()
  }
  refresh() {
    this.changing = [...this.sim.stream.movers(), ...this.sim.events.objects]
  }
  private chunk(i: number, j: number) {
    const key = chunkKey(i, j)
    let items = this.cache.get(key)
    if (!items) {
      const live = this.sim.stream.chunks.get(key)
      const chunk = live ?? generate(this.sim.land, i, j, this.sim.stream.specs.get(key))
      items = chunk.obstacles.filter((o) => !o.motion)
      this.cache.set(key, items)
    }
    return items
  }
  clear(p: Point, r: number = GRID.clearance, maxSlope: number = GRID.maxSlopeRad) {
    if (this.sim.config.room && (Math.abs(p.x) > 14.7 - r || Math.abs(p.z) > 14.7 - r)) return false
    if (this.changing.some((o) => safeGap(p, o) < r)) return false
    for (let i = chunkIndex(p.x - r); i <= chunkIndex(p.x + r); i++)
      for (let j = chunkIndex(p.z - r); j <= chunkIndex(p.z + r); j++)
        if (this.chunk(i, j).some((o) => safeGap(p, o) < r)) return false
    return this.sim.land.slope(p.x, p.z) <= maxSlope
  }
  plan(goal: Target, via: Station | null): Reference {
    this.refresh()
    return shortest(this.sim.phy.pose(), goal, via, (p) => this.clear(p))
  }
}

// A* on (grid location, required waypoint visited). Re-anchoring the graph
// at the exact chassis position avoids charging a fictitious snap-to-grid leg.
export function shortest(
  start: Point,
  goal: Target,
  via: Station | null,
  clear: (p: Point) => boolean,
): Reference {
  let expanded = 0
  const fail = (blocked: Reference["blocked"]): Reference => ({
    points: [],
    distance: null,
    expanded,
    blocked,
    viaIndex: null,
  })
  const { spacing: h, margin, maxSpan } = GRID
  const points = via ? [start, goal, via] : [start, goal]
  const xs = points.map((p) => p.x - start.x),
    zs = points.map((p) => p.z - start.z)
  if (Math.max(...xs) - Math.min(...xs) > maxSpan || Math.max(...zs) - Math.min(...zs) > maxSpan)
    return fail("window")
  const sx = Math.ceil((margin - Math.min(...xs)) / h),
    sz = Math.ceil((margin - Math.min(...zs)) / h)
  const w = sx + 1 + Math.ceil((margin + Math.max(...xs)) / h),
    height = sz + 1 + Math.ceil((margin + Math.max(...zs)) / h)
  const count = w * height,
    states = via ? 2 * count : count
  const costs = new Float64Array(states).fill(Infinity)
  const parent = new Int32Array(states).fill(-1)
  const grid = new Int8Array(count)
  const xy = (id: number) => ({
    x: start.x + ((id % w) - sx) * h,
    z: start.z + (Math.floor((id % count) / w) - sz) * h,
  })
  const open = (id: number) => {
    if (!grid[id]) grid[id] = clear(xy(id)) ? 1 : -1
    return grid[id] > 0
  }
  const root = sx + sz * w
  if (!open(root)) return fail("start")
  const queue = new Open()
  const heuristic = (p: Point) => Math.max(0, distanceTo(p, goal) - tolerance(goal))
  const second = via ? Math.max(0, heuristic(via) - PAD_RADIUS) : 0
  function add(id: number, cost: number, from: number) {
    const p = xy(id)
    if (via && (from >= count || dist(p, via) <= PAD_RADIUS)) id += count
    if (cost >= costs[id] - 1e-10) return
    costs[id] = cost
    parent[id] = from
    const lower = via && id < count ? Math.max(0, dist(p, via) - PAD_RADIUS) + second : heuristic(p)
    queue.push({ id, cost, f: cost + lower })
  }
  add(root, 0, -1)
  while (queue.list.length) {
    const { id, cost } = queue.pop()
    if (cost > costs[id] + 1e-10) continue
    expanded++
    const cell = id % count,
      p = xy(cell)
    if ((!via || id >= count) && distanceTo(p, goal) <= tolerance(goal)) {
      const path: number[] = []
      for (let k = id; k >= 0; k = parent[k]) path.push(k)
      path.reverse()
      const viaIndex = via ? path.findIndex((i) => i >= count) : null
      return { points: path.map(xy), distance: cost, expanded, viaIndex }
    }
    const ix = cell % w,
      iz = Math.floor(cell / w)
    for (const [dx, dz] of directions) {
      if (ix + dx < 0 || iz + dz < 0 || ix + dx >= w || iz + dz >= height) continue
      const next = cell + dx + w * dz
      if (!open(next)) continue
      // Do not squeeze across a blocked orthogonal neighbor.
      if (dx && dz && (!open(cell + dx) || !open(cell + w * dz))) continue
      add(next, cost + h * (dx && dz ? Math.SQRT2 : 1), id)
    }
  }
  return fail("unreachable")
}

// Compress stair steps into human-scale turns. The instruction stays frozen
// even when the referee computes a different best path later in the episode.
export function directionsFor(ref: Reference, yaw: number, zh: boolean) {
  const path = ref.points
  if (path.length < 2) return ""
  const cuts = [0]
  function simplify(a: number, b: number, tol: number) {
    const left = path[a],
      right = path[b]
    let high = tol,
      k = -1
    for (let i = a + 1; i < b; i++) {
      const p = path[i],
        dx = right.x - left.x,
        dz = right.z - left.z
      const scale = Math.max(
        0,
        Math.min(1, ((p.x - left.x) * dx + (p.z - left.z) * dz) / (dx * dx + dz * dz || 1)),
      )
      const offset = Math.hypot(p.x - left.x - scale * dx, p.z - left.z - scale * dz)
      if (offset > high) {
        high = offset
        k = i
      }
    }
    if (k > 0) {
      simplify(a, k, tol)
      simplify(k, b, tol)
    } else if (a !== b) cuts.push(b)
  }
  const last = path.length - 1,
    mid = ref.viaIndex ?? last
  let precision = 1.05
  do {
    cuts.length = 1
    simplify(0, mid, precision)
    simplify(mid, last, precision)
    precision *= 1.4
  } while (cuts.length > 8)
  const segments: string[] = []
  for (let i = 1; i < cuts.length; i++) {
    const a = path[cuts[i - 1]],
      b = path[cuts[i]],
      heading = toward(a, b),
      delta = angle(heading - yaw)
    const degree = Math.round((Math.abs(delta) * 180) / Math.PI / 5) * 5
    const m = Math.max(1, Math.round(dist(a, b)))
    const turn =
      degree < 10
        ? zh
          ? "直行"
          : "go straight"
        : degree > 165
          ? zh
            ? "掉头后行驶"
            : "turn around and go"
          : zh
            ? `向${delta > 0 ? "左" : "右"}转约 ${degree}° 后行驶`
            : `turn ${delta > 0 ? "left" : "right"} about ${degree}° and go`
    segments.push(zh ? `${turn}约 ${m} 米` : `${turn} about ${m} m`)
    yaw = heading
  }
  return zh
    ? segments.join("，再") + "。"
    : segments.join(", then ").replace(/^./, (s) => s.toUpperCase()) + ". "
}
export function guidance(map: WorldMap, yaw: number, goal: Target | null, via: Station | null): Plan {
  const reference = goal ? map.plan(goal, via) : null
  const prompt = (zh: boolean) => {
    if (!goal) return ""
    const directions = reference ? directionsFor(reference, yaw, zh) : ""
    const finish = describe(goal, via, zh).replace("Drive forward and stop", "Stop")
    return directions + finish
  }
  return { reference, en: prompt(false), zh: prompt(true) }
}

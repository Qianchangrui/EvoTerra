import { adjacent, point, STRIDE, solid, type Grid } from "../mapping/grid"
import type { Profile } from "../learning/profiles"

type Entry = { v: number; a: number; b: number }
const less = (x: Entry, y: Entry) => x.a < y.a || (x.a === y.a && x.b < y.b)
class Queue {
  heap: Entry[] = []
  live = new Map<number, Entry>()
  set(v: number, a: number, b: number) {
    const e = { v, a, b },
      h = this.heap
    this.live.set(v, e)
    let i = h.length
    h.push(e)
    while (i) {
      const j = (i - 1) >> 1
      if (!less(e, h[j])) break
      h[i] = h[j]
      i = j
    }
    h[i] = e
  }
  remove(v: number) {
    this.live.delete(v)
  }
  first() {
    while (this.heap.length && this.live.get(this.heap[0].v) !== this.heap[0]) this.shift()
    return this.heap[0]
  }
  shift() {
    const h = this.heap,
      top = h[0],
      last = h.pop()!
    if (this.live.get(top.v) === top) this.live.delete(top.v)
    if (h.length) {
      let i = 0
      while (i * 2 + 1 < h.length) {
        let j = 2 * i + 1
        if (j + 1 < h.length && less(h[j + 1], h[j])) j++
        if (!less(h[j], last)) break
        h[i] = h[j]
        i = j
      }
      h[i] = last
    }
    return top
  }
}
function h(a: number, b: number) {
  const delta = point(a - b),
    x = Math.abs(delta.x),
    z = Math.abs(delta.z)
  return Math.max(x, z) + (Math.SQRT2 - 1) * Math.min(x, z)
}
const get = (map: Map<number, number>, v: number) => map.get(v) ?? Infinity
const EPS = 1e-9
const same = (a: number, b: number) => a === b || Math.abs(a - b) < EPS

// Only sensed cells participate. Cost inflation accounts for the turn envelope.
// Diagonal motion requires both orthogonal neighbors to avoid clipping corners.
export class Costs {
  weights = new Map<number, number>()
  oldStart?: number
  update(grid: Grid, start: number, p: Profile) {
    const affected = new Set<number>(),
      changed: number[] = []
    if (this.oldStart !== undefined) affected.add(this.oldStart)
    affected.add(start)
    for (const k of grid.changes)
      for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) affected.add(k + x + z * STRIDE)
    grid.changes.clear()
    for (const k of affected) {
      const v = grid.cells.get(k)
      let cost = Infinity
      if (v && !solid(v.state)) {
        const c = grid.clearance(k)
        if (c >= p.inflation) cost = 1 + p.terrain * v.risk + p.safety * Math.max(0, 3 - c) + 0.3 * v.failed
      }
      if (k === start) cost = 1
      if (cost !== get(this.weights, k)) {
        changed.push(k)
        if (isFinite(cost)) this.weights.set(k, cost)
        else this.weights.delete(k)
      }
    }
    this.oldStart = start
    return changed
  }
  cost(a: number, b: number) {
    const d = b - a,
      c = (get(this.weights, a) + get(this.weights, b)) * 0.5
    if (Math.abs(d) === 1 || Math.abs(d) === STRIDE) return c
    if (!Number.isFinite(c)) return Infinity
    const z = Math.sign(d) * STRIDE
    return this.weights.has(a + z) && this.weights.has(b - z) ? Math.SQRT2 * c : Infinity
  }
}
export type Plan = { path: number[]; expanded: number; reused: boolean; cost: number }
function empty(expanded = 0, reused = false): Plan {
  return { path: [], expanded, reused, cost: Infinity }
}

export function aStar(costs: Costs, start: number, goal: number): Plan {
  const open = new Queue(),
    g = new Map([[start, 0]]),
    parents = new Map<number, number>()
  open.set(start, h(start, goal), 0)
  let expanded = 0
  while (open.first()) {
    const v = open.shift().v
    expanded++
    if (v === goal) {
      const path = [v]
      while (path[0] !== start) path.unshift(parents.get(path[0])!)
      return { path, expanded, reused: false, cost: get(g, v) }
    }
    for (const step of adjacent) {
      const w = v + step,
        c = get(g, v) + costs.cost(v, w)
      if (c < get(g, w)) {
        g.set(w, c)
        parents.set(w, v)
        open.set(w, c + h(w, goal), -c)
      }
    }
  }
  return empty(expanded)
}

// Koenig & Likhachev, D* Lite. Search backward from the goal. rhs is the
// one-step lookahead. Only locally inconsistent vertices belong in the queue.
export class DStarLite {
  private g = new Map<number, number>()
  private rhs = new Map<number, number>()
  private queue = new Queue()
  private km = 0
  private start = 0
  goal?: number
  constructor(readonly graph: Costs) {}
  private priority(v: number) {
    const b = Math.min(get(this.g, v), get(this.rhs, v))
    return { v, a: b + h(this.start, v) + this.km, b }
  }
  private enqueue(v: number) {
    const { a, b } = this.priority(v)
    this.queue.set(v, a, b)
  }
  private best(v: number) {
    let cost = Infinity,
      next = v
    for (const d of adjacent) {
      const w = v + d,
        c = this.graph.cost(v, w) + get(this.g, w)
      if (c < cost) {
        cost = c
        next = w
      }
    }
    return { cost, next }
  }
  private update(v: number) {
    if (v !== this.goal) {
      const { cost } = this.best(v)
      if (isFinite(cost)) this.rhs.set(v, cost)
      else this.rhs.delete(v)
    }
    this.queue.remove(v)
    if (!same(get(this.rhs, v), get(this.g, v))) this.enqueue(v)
  }
  plan(start: number, goal: number, changed: number[]): Plan {
    const reused = this.goal === goal
    if (!reused) {
      this.start = start
      this.goal = goal
      this.km = 0
      this.g.clear()
      this.rhs.clear()
      this.queue = new Queue()
      this.rhs.set(goal, 0)
      this.enqueue(goal)
    } else {
      this.km += h(this.start, start)
      this.start = start
      const dirty = new Set<number>()
      for (const v of changed) {
        dirty.add(v)
        for (const d of adjacent) dirty.add(v + d)
      }
      for (const v of dirty) this.update(v)
    }
    let expanded = 0
    while (
      this.queue.first() &&
      (less(this.queue.first(), this.priority(start)) || !same(get(this.rhs, start), get(this.g, start)))
    ) {
      const old = this.queue.shift(),
        v = old.v
      if (less(old, this.priority(v))) {
        this.enqueue(v)
        continue
      }
      expanded++
      if (get(this.g, v) > get(this.rhs, v)) this.g.set(v, get(this.rhs, v))
      else {
        this.g.delete(v)
        this.update(v)
      }
      for (const d of adjacent) this.update(v + d)
    }
    if (!isFinite(get(this.g, start))) return empty(expanded, reused)
    const path = [start]
    let v = start
    while (v !== goal) {
      const { next } = this.best(v)
      if (next === v || path.includes(next)) return empty(expanded, reused)
      path.push(next)
      v = next
    }
    return { path, expanded, reused, cost: get(this.g, start) }
  }
}

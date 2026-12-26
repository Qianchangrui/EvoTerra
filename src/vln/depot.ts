import { dist, rng, type Point } from "../core/math.ts"
import { CLEARANCE, type Layout, type Suite, type Task } from "./protocol.ts"

export const palette = {
  blue: [35, 123, 249],
  orange: [255, 103, 25],
  green: [39, 216, 99],
  purple: [186, 66, 235],
  yellow: [255, 220, 21],
} as const
export type Color = keyof typeof palette
type Kind = "wall" | "door" | "gate" | "post" | "rack" | "box"
export type Solid = {
  x: number
  z: number
  w: number
  d: number
  low: number
  high: number
  kind: Kind
  color?: Color
}
export type Depot = { solids: Solid[]; doors: Solid[]; gates: Solid[] }
export const labels: Record<Layout, string> = {
  open: "Open floor",
  shelves: "Shelf aisle",
  gates: "Gate sequence",
}
const layouts: Layout[] = ["open", "shelves", "gates"]
// A scene has two instructions but one fixed rendering, start and collision world.
const development = [31007, 31019, 31033, 31051, 31069, 31081]
const evaluation = [72019, 72031, 72053, 72073, 72089, 72101, 72109, 72133, 72161, 72173, 72197, 72221]
const wording = [92009, 92033, 92051, 92077, 92083, 92107]
export { suiteSize } from "./protocol.ts"

export function buildDepot(layout: Layout, seed: number): Depot {
  const random = rng(seed)
  const colors = Object.keys(palette) as Color[]
  for (let i = colors.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[colors[i], colors[j]] = [colors[j], colors[i]]
  }
  const solids: Solid[] = [],
    doors: Solid[] = [],
    gates: Solid[] = []
  function add(kind: Kind, x: number, z: number, w: number, d: number, high: number, color?: Color, low = 0) {
    const solid = { kind, x, z, w, d, low, high, color }
    solids.push(solid)
    return solid
  }
  const side = 14
  for (const sign of [-1, 1]) {
    add("wall", side * sign, 0, 0.5, 28, 5.6)
    add("wall", 0, side * sign, 28, 0.5, 5.6)
    add("rack", 12.9 * sign, 6.5, 1.5, 6, 3.5)
    add("rack", 12.9 * sign, -6.8, 1.5, 5.5, 3.5)
    add("box", 11.4 * sign, 7 + random(), 1.3, 1.5, 1 + random())
  }
  const spacing = 7.5 + random() * 0.8
  for (const i of [-1, 0, 1]) {
    const x = i * spacing
    doors.push(add("door", x, -12.6, 4.2, 0.4, 3.6, colors[i + 1]))
    add("wall", x, -13.2, 5, 0.7, 4.2)
  }
  if (layout === "shelves") {
    const shift = (random() - 0.5) * 2.6
    add("rack", shift, 0, 5.3 + random() * 1.4, 2.2, 3.45)
    add("box", shift + 0.45, 1.65, 1.6, 1.1, 1.25)
  }
  if (layout === "gates") {
    const offset = (random() - 0.5) * 1.6
    add("wall", offset, 0, 5.6, 1, 3.95)
    for (const i of [-1, 1]) {
      const outer = offset + i * 9.2
      const edge = i * 14
      add("wall", (edge + outer) / 2, 0, Math.abs(edge - outer), 1, 3.95)
      for (const k of [2.8, 9.2]) add("post", offset + i * k, 0, 0.34, 1.14, 3.65)
      gates.push(add("gate", offset + i * 6, 0, 6.4, 1.15, 3.66, colors[i < 0 ? 3 : 4], 3.14))
    }
  }
  return { solids, doors, gates }
}

type Rect = { x0: number; x1: number; z0: number; z1: number }
export function footprints(depot: Depot) {
  return depot.solids
    .filter((b) => b.low === 0)
    .map((b) => ({
      x0: b.x - b.w / 2 - CLEARANCE,
      x1: b.x + b.w / 2 + CLEARANCE,
      z0: b.z - b.d / 2 - CLEARANCE,
      z1: b.z + b.d / 2 + CLEARANCE,
    }))
}

// The open rectangle interior is forbidden. A tangent segment along an inflated edge is valid.
export function visible(a: Point, b: Point, boxes: Rect[]) {
  for (const box of boxes) {
    let from = 0,
      to = 1
    for (const axis of ["x", "z"] as const) {
      const u = a[axis],
        d = b[axis] - u
      const min = (axis === "x" ? box.x0 : box.z0) + 1e-8,
        max = (axis === "x" ? box.x1 : box.z1) - 1e-8
      if (Math.abs(d) < 1e-10) {
        if (u <= min || u >= max) {
          to = -1
          break
        }
      } else {
        const t0 = (min - u) / d,
          t1 = (max - u) / d
        from = Math.max(from, Math.min(t0, t1))
        to = Math.min(to, Math.max(t0, t1))
      }
    }
    if (to > from) return false
  }
  return true
}

// Verifier only. Dijkstra on visibility edges of the inflated floor plan.
export function shortestPath(depot: Depot, start: Point, goal: Point) {
  const boxes = footprints(depot)
  const corners = boxes.flatMap((b) => [b.x0, b.x1].flatMap((x) => [b.z0, b.z1].map((z) => ({ x, z }))))
  const nodes = [
    { x: start.x, z: start.z },
    goal,
    ...corners.filter((p) => Math.abs(p.x) < 12.36 && Math.abs(p.z) < 12.36 && visible(p, p, boxes)),
  ]
  if (!visible(start, start, boxes) || !visible(goal, goal, boxes))
    throw Error("Unreachable reference endpoint")
  const costs = nodes.map(() => Infinity),
    parent = nodes.map(() => -1),
    done = nodes.map(() => false)
  costs[0] = 0
  for (;;) {
    let u = -1
    for (let j = 0; j < nodes.length; j++)
      if (!done[j] && isFinite(costs[j]) && (u < 0 || costs[j] < costs[u])) u = j
    if (u < 0) throw Error("No reference route")
    if (u === 1) break
    done[u] = true
    for (let j = 0; j < nodes.length; j++) {
      if (done[j]) continue
      const cost = costs[u] + dist(nodes[u], nodes[j])
      if (cost < costs[j] && visible(nodes[u], nodes[j], boxes)) {
        costs[j] = cost
        parent[j] = u
      }
    }
  }
  const points: Point[] = []
  for (let j = 1; j >= 0; j = parent[j]) points.unshift(nodes[j])
  return { points, length: costs[1] }
}

export function tasks(suite: Suite): Task[] {
  if (suite === "custom") return []
  const seeds =
    suite === "quick"
      ? development.slice(0, 3)
      : suite === "development"
        ? development
        : suite === "wording"
          ? wording
          : evaluation
  return seeds.flatMap((seed, index) => {
    const layout = layouts[index % 3],
      depot = buildDepot(layout, seed),
      random = rng(seed + 85)
    const start = {
      x: (random() - 0.5) * 3,
      z: 9.7 + random(),
      y: 0.7,
      yaw: Math.PI + (random() - 0.5) * 0.34,
    }
    const order = random() < 0.5 ? [0, 1] : [1, 0]
    const choices =
      layout === "gates"
        ? [1, 1]
        : layout === "shelves"
          ? [1, random() < 0.5 ? 0 : 2]
          : [
              [0, 2],
              [0, 1],
              [1, 2],
            ][Math.floor(random() * 3)]
    return order.map((option, slot) => {
      const side = suite === "wording" ? Number(index >= 3) : option
      const indexOfDoor = suite === "wording" ? (layout === "open" ? 2 * side : 1) : choices[side]
      const door = depot.doors[indexOfDoor]
      const portal = layout === "gates" ? depot.gates[side] : null
      const bay = door.color,
        gate = portal?.x ?? null
      const named = portal
        ? index % 2
          ? `Use the ${portal.color} gate first. Park in front of the ${bay} loading door.`
          : `Drive through the ${portal.color} gate, then stop at the ${bay} door.`
        : index % 2
          ? `Park in front of the ${bay} loading door.`
          : `Go to the ${bay} door and stop in front of it.`
      // For wording probes only the text changes. Counterbalance which phrasing runs first.
      const neighbor = indexOfDoor === 1 ? 2 * side : 1
      const direction = indexOfDoor < neighbor ? "left" : "right"
      const relative = portal
        ? `Facing forward at the start, use the ${side === 0 ? "left" : "right"} gate first. Stop at the ${bay} door.`
        : `Facing the far wall, park at the door immediately to the ${direction} of the ${depot.doors[neighbor].color} door.`
      const phrase = slot === index % 2 ? ("relative" as const) : ("named" as const)
      const instruction = suite === "wording" && phrase === "relative" ? relative : named
      const goal = { x: door.x, z: -10 }
      const shortest = shortestPath(depot, start, goal)
      const reference =
        gate === null
          ? shortest.points
          : [
              ...shortestPath(depot, start, { x: gate, z: 2 }).points,
              ...shortestPath(depot, { x: gate, z: -2 }, goal).points,
            ]
      return {
        id: `D${seed}-${slot + 1}`,
        seed,
        layout,
        instruction,
        start,
        goal,
        gate,
        reference,
        shortest: shortest.length,
        ...(suite === "wording" ? { phrase } : {}),
      }
    })
  })
}

// User-written commands on any generated depot. The scene, start, route and scoring are the same
// as in the built-in suites. Only the instruction text and the chosen door and gate are the user's.
export type CustomDepotSpec = {
  id?: string
  seed: number
  layout: Layout
  doorIndex?: 0 | 1 | 2
  gateIndex?: 0 | 1 | null
  instruction: string
}
export const MAX_CUSTOM_TASKS = 64
export function buildCustomDepotTasks(specs: unknown): Task[] {
  if (!Array.isArray(specs) || specs.length < 1 || specs.length > MAX_CUSTOM_TASKS)
    throw Error("Write between 1 and " + MAX_CUSTOM_TASKS + " custom commands.")
  const ids = new Set<string>()
  const seedLayout = new Map<number, string>()
  return specs.map((raw: Partial<CustomDepotSpec>, n) => {
    const { seed, layout, instruction } = raw
    if (!Number.isInteger(seed) || Math.abs(seed!) > 2147483647) throw Error("Command " + (n + 1) + ": invalid seed.")
    if (!layouts.includes(layout as Layout)) throw Error("Command " + (n + 1) + ": invalid layout.")
    if (typeof instruction !== "string" || !instruction.trim() || instruction.length > 400 || /[\x00-\x1f]/.test(instruction))
      throw Error("Command " + (n + 1) + ": use 1 to 400 characters of text.")
    const doorIndex = raw.doorIndex ?? 1
    if (![0, 1, 2].includes(doorIndex)) throw Error("Command " + (n + 1) + ": invalid door.")
    const side = layout === "gates" ? (raw.gateIndex ?? 0) : null
    if (layout === "gates" ? side !== 0 && side !== 1 : raw.gateIndex !== undefined && raw.gateIndex !== null)
      throw Error("Command " + (n + 1) + ": gates apply only to the gate layout.")
    const id = raw.id ?? `C${seed}-${n + 1}`
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || ids.has(id)) throw Error("Command " + (n + 1) + ": invalid or duplicate id.")
    ids.add(id)
    // Both policies must see the same first image. One seed is one scene.
    if ((seedLayout.get(seed!) ?? layout) !== layout)
      throw Error("Command " + (n + 1) + ": seed " + seed + " already uses another layout.")
    seedLayout.set(seed!, layout as string)
    const depot = buildDepot(layout as Layout, seed!),
      random = rng(seed! + 85)
    const start = {
      x: (random() - 0.5) * 3,
      z: 9.7 + random(),
      y: 0.7,
      yaw: Math.PI + (random() - 0.5) * 0.34,
    }
    const door = depot.doors[doorIndex]
    const portal = side === null ? null : depot.gates[side]
    const gate = portal?.x ?? null
    const goal = { x: door.x, z: -10 }
    const shortest = shortestPath(depot, start, goal)
    const reference =
      gate === null
        ? shortest.points
        : [
            ...shortestPath(depot, start, { x: gate, z: 2 }).points,
            ...shortestPath(depot, { x: gate, z: -2 }, goal).points,
          ]
    return {
      id,
      seed: seed!,
      layout: layout as Layout,
      instruction: instruction.trim(),
      start,
      goal,
      gate,
      reference,
      shortest: shortest.length,
    }
  })
}
// Inverse of the builder. A saved run is checked by rebuilding every task from this description.
export function specFromTask(task: Task): CustomDepotSpec {
  const depot = buildDepot(task.layout, task.seed)
  const doorIndex = depot.doors.findIndex((d) => d.x === task.goal.x)
  const gateIndex = task.gate === null ? null : depot.gates.findIndex((g) => g.x === task.gate)
  if (doorIndex < 0 || gateIndex === -1) throw Error("Custom task does not match its depot.")
  return {
    id: task.id,
    seed: task.seed,
    layout: task.layout,
    doorIndex: doorIndex as 0 | 1 | 2,
    gateIndex: gateIndex as 0 | 1 | null,
    instruction: task.instruction,
  }
}

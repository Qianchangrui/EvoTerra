import { beforeAll, expect, test } from "vitest"
import { defaults, BIOMES } from "../src/core/config"
import { angle, dist, toward } from "../src/core/math"
import { Simulation } from "../src/simulation/simulation"
import { initPhysics } from "../src/physics/engine"
import { originFor, WorldDrive, stations } from "../src/field/drive"
import { shortest, GRID, WorldMap } from "../src/field/planner"
import { distanceTo, grade } from "../src/field/scoring"
import { goalInstruction } from "../src/field/targets"
import { validateMission } from "../src/field/contract"
import { parseAction } from "../src/vln/protocol"
import { laser } from "../src/sensors/suite"
import type { Station, WorldSetup } from "../src/field/types"

beforeAll(() => initPhysics())
const pad = (x: number, z: number): Station => ({ id: "pad-blue", kind: "pad", color: "blue", yaw: 0, x, z })
const standby = () => {
  const s = new Simulation({ ...defaults })
  s.advance()
  return s
}
const setup = (options: Partial<WorldSetup> = {}) => {
  const s = standby()
  try {
    return originFor(s, { source: "new", seed: 42, ...options })
  } finally {
    s.close()
  }
}
test("station requests describe an object and stopping rule without a metric route", () => {
  const blue = pad(5, 4),
    via: Station = { ...pad(0, 1), id: "pad-green", color: "green" }
  expect(goalInstruction(blue, null, true)).toBe("找到这个蓝色板子")
  expect(goalInstruction(blue, null, false)).toBe("Find the blue sign.")
  expect(goalInstruction(blue, null, true, true)).toBe("找到蓝色板子，停在它前面的圈里。")
  expect(goalInstruction(blue, via, false)).toMatch(/green sign.*blue sign.*circle/)
  expect(goalInstruction(blue, via, true)).toMatch(/绿色板子.*蓝色板子/)
  expect(goalInstruction(null, null, false)).toBe("")
  for (const zh of [false, true]) {
    const text = goalInstruction(blue, null, zh)
    expect(text).toEqual(goalInstruction({ ...blue, x: -25, z: 31, yaw: 2 }, null, zh))
    expect(text).not.toMatch(/[0-9°米]|left|right|straight|直行|向左|向右/)
  }
})
test("out-of-view placements preserve the start and keep every sign beyond the optical field", () => {
  for (const seed of [42, 43]) {
    const start = setup({ seed, far: true, outOfView: true })
    const pose = start.snapshot.body.pose
    expect(pose).toEqual(setup({ seed, far: true }).snapshot.body.pose)
    const signs = stations(start)
    expect(signs.map((g) => g.color)).toContain("blue")
    for (const g of signs) {
      expect(Math.abs(angle(toward(pose, g) - pose.yaw))).toBeGreaterThan(1.3)
      expect(dist(g, pose)).toBeGreaterThan(27)
    }
    const g = signs[0]
    const correct = {
      goal: g,
      via: null,
      steps: 100,
      prompt: "goal" as const,
      instruction: goalInstruction(g, null, true),
    }
    expect(() => validateMission(start, correct)).not.toThrow()
    expect(() =>
      validateMission(start, { ...correct, instruction: goalInstruction(g, null, true, true) }),
    ).not.toThrow()
    expect(() => validateMission(start, { ...correct, instruction: "直行 5 米。" })).toThrow(/goal-only/)
    expect(() =>
      validateMission(start, { ...correct, prompt: "custom", instruction: "找一下蓝牌。" }),
    ).not.toThrow()
  }
})
test("A* ends inside the acceptance disk and never cuts a corner", () => {
  const goal = pad(9, 0),
    origin = { x: 0, z: 0 }
  const direct = shortest(origin, goal, null, () => true)
  expect(direct.distance).toBeCloseTo(7.5, 9)
  const blocked = shortest(origin, goal, null, (p) => p.x !== 0.75 || Math.abs(p.z) > 1.5)
  expect(blocked.points[1].x).toBe(0)
  expect(blocked.distance!).toBeGreaterThan(direct.distance!)
  expect(blocked.points.slice(1).reduce((a, p, i) => a + dist(p, blocked.points[i]), 0)).toBeCloseTo(
    blocked.distance!,
    9,
  )
  expect(shortest(origin, goal, null, (p) => p.x === 0 && p.z === 0).blocked).toBe("unreachable")
  expect(shortest(origin, goal, null, () => false).blocked).toBe("start")
  expect(shortest(origin, pad(1000, 1), null, () => true).blocked).toBe("window")
})
test("the ordered waypoint state is part of the shortest-path search", () => {
  const r = shortest({ x: 0, z: 0 }, pad(9, 0), pad(-6, 0), () => true)
  expect(r.distance).toBeCloseTo(16.5, 8)
  expect(r.points[r.viaIndex!].x).toBe(-4.5)
})
test("A* agrees with independent Dijkstra searches on 40 blocked grids with and without waypoints", () => {
  // Dijkstra uses explicit integer coordinates, a sorted queue and the
  // full state (including the required visit). It shares no A* code.
  const h = 0.75,
    toPoint = (x: number, z: number) => ({ x: x * h, z: z * h })
  const start = toPoint(0, 0),
    goal = pad(3.75, 3),
    via = pad(-3, 2.25)
  for (let seed = 0; seed < 40; seed++) {
    let state = seed + 18
    const banned = new Set<string>()
    for (let x = -6; x <= 6; x++)
      for (let z = -6; z <= 6; z++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        if (state / 2 ** 32 < (seed % 5) * 0.125 && (x || z)) banned.add([x, z].join())
      }
    const clear = (x: number, z: number) => Math.abs(x) <= 6 && Math.abs(z) <= 6 && !banned.has([x, z].join())
    const pending = [{ x: 0, z: 0, via: seed % 2 === 0, d: 0 }]
    const done = new Set<string>()
    let expected: number | null = null
    while (pending.length) {
      pending.sort((a, b) => b.d - a.d)
      const { x, z, via: seen, d } = pending.pop()!
      const key = [x, z, seen].join()
      if (done.has(key)) continue
      done.add(key)
      if (seen && dist(toPoint(x, z), goal) <= 1.65) {
        expected = d
        break
      }
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++) {
          if (!(i || j) || !clear(x + i, z) || !clear(x, z + j) || !clear(x + i, z + j)) continue
          pending.push({
            x: x + i,
            z: z + j,
            via: seen || dist(toPoint(x + i, z + j), via) <= 1.65,
            d: d + h * Math.hypot(i, j),
          })
        }
    }
    const actual = shortest(start, goal, seed % 2 ? via : null, (p) => clear(p.x / h, p.z / h))
    if (expected === null) expect(actual.distance).toBeNull()
    else expect(actual.distance).toBeCloseTo(expected, 9)
  }
})
test("landmarks use the nearest physical edge, including diagonal approaches and round trunks", () => {
  const building = {
    kind: "landmark",
    id: "house",
    x: 2,
    z: -4,
    object: "tower",
    w: 8,
    d: 6,
    side: "left",
  } as const
  expect(distanceTo({ x: 7, z: -4 }, building)).toBe(1)
  expect(distanceTo({ x: 9, z: -11 }, building)).toBe(5)
  expect(distanceTo({ x: 5, z: 0 }, { ...building, object: "pine", w: 2 })).toBe(4)
})
test("the room has solid partitions and a route through a doorway", () => {
  const start = setup({ room: true }),
    world = new WorldDrive(start)
  try {
    const s = world.sim
    expect(s.config.events).toBe(false)
    expect(s.land.height(12, 12)).toBe(0)
    expect(world.map.clear({ x: 12, z: -5.5 })).toBe(false)
    expect(stations(start).length).toBeGreaterThanOrEqual(2)
    const goal = stations(start)[0]
    const plan = world.preview(goal, null)
    expect(plan.reference!.distance).toBeGreaterThan(3)
    expect(plan.zh).toContain("米")
    expect(plan.en).toContain(goal.color)
    expect(plan.reference!.points.every((p) => world.map.clear(p))).toBe(true)
    expect(s.objects.filter((o) => o.id.startsWith("room/")).length).toBeGreaterThan(12)
    const scan = laser(s.phy, s.t, s.obs!.surface, s.events.weather)
    expect(scan.lidar).toHaveLength(108)
    expect(scan.lidar.some((v) => v < 10)).toBe(true)
  } finally {
    world.close()
  }
})
test("cross-chunk planning leaves the exploration stream and RNG state intact", () => {
  const base = standby()
  try {
    const state = base.snapshot(),
      origin = originFor(base, { source: "current", far: true })
    expect(stations(origin).length).toBe(3)
    for (const p of stations(origin)) expect(dist(p, base.phy.pose())).toBeGreaterThan(27)
    expect(base.snapshot()).toEqual(state)
    const d = new WorldDrive(origin)
    try {
      const stream = d.sim.stream.save()
      const plan = d.preview(stations(origin)[0], null)
      expect(plan.reference!.distance).toBeGreaterThan(26)
      expect(d.sim.stream.save()).toEqual(stream)
      expect(d.sim.config.learning || d.sim.config.adaptive).toBe(false)
    } finally {
      d.close()
    }
  } finally {
    base.close()
  }
})
test("dynamic obstructions are included on the next reference, recovery after removal", () => {
  const initial = setup({ room: true }),
    w = new WorldDrive(initial)
  try {
    const map = new WorldMap(w.sim),
      target = pad(0, -10)
    const before = map.plan(target, null)
    const o = { x: 0, y: 0, z: -5, w: 3, d: 1, h: 1, kind: "crate" as const, style: 0, id: "test-closure" }
    w.sim.events.objects.push(o)
    const changed = map.plan(target, null)
    expect(changed.distance!).toBeGreaterThan(before.distance!)
    expect(changed.points.every((p) => map.clear(p))).toBe(true)
    w.sim.events.objects.pop()
    expect(map.plan(target, null)).toEqual(before)
  } finally {
    w.close()
  }
})
test("all original biomes accept policy commands, pause between calls and bypass the explorer", () => {
  for (const biome of BIOMES) {
    const start = setup({ biome }),
      goal = stations(start)[0]
    expect(goal, biome).toBeTruthy()
    const m = { goal, via: null, instruction: "Find blue.", steps: 13 }
    const world = new WorldDrive(start, m)
    try {
      const p = world.sim.phy.pose()
      expect(world.sim.config.biome).toBe(biome)
      expect(world.phase).toBe("thinking")
      expect(() => world.advance()).toThrow()
      expect(() => world.command(1, parseAction("STOP"))).toThrow()
      for (let i = 0; i < 8; i++) {
        world.command(i, parseAction(i === 7 ? "STOP" : "MOVE_FORWARD"))
        while (world.moving) world.advance()
      }
      const trip = world.complete()
      expect(trip.reason).toBe("stop")
      expect(trip.steps).toHaveLength(8)
      expect(trip.elapsed).toBe(5)
      expect(trip.steps[0].track).toHaveLength(30)
      expect(trip.steps.at(-1)!.track).toHaveLength(90)
      expect(world.sim.pilot.mode).toBe("VLN")
      expect(world.sim.obs!.scan).toEqual([])
      expect(dist(p, trip.final)).toBeGreaterThan(3)
      const g = grade(m, trip)
      expect(g.shortest).toBeGreaterThan(GRID.spacing)
      expect(g.replans).toBe(7)
      expect(g.ndtw).toBeGreaterThan(0)
      expect(g.spl).toBeGreaterThanOrEqual(0)
      expect(grade({ ...m, goal: null }, trip).success).toBe(null)
    } finally {
      world.close()
    }
  }
}, 30000)
test("a physical rollover interrupts the active action and is graded as a failure", () => {
  const start = setup({ volatile: true })
  const m = { goal: stations(start)[0], via: null, instruction: "Drive to blue.", steps: 3 }
  const d = new WorldDrive(start, m)
  try {
    d.command(0, parseAction("MOVE_FORWARD"))
    d.sim.phy.body.setRotation({ x: 1, y: 0, z: 0, w: 0 }, true)
    d.advance()
    const trip = d.complete()
    expect(trip.reason).toBe("rollover")
    expect(trip.steps[0].ticks).toBeLessThan(30)
    expect(grade(m, trip)).toMatchObject({ outcome: "rollover", success: false, spl: 0 })
  } finally {
    d.close()
  }
})
test("volatile jobs share a real timed schedule and the candidate endpoint can seed another task", () => {
  const start = setup({ volatile: true })
  const m = { goal: stations(start)[0], via: null, instruction: "Drive forward.", steps: 13 }
  const run = () => {
    const d = new WorldDrive(start, m)
    try {
      for (let i = 0; i < m.steps; i++) {
        d.command(i, parseAction(i < 4 ? "MOVE_FORWARD" : "WAIT"))
        while (d.moving) d.advance()
      }
      const trip = d.complete()
      expect(d.sim.events.serial).toBeGreaterThan(0)
      expect(d.sim.events.weather).not.toBe("Clear")
      expect(trip.reason).toBe("budget")
      expect(grade(m, trip).success).toBe(false)
      const next = originFor(d.sim, { source: "endpoint" })
      expect(next.snapshot.body.pose).toEqual(trip.final)
      expect(next.snapshot.events).toEqual(d.sim.events.save())
      return trip
    } finally {
      d.close()
    }
  }
  expect(run()).toEqual(run())
}, 15000)

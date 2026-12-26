import { afterAll, beforeAll, expect, test } from "vitest"
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"
import { dist } from "../src/core/math"
import { initPhysics } from "../src/physics/engine"
import { Simulation } from "../src/simulation/simulation"
import { selectExit, driveExit, sideOpening, sideReach } from "../src/navigation/escape"
import { fresh, summary } from "../src/experiments/stats"
import { reviewRecoveries } from "../src/experiments/recovery"
import { RunHistory } from "../scripts/history"
import { csv } from "../src/experiments/export"
import type { Replay } from "../src/curriculum/failures"
import type { Adjustment } from "../src/curriculum/engine"

beforeAll(initPhysics)
const runs: Simulation[] = []
afterAll(() => runs.forEach((s) => s.close()))
function make() {
  const sim = new Simulation()
  runs.push(sim)
  return sim
}

test("an exit requires known ground and current scan clearance and preserves braking", () => {
  const s = make()
  s.advance()
  const o = s.obs!
  const exit = selectExit(o, s.pilot.grid, 7)
  expect(exit).toBeDefined()
  expect(selectExit(o, s.pilot.grid, 1)).toBeUndefined()
  const blocked = { ...o, scan: o.scan.map((b) => ({ ...b, range: 1.24, hit: true })) }
  expect(selectExit(blocked, s.pilot.grid, 7)).toBeUndefined()
  expect(driveExit(blocked, exit!).speed).toBe(0)
  s.pilot.grid.cells.clear()
  expect(selectExit(o, s.pilot.grid, 7)).toBeUndefined()
})
test("a recorded two-boulder stall is cleared by driving an observed rear exit", () => {
  const checkpoint = JSON.parse(
    gunzipSync(readFileSync("experiments/evidence/pinned.json.gz")).toString("utf8"),
  )
  const s = new Simulation({}, checkpoint)
  runs.push(s)
  const from = s.phy.pose(),
    { goals, rollovers, area, failures } = s.metrics
  s.run(110)
  const actions = s.stats.memory.filter((f) => f.id > failures).map((f) => f.action)
  expect(actions).toContain("Align rear with sensed exit and reverse")
  expect(s.metrics.rollovers).toBe(rollovers)
  expect(s.metrics.goals).toBeGreaterThan(goals)
  expect(s.metrics.area).toBeGreaterThan(area + 25)
  expect(dist(from, s.phy.pose())).toBeGreaterThan(5)
}, 20000)
test("transverse recovery uses steering and wheel contact to leave the recorded log trap", () => {
  const s = new Simulation(
    {},
    JSON.parse(gunzipSync(readFileSync("experiments/evidence/forest.json.gz")).toString("utf8")),
  )
  runs.push(s)
  const before = s.metrics,
    start = s.phy.pose()
  const o = s.obs!
  expect(sideOpening(o)).toBe(1)
  expect(sideReach({ ...o, scan: o.scan.filter((b) => b.bearing < 0) }, 1)).toBe(0)
  let angle = 0,
    displacement = 0
  for (let i = 0; i < 300; i++) {
    const prev = s.phy.pose(),
      last = s.phy.wheels[0].steering ?? 0
    s.advance()
    const current = s.phy.wheels[0].steering!
    expect(Math.abs(current - last)).toBeLessThanOrEqual(0.125001)
    expect(dist(s.phy.pose(), prev)).toBeLessThan(0.6)
    angle = Math.max(angle, current)
    if (current > 1.5) displacement = Math.max(displacement, dist(start, s.phy.pose()))
  }
  expect(angle).toBeCloseTo(Math.PI / 2, 5)
  expect(displacement).toBeGreaterThan(1.8)
  expect(s.phy.wheels[0].steering).toBe(0)
  expect(s.metrics.goals).toBeGreaterThan(before.goals)
  expect(s.metrics.rollovers).toBe(before.rollovers)
  expect(s.metrics.area).toBeGreaterThan(before.area + 25)
}, 20000)
test("maneuver completion and exploration after 30 s have separate denominators", () => {
  const s = fresh()
  s.recoveries = 3
  s.escaped = 3
  s.audit.queue = [
    { id: 1, at: 0, x: 0, z: 0, area: 100 },
    { id: 2, at: 1, x: 0, z: 0, area: 100 },
    { id: 3, at: 2, x: 0, z: 0, area: 130 },
  ]
  const metrics = () => summary(s, 32, 132, 45, 2)
  reviewRecoveries(s, 29.9, { x: 16, z: 20 }, 128)
  expect(metrics().sustainedRecovery).toBeNull()
  reviewRecoveries(s, 30, { x: 1, z: 2 }, 130)
  reviewRecoveries(s, 31, { x: 3, z: 4 }, 131)
  reviewRecoveries(s, 32, { x: 12, z: 0 }, 132)
  expect(metrics().recoverySuccess).toBe(1)
  expect(metrics().recoveryEvaluated).toBe(3)
  expect(metrics().sustainedRecovery).toBeCloseTo(1 / 3)
  expect(s.audit.queue).toHaveLength(0)
})
test("a JSON restart retains pending follow-up and joins it to the correct failure", () => {
  const sim = make()
  sim.run(24)
  const copy = new Simulation({}, JSON.parse(JSON.stringify(sim.snapshot())))
  runs.push(copy)
  expect(copy.stats.audit.queue.length).toBeGreaterThan(0)
  const { id, at } = copy.stats.audit.queue[0]
  copy.run(31)
  const f = copy.stats.memory.find((v) => v.id === id)!
  expect(f.followUp?.t).toBeCloseTo(at + 30)
  expect(copy.stats.replays.find((v) => v.failure.id === id)?.failure.followUp).toEqual(f.followUp)
  expect(copy.stats.audit.evaluated).toBeGreaterThan(0)
}, 15000)
test("streamed recovery and curriculum records agree with the simulator at shutdown", async () => {
  mkdirSync(".local", { recursive: true })
  const dir = mkdtempSync(".local/history-")
  const s = make(),
    journal = new RunHistory(s, dir)
  for (let i = 0; i < 1500; i++) {
    s.advance()
    journal.tick()
  }
  await journal.finish()
  const read = (file: string) =>
    readFileSync(join(dir, file + ".jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
  const failures: Replay[] = read("failures"),
    history: Adjustment[] = read("evolution")
  expect(failures.length).toBe(s.stats.failures)
  expect(failures.filter((r) => r.failure.followUp)).toHaveLength(s.stats.audit.evaluated)
  expect(failures[0].failure.result).not.toBe("Pending")
  expect(failures.map((r) => r.failure)).toEqual(s.stats.memory)
  expect(history.length).toBe(s.curriculum.state.history.length)
  expect(history[0].followUp.attempts).toBeGreaterThan(0)
  expect(history.map((r) => r.followUp)).toEqual(s.curriculum.state.history.map((r) => r.followUp))
  expect(read("policy").length).toBe(s.learner.state.trials)
  expect(csv([{ id: 1 }, { id: 2, followUp: "later" }])).toContain("id,followUp")
}, 25000)

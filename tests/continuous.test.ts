import { beforeAll, expect, test } from "vitest"
import { defaults } from "../src/core/config"
import { initPhysics } from "../src/physics/engine"
import { Simulation } from "../src/simulation/simulation"
import { parseAction, type Controller } from "../src/vln/protocol"
import { LiveDrive } from "../src/field/live"
import { planLive } from "../src/field/live-plan"
import { liveCsv, liveHtml, liveReport } from "../src/field/live-report"

beforeAll(() => initPhysics())
const controller: Controller = {
  name: "Test",
  kind: "javascript",
  runtime: "test",
  sha256: "1".repeat(64),
  sensors: [],
  loadMs: 18,
}
function simulate(fn: (s: Simulation) => void) {
  const s = new Simulation({ ...defaults, seed: 42, biome: "Grassland" })
  try {
    s.advance()
    fn(s)
  } finally {
    s.close()
  }
}
function act(d: LiveDrive, action: string, ms = 5) {
  const observation = d.request()
  expect(observation).toMatchObject({ type: "live-vln-observe", step: d.step, turn: d.turn })
  expect(observation).not.toHaveProperty("goal")
  expect(observation).not.toHaveProperty("reference")
  expect(observation).not.toHaveProperty("route")
  expect(observation).not.toHaveProperty("pose")
  expect(observation).toHaveProperty("laser", undefined)
  d.command(d.step, parseAction(action), ms)
  while (d.phase === "driving") d.advance()
}
test("sign search uses one object sentence and the same visible distractors regardless of the chosen color", () => {
  simulate((s) => {
    const before = s.snapshot()
    const blue = planLive(s, "blue"),
      green = planLive(s, "green")
    expect(blue.zh).toContain("蓝色板子")
    expect(green.zh).toContain("绿色板子")
    expect(blue.zh + green.en).not.toMatch(/\d|°|turn|米/)
    expect(blue.stations).toEqual(green.stations)
    expect(blue.reference?.distance).toBeGreaterThan(1)
    expect(s.snapshot()).toEqual(before)
  })
})
test("picked terrain has an independent reference and invalid ground is rejected", () => {
  simulate((s) => {
    const p = s.phy.pose()
    expect(planLive(s, { x: p.x, z: p.z }).issue).toBe("close")
    expect(planLive(s, { x: Infinity, z: 0 }).issue).toBe("range")
    expect(planLive(s, { x: 201, z: 0 }).issue).toBe("range")
    const hit = s.objects.find((o) => o.kind === "pine")!
    expect(planLive(s, { x: hit.x, z: hit.z }).issue).toBe("blocked")
    const plan = planLive(s, { x: 0, z: 9 })
    expect(plan.issue).toBeUndefined()
    expect(plan.stations).toEqual([])
    expect(plan.zh).toMatch(/约 8 米/)
    expect(plan.reference?.distance).toBe(6.75)
    expect(plan.en).toMatch(/about \d+ m/)
    expect(plan.reference?.distance).toBeGreaterThan(5)
  })
})
test("STOP, prompt changes and release retain the car but restart odometry and metrics exactly once per turn", () => {
  simulate((s) => {
    const d = new LiveDrive(s, "private-key", controller, "go", [], "ahead")
    act(d, "MOVE_FORWARD", 3)
    act(d, "STOP", 9)
    const first = d.record("stop")!
    expect(d.record("released")).toBeUndefined()
    expect(first).toMatchObject({
      turn: 1,
      ended: "stop",
      success: false,
      spl: 0,
      meanLatencyMs: 6,
      decisions: 2,
      steps: 2,
    })
    expect(first.travel).toBeGreaterThan(0.25)
    const next = d.next("free", "none", false)
    expect(next.motion().previous).toBeNull()
    expect(next.motion().heading).toBeCloseTo(0, 6)
    expect(next.record("running")).toMatchObject({
      start: first.final,
      turn: 2,
      memory: "keep",
      travel: 0,
      steps: 0,
      elapsed: 0,
      energyWh: 0,
      success: null,
    })
    act(next, "STOP")
    const second = next.record("stop")!
    expect(second.startTick).toBe(first.endTick)
    expect(second.goal).toBeNull()
    const third = next.next("interrupt", "blue", true)
    act(third, "MOVE_FORWARD")
    const active = third.record("running")!
    const aborted = third.record("interrupted")!
    expect(aborted).toMatchObject({
      turn: 3,
      memory: "reset",
      success: null,
      spl: null,
      ended: "interrupted",
    })
    expect(third.record("stop")).toBeUndefined()
    const report = liveReport([first, second, aborted, active])
    expect(report.total).toMatchObject({
      instructions: 4,
      scored: 1,
      successRate: 0,
      excluded: 3,
      meanSpl: 0,
    })
    expect(JSON.stringify(report)).not.toContain("private-key")
  })
})
test("offline reports preserve text as data, count eligible outcomes and group different weights separately", () => {
  simulate((s) => {
    const d = new LiveDrive(s, "secret", controller, '=HYPERLINK("x")\n<img src=x onerror=bad>', [], "none")
    act(d, "STOP")
    const row = d.record("stop")!
    const extra = {
      ...row,
      controller: { ...controller, assets: [{ sha256: "2".repeat(64), file: "a.pt", bytes: 17 }] },
    }
    const report = liveReport([row, extra], 7)
    expect(report.policies).toHaveLength(2)
    expect(report.omitted).toBe(7)
    expect(report.total).toMatchObject({ successRate: null, meanSpl: null, excluded: 2, scored: 0 })
    expect(liveCsv(report)).toContain('"\'=HYPERLINK(""x"")')
    const html = liveHtml(report, true)
    expect(html).toContain("&lt;img")
    expect(html).not.toContain("<img")
    expect(html).toContain("default-src 'none'")
    expect(html).toContain("a.pt")
  })
})

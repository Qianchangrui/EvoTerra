import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { beforeAll, describe, expect, test } from "vitest"
import { initPhysics } from "../src/physics/engine"
import { dist } from "../src/core/math"
import { Drive } from "../src/vln/body"
import { render } from "../src/vln/camera"
import { buildDepot, footprints, shortestPath, tasks, visible } from "../src/vln/depot"
import { CAMERA, parseAction, roles, type Bundle, type Decision, type Route } from "../src/vln/protocol"
import { agreement, comparison, evaluate, interpret, resample } from "../src/vln/score"
import { validateBundle } from "../src/vln/validate"
import { episodesCsv, pairedCsv, reportHtml, summaryCsv } from "../src/vln/export"
import { packet } from "../scripts/vln/run"
import { verifyMotion } from "../scripts/verify-vln"

const sample = (): Bundle =>
  JSON.parse(gunzipSync(readFileSync("experiments/evidence/vln/demo.json.gz")).toString())
beforeAll(initPhysics)

describe("Depot protocol", () => {
  test("a scene has exactly two contrastive instructions and split boundaries are by scene", () => {
    const dev = tasks("development"),
      evalSet = tasks("evaluation")
    expect(evalSet).toHaveLength(24)
    expect(dev).toHaveLength(12)
    expect(tasks("quick")).toEqual(dev.slice(0, 6))
    const seeds = new Set(dev.map((t) => t.seed))
    for (const t of evalSet) expect(seeds.has(t.seed)).toBe(false)
    for (const [i, t] of [...dev, ...evalSet].entries()) {
      if (i % 2) continue
      const twin = [...dev, ...evalSet][i + 1]
      expect(twin.instruction).not.toBe(t.instruction)
      expect(twin.seed).toBe(t.seed)
      expect(twin.start).toEqual(t.start)
      expect(twin.goal.x === t.goal.x && twin.gate === t.gate).toBe(false)
    }
  })
  test("wording probes describe identical destinations and use another six scenes", () => {
    const used = new Set([...tasks("development"), ...tasks("evaluation")].map((t) => t.seed))
    const prompts = tasks("wording")
    expect(prompts).toHaveLength(12)
    for (let j = 0; j < prompts.length; j += 2) {
      const pair = prompts.slice(j, j + 2)
      const named = pair.find((t) => t.phrase === "named")!,
        relative = pair.find((t) => t.phrase === "relative")!
      expect(used.has(named.seed)).toBe(false)
      expect(named.seed).toBe(relative.seed)
      expect(named.start).toEqual(relative.start)
      expect(named.goal).toEqual(relative.goal)
      expect(named.gate).toEqual(relative.gate)
      expect(named.reference).toEqual(relative.reference)
      const depot = buildDepot(named.layout, named.seed)
      const i = depot.doors.findIndex((d) => d.x === named.goal.x)
      expect(named.instruction).toContain(depot.doors[i].color)
      if (named.gate !== null) {
        expect(relative.instruction).toContain(named.gate < 0 ? "left gate" : "right gate")
        expect(relative.instruction).toContain(depot.doors[i].color)
      } else {
        const neighbor = relative.instruction.includes("left of") ? i + 1 : i - 1
        expect(relative.instruction).toContain(depot.doors[neighbor].color)
        expect(relative.instruction).not.toContain(depot.doors[i].color)
      }
    }
  })
  test("every start, reference and crossing clears the inflated visible floor plan", () => {
    for (const task of [...tasks("development"), ...tasks("evaluation"), ...tasks("wording")]) {
      const depot = buildDepot(task.layout, task.seed)
      const path = shortestPath(depot, task.start, task.goal),
        boxes = footprints(depot)
      expect(path.length).toBeGreaterThanOrEqual(dist(task.start, task.goal) - 1e-8)
      for (const points of [path.points, task.reference]) {
        let length = 0
        for (let i = 1; i < points.length; i++) {
          expect(visible(points[i - 1], points[i], boxes)).toBe(true)
          length += dist(points[i - 1], points[i])
        }
        expect(length).toBeGreaterThanOrEqual(path.length - 1e-7)
      }
      const straight = visible(task.start, task.goal, boxes)
      if (task.layout === "open" || task.id === "D31069-1") expect(straight).toBe(true)
      if (task.layout === "gates" || (task.layout === "shelves" && task.goal.x === 0))
        expect(straight).toBe(false)
      if (straight) expect(path.length).toBeCloseTo(dist(task.start, task.goal))
      else expect(path.length).toBeGreaterThan(dist(task.start, task.goal))
    }
  })
  test("the two starts share every measurement except instruction, without privileged answers", () => {
    for (const task of tasks("quick").filter((_, i) => i % 2 === 0)) {
      const twin = tasks("quick").find((t) => t.id !== task.id && t.seed === task.seed)!
      const a = new Drive(task),
        b = new Drive(twin)
      try {
        const input = packet(a, task.instruction, 0),
          other = packet(b, twin.instruction, 0)
        expect({ ...input, instruction: twin.instruction }).toEqual(other)
        expect(Object.keys(input).sort()).toEqual(
          [
            "instruction",
            "step",
            "max_steps",
            "dt",
            "width",
            "height",
            "hfov_deg",
            "rgb",
            "depth_mm",
            "collision",
            "previous",
            "speed",
            "heading",
          ].sort(),
        )
        expect(Buffer.from(input.rgb, "base64")).toHaveLength(CAMERA.width * CAMERA.height * 3)
        expect(Buffer.from(input.depth_mm, "base64")).toHaveLength(CAMERA.width * CAMERA.height * 2)
        expect(a.physics.materials.size).toEqual(a.depot.solids.length)
      } finally {
        a.close()
        b.close()
      }
    }
  })
  test("occlusion shortens real depth and the camera does not render a hidden door", () => {
    const open = buildDepot("open", 31019),
      blocked = buildDepot("shelves", 31019)
    const pose = { x: 0, y: 0.67, z: 10, yaw: Math.PI },
      k = 48 * 160 + 80
    const a = render(open, pose),
      b = render(blocked, pose)
    expect(a.depth[k]).toBe(22400)
    expect(b.depth[k]).toBe(8900)
    expect(a.rgb.slice(3 * k, 3 * k + 3)).not.toEqual(b.rgb.slice(3 * k, 3 * k + 3))
    const hidden = structuredClone(blocked)
    hidden.solids = hidden.solids.filter((s) => !(s.kind === "door" && s.x === 0))
    const c = render(hidden, pose)
    expect(c.depth[k]).toBe(b.depth[k])
    expect(c.rgb.slice(3 * k, 3 * k + 3)).toEqual(b.rgb.slice(3 * k, 3 * k + 3))
  })
  test("actions control actual body motion, braking and physical contacts", () => {
    const t = tasks("quick")[0],
      agent = new Drive(t)
    try {
      const p = agent.pose()
      const first = agent.execute(0, parseAction("MOVE_FORWARD"), 0)
      expect(first.track.length).toBe(30)
      expect(dist(agent.pose(), p)).toBeGreaterThan(0.1)
      expect(dist(agent.pose(), p)).toBeLessThan(1)
      const before = agent.pose()
      const stop = agent.execute(1, parseAction("STOP"), 0)
      expect(stop.track.length).toBe(90)
      expect(dist(before, agent.pose())).toBeGreaterThan(0.05)
      let collisions = 0
      for (let i = 2; i < 45; i++) collisions += agent.execute(i, parseAction("MOVE_FORWARD"), 0).collisions
      expect(collisions).toBeGreaterThanOrEqual(1)
      expect(agent.pose().z).toBeGreaterThan(-13.9)
    } finally {
      agent.close()
    }
  })
  test("turn polarity matches the controller contract", () => {
    const t = tasks("quick")[0],
      left = new Drive(t),
      right = new Drive(t)
    try {
      left.execute(0, parseAction("TURN_LEFT"), 0)
      right.execute(0, parseAction("TURN_RIGHT"), 0)
      expect(left.observation().heading).toBeGreaterThan(0.1)
      expect(right.observation().heading).toBeLessThan(-0.1)
    } finally {
      left.close()
      right.close()
    }
  })
  test("invalid commands are rejected rather than silently clamped", () => {
    for (const v of [
      false,
      2,
      "turn",
      "stop",
      null,
      {},
      [0, 0],
      { speed: "2", turn: 0 },
      { speed: NaN, turn: 0 },
      { speed: 2.7, turn: 0 },
      { turn: -2, speed: 0 },
      { stop: true, speed: 1 },
      { speed: 0, turn: 0, goal: [0, 0] },
    ])
      expect(() => parseAction(v)).toThrow()
    expect(parseAction({ stop: true })).toEqual(parseAction("STOP"))
    expect(parseAction("WAIT").stop).toBe(false)
  })
})
describe("Scoring and evidence", () => {
  const tasksToScore = tasks("quick")
  function fixture(points: [number, number][], stop = true) {
    const last = points.at(-1)!
    return {
      decisions: [
        { pose: { x: 0, z: 10 }, track: points, ticks: points.length, ms: 2, collisions: 0 } as Decision,
      ],
      final: { x: last[0], z: last[1], y: 0.67, yaw: 0 },
      reason: stop ? "stop" : "budget",
    } as Route
  }
  test("distinguish visiting, stopping, gate compliance and wrong-order success", () => {
    const t = tasksToScore[4]
    const right = evaluate(
        t,
        fixture([
          [t.gate!, 0],
          [0, -10],
        ]),
      ),
      wrong = evaluate(
        t,
        fixture([
          [6.5, 0],
          [0, -10],
        ]),
      )
    expect(right.compliant).toBe(true)
    expect(wrong.success).toBe(true)
    expect(wrong.compliant).toBe(false)
    expect(wrong.outcome).toBe("wrong gate")
    const skipped = evaluate(
      t,
      fixture(
        [
          [-5.2, 0],
          [0, -10],
          [0, -9],
        ],
        false,
      ),
    )
    expect(skipped.entered).toBe(true)
    expect(skipped.success).toBe(false)
    expect(skipped.spl).toBe(0)
    expect(skipped.sdtw).toBe(0)
    expect(skipped.error).toBe(1)
    const tooFar = evaluate(
      t,
      fixture([
        [0, -10],
        [2, -10],
      ]),
    )
    expect(tooFar.outcome).toBe("missed stop")
  })
  test("reference metrics have known values, including stationary and detour cases", () => {
    const route = [
      { x: 0, z: 0 },
      { x: 2, z: 0 },
    ]
    expect(resample(route)).toHaveLength(5)
    expect(resample([route[0], route[0]])).toEqual([route[0]])
    expect(agreement(route, route)).toBeCloseTo(1)
    expect(
      agreement(route, [
        { x: 0, z: 1.5 },
        { x: 2, z: 1.5 },
      ]),
    ).toBeCloseTo(Math.exp(-1))
    const t = { ...tasksToScore[0], goal: { x: 0, z: -10 }, shortest: 20 }
    const pass = evaluate(t, fixture([[0, -8.5]]))
    expect(pass.spl).toBe(1)
    expect(evaluate(t, fixture([[0, -8.49999]])).success).toBe(false)
    expect(
      evaluate(
        t,
        fixture([
          [10, 10],
          [10, -10],
          [0, -10],
        ]),
      ).spl,
    ).toBeCloseTo(0.5)
  })
  test("archived report regenerates every score and table, with both samples per scene", () => {
    const bundle = validateBundle(sample())
    const s = comparison(bundle)
    expect(s.a.sr).toBe(1)
    expect(s.b.sr).toBe(1)
    expect(s.wins + s.losses + s.ties).toBe(bundle.pairs.length)
    expect(s.scenes).toBe(bundle.pairs.length / 2)
    expect(s.a.both).toBeCloseTo(2 / 3)
    expect(s.low).toBe(0)
    expect(interpret(bundle, true).join(" ")).toContain("走错门")
    expect(summaryCsv(bundle)).toContain("instruction")
    expect(episodesCsv(bundle).trim().split("\r\n")).toHaveLength(13)
    expect(pairedCsv(bundle).trim().split("\r\n")).toHaveLength(7)
    for (const role of roles) {
      bundle.agents[role].name = "=<img src=test>"
      expect(episodesCsv(bundle)).toContain("'=<img")
      expect(reportHtml(bundle)).not.toContain("<img src=test>")
    }
  })
  test("a partial or modified import cannot carry over a claimed headline result", () => {
    const b = sample()
    b.pairs.pop()
    expect(() => validateBundle(b)).toThrow()
    const a = sample()
    a.pairs[0].task.goal.z = 0
    expect(() => validateBundle(a)).toThrow()
    const c = sample()
    c.pairs[0].baseline.score.ndtw += 0.01
    expect(() => validateBundle(c)).toThrow()
    const d = sample()
    d.pairs[0].candidate.decisions[0].action.turn = 9
    expect(() => validateBundle(d)).toThrow()
    const e = sample()
    e.pairs[2].candidate.decisions[1].track[0][0] += 3
    expect(() => validateBundle(e)).toThrow()
    const f = sample()
    f.pairs[2].candidate.firstImage = "0".repeat(64)
    expect(() => validateBundle(f)).toThrow()
  })
  test("validation checks numeric claims without replacing archived last-bit rounding", () => {
    const bundle = sample()
    const score = bundle.pairs[0].baseline.score
    score.ndtw += Number.EPSILON
    const before = JSON.stringify(bundle)
    expect(JSON.stringify(validateBundle(bundle)) === before).toBe(true)
    score.ndtw += 1e-9
    expect(() => validateBundle(bundle)).toThrow("inconsistent ndtw")
  })
  test("replaying all example actions reproduces tick-level positions", async () => {
    const b = validateBundle(sample())
    const out = await verifyMotion(b)
    expect(out.pairs).toBe(6)
    expect(out.actions).toBeGreaterThan(200)
    expect(out.verifiedInputs).toBe(out.actions)
    expect(out.ticks).toBe(out.actions * 30 + 60 * 12)
  }, 30000)
})

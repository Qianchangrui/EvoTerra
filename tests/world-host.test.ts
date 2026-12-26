import { beforeAll, expect, test } from "vitest"
import { randomUUID } from "node:crypto"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { unzipSync } from "fflate"
import { defaults } from "../src/core/config"
import { initPhysics } from "../src/physics/engine"
import { Simulation } from "../src/simulation/simulation"
import { WorldDrive, originFor, stations } from "../src/field/drive"
import { longestFailures } from "../src/field/summary"
import { laser } from "../src/sensors/suite"
import { normalizeSensors, makePacket } from "../src/vln/inputs"
import { listAlgorithms, pythonPath, selectAlgorithm } from "../scripts/vln/discovery"
import { compare, probe } from "../scripts/vln/run"
import { newId } from "../scripts/vln/registry"
import { verifyMotion } from "../scripts/verify-vln"
import { traceZip } from "../src/vln/frames"
import { validateBundle } from "../src/vln/validate"
import { WorldService } from "../scripts/field/service"
import { downloadWorld, readWorld, storedRows, trialFiles } from "../scripts/field/archive"
import { verifyContents } from "../scripts/verify-world"
import { LiveVlnService } from "../scripts/field/live-service"
import { toggleEvaluator, uploadScriptEvaluator } from "../scripts/vln/evaluators"
import { summaryCsv as worldSummaryCsv, reportHtml as worldReport } from "../src/field/report"
import { roundOf } from "../src/field/summary"
import type { OpenWorld, Start, LiveSide, Prediction, Ended } from "../src/field/types"
import type { Controller } from "../src/vln/protocol"

mkdirSync(".local", { recursive: true })
const dir = mkdtempSync(resolve(".local", "field-host-")),
  registry = () => listAlgorithms(dir)
const make = () => {
  const path = mkdtempSync(join(dir, "results-"))
  return { path, service: new WorldService(path, registry) }
}
let start: Start
beforeAll(async () => {
  await initPhysics()
  const sim = new Simulation({ ...defaults })
  sim.advance()
  start = originFor(sim, { source: "new", room: true })
  sim.close()
  const add = (name: string, text: string) => writeFileSync(join(dir, name), text)
  add(
    "only.mjs",
    `
 let prompt=""
 export function on_instruction(text){if(prompt) throw Error("duplicate prompt");prompt=text}
 export function act(obs){
  // obs.depth_mm is deliberately absent
  if (!prompt||"instruction" in obs||"depth_mm" in obs||"lidar" in obs||Object.keys(obs).some(k=>/route|ref|goal|seed|position|map|world|pose|target|waypoint/i.test(k))) throw Error("leaked observation")
  if(obs.rgb.length!==46080)throw Error("missing camera")
  return obs.step?"STOP":"MOVE_FORWARD"
 }`,
  )
  add(
    "blind.mjs",
    `export const SENSORS=[];export function act(obs){if("rgb" in obs||"lidar" in obs||"depth_mm" in obs||"width" in obs||!obs.instruction)throw Error("unexpected image");return "STOP"}`,
  )
  add(
    "laser.py",
    `
class Agent:
    def reset(self):
        self.text = None
    def on_instruction(self, text):
        assert text and self.text is None
        self.text = text
    def act(self, obs):
        assert self.text and "instruction" not in obs and "depth_mm" not in obs
        assert "rgb" not in obs and "width" not in obs
        assert len(obs["lidar"]) == len(obs["lidar_angles"]) == 108
        assert max(obs["lidar"]) <= obs["lidar_max_m"]
        return "STOP" if obs["step"] else "WAIT"
`,
  )
  add("broken.mjs", `export function act(){throw Error("model error")}`)
  add("waiting.mjs", `export function act(){return new Promise(()=>{})}`)
  add("unsupported.mjs", `export const SENSORS=["infrared"];export function act(){return "STOP"}`)
  add(
    "indirect.mjs",
    `
 const meta={rgb:false,lidar:false}
 function unused(obs){return obs.rgb}
 function read(_, {depth_mm: values}){return values.length}
 export default packet=>{
   const sample=packet
   if(meta.lidar||meta["rgb"]||"rgb" in packet||"lidar" in packet)throw Error("Unexpected channel")
   if(read(1,sample)!==15360)throw Error("Expected depth")
   return "STOP"
 }`,
  )
  add(
    "indirect.py",
    `
cfg = {"rgb": False, "lidar": False}
def unused(obs):
    return obs["rgb"]
def read(_, sample):
    return len(sample.get("depth_mm"))
def act(packet):
    alias = packet
    assert not cfg.get("lidar") and not cfg["rgb"]
    assert "rgb" not in packet and "lidar" not in packet
    assert read(1, alias) == 15360
    return "STOP"
`,
  )
})
const selected = (name: string) =>
  selectAlgorithm(name === "depth" ? name : "local/" + name, registry(), true)
const args = (name: string, other?: string): OpenWorld => {
  const c = selected(name),
    a = other ? selected(other) : undefined
  return {
    key: randomUUID(),
    candidate: c.id,
    candidateHash: c.hash,
    baseline: a?.id,
    baselineHash: a?.hash,
    timeoutMs: 3000,
    start,
    quality: "Medium",
    mission: { goal: stations(start)[0], via: null, steps: 4, instruction: "<x> Drive, then stop." },
    sequence: { index: 1, total: 1, mode: "single", id: randomUUID() },
  }
}
const simulate = async (service: WorldService, req: OpenWorld, live: LiveSide) => {
  const d = new WorldDrive(req.start, req.mission, live.role)
  const auth = { key: req.key, id: live.id, role: live.role }
  const sensors = live.controller.sensors!
  try {
    while (!d.finished) {
      const { phy, t, obs, events } = d.sim
      const request = {
        ...auth,
        step: d.steps.length,
        motion: d.motion(),
        rgb: sensors.includes("rgb") ? Buffer.alloc(46080, 7).toString("base64") : undefined,
        depth_mm: sensors.includes("depth_mm") ? Buffer.alloc(30720, 1).toString("base64") : undefined,
        laser: sensors.includes("lidar") ? laser(phy, t, obs!.surface, events.weather) : undefined,
      }
      const response = (await service.handle("act", request)) as Prediction
      d.command(d.steps.length, response.action)
      while (d.moving) d.advance()
    }
    return (await service.handle("end", { ...auth, trip: d.complete() })) as Ended
  } finally {
    d.close()
  }
}
test("one instruction per contestant, cached legacy text, only requested input files, no referee fields", async () => {
  const { service, path } = make(),
    req = args("only.mjs", "blind.mjs")
  const live = (await service.handle("open", req)) as LiveSide
  expect(live.controller.sensors).toEqual([])
  const a = await simulate(service, req, live)
  if (!("next" in a)) throw Error("Missing candidate")
  expect(a.next.controller.sensors).toEqual(["rgb"])
  expect(a.next.controller.instructionMode).toBe("callback")
  const b = await simulate(service, req, a.next)
  if (!("result" in b)) throw Error("Missing result")
  const r = readWorld(path, live.id)
  expect(r.candidate.predictions).toHaveLength(2)
  expect(r.baseline!.controller.instructionMode).toBe("cached")
  expect(service.active).toBe(false)
  expect(storedRows(path)).toHaveLength(1)
  expect(await service.handle("cancel", { key: req.key })).toMatchObject({
    ok: false,
    completed: { id: r.id },
  })
  expect(await service.handle("cancel", { key: randomUUID() })).toMatchObject({
    ok: false,
    completed: undefined,
  })
  const files = unzipSync(downloadWorld(path, r.id, "all.zip"))
  expect(files["series.json"]).toBeTruthy()
  const images = Object.keys(unzipSync(files["frames.zip"]))
  expect(images.filter((i) => i.endsWith("png"))).toEqual([
    "candidate/0000-rgb.png",
    "candidate/0001-rgb.png",
  ])
  expect(Buffer.from(files["report.html"]).toString()).toContain("&lt;x&gt;")
  expect(() => downloadWorld(path, r.id, "../private")).toThrow()
  expect(() => readWorld(path, "../test")).toThrow()
  writeFileSync(join(path, r.id, "world.json"), "{}")
  expect(() => readWorld(path, r.id)).toThrow("hash mismatch")
}, 15000)
test.skipIf(!pythonPath())(
  "Python automatic LiDAR detection uses real ranges in the world and the depot",
  async () => {
    const { service } = make(),
      req = args("laser.py")
    const info = (await service.handle("open", req)) as LiveSide
    expect(info.controller.sensorSource).toBe("detected")
    expect(info.controller.sensors).toEqual(["lidar"])
    const data = await simulate(service, req, info)
    if (!("result" in data)) throw Error("Missing result")
    expect(data.result.candidate.predictions[0].laser?.lidar.length).toBe(108)
    const probeResult = await probe(selected("laser.py"), 3000, new AbortController().signal)
    expect(probeResult.agent.sensors).toEqual(["lidar"])
  },
  12000,
)
test("declarations take priority and invalid sensors fail before motion", async () => {
  const { service } = make()
  expect(normalizeSensors(["LiDAR", "Depth", "rgb", "depth_mm"])).toEqual(["rgb", "depth_mm", "lidar"])
  const depth = (await service.handle("inspect", args("depth"))) as Controller
  expect(depth.sensors).toEqual(["depth_mm"])
  await expect(service.handle("inspect", args("unsupported.mjs"))).rejects.toThrow("Unsupported sensor")
  expect(service.active).toBe(false)
  const input = makePacket(
    "test",
    0,
    1,
    { collision: false, speed: 0, heading: 0, previous: null },
    { rgb: "invalid" },
    [],
  )
  expect(Object.keys(input)).toEqual([
    "instruction",
    "step",
    "max_steps",
    "dt",
    "collision",
    "speed",
    "heading",
    "previous",
  ])
})
test("JS observation aliases and helper destructuring exclude unrelated fields", async () => {
  const info = await probe(selected("indirect.mjs"), 3000, new AbortController().signal)
  expect(info.agent.sensors).toEqual(["depth_mm"])
  expect(info.agent.sensorSource).toBe("detected")
})
test.skipIf(!pythonPath())(
  "Python observation aliases and helper reads exclude unrelated fields",
  async () => {
    const info = await probe(selected("indirect.py"), 3000, new AbortController().signal)
    expect(info.agent.sensors).toEqual(["depth_mm"])
    expect(info.agent.sensorSource).toBe("detected")
  },
)
test.skipIf(!pythonPath())(
  "the Lab preserves distinct depth-only and laser-only inputs in a full quick comparison",
  async () => {
    const data = await compare({
      id: newId(),
      candidate: selected("indirect.mjs"),
      baseline: selected("laser.py"),
      suite: "quick",
      timeoutMs: 4000,
      reuse: true,
      signal: new AbortController().signal,
    })
    const saved = validateBundle(JSON.parse(JSON.stringify(data)))
    const replay = await verifyMotion(saved)
    expect(replay.verifiedInputs).toBe(18)
    const files = unzipSync((await traceZip(saved, 0)).data)
    const rows = Buffer.from(files["steps.jsonl"])
      .toString()
      .trim()
      .split("\n")
      .map((row) => JSON.parse(row).observation)
    expect(rows).toHaveLength(3)
    expect(rows.filter((r) => r.lidar?.length === 108)).toHaveLength(2)
    expect(rows.every((r) => r.rgb === undefined && !!r.lidar !== !!r.depth_mm)).toBe(true)
    expect(Object.keys(files).filter((k) => k.endsWith(".png"))).toHaveLength(1)
  },
  25000,
)
test("the history keeps every batch while consecutive failures stop at a new scene, gap or unscored row", async () => {
  const { service, path } = make()
  const series = randomUUID()
  for (let i = 0; i < 3; i++) {
    const req = args("blind.mjs")
    if (i) req.sequence = { index: i, total: 2, mode: "independent", id: series }
    const live = (await service.handle("open", req)) as LiveSide
    await simulate(service, req, live)
  }
  const [last, first, previous] = storedRows(path)
  expect(storedRows(path, 80, true)).toEqual([last, previous])
  expect(longestFailures([previous, first, last])).toEqual({ first, last, length: 2 })
  expect(longestFailures([first, { ...last, setting: "world" }])?.length).toBe(1)
  expect(longestFailures([first, { ...last, sequence: { ...last.sequence, index: 3 } }])?.length).toBe(1)
  expect(
    longestFailures([{ ...first, candidate: { ...first.candidate, success: null } }, last])?.length,
  ).toBe(1)
  expect(longestFailures([])).toBeNull()
})
test("process failure leaves an incomplete record without a substitute driver or a grade", async () => {
  const { service, path } = make(),
    req = args("broken.mjs")
  const live = (await service.handle("open", req)) as LiveSide
  await expect(simulate(service, req, live)).rejects.toThrow("model error")
  expect(storedRows(path)).toHaveLength(0)
  expect(readdirSync(join(path, live.id))).toContain("incomplete.json")
  expect(JSON.parse(readFileSync(join(path, live.id, "incomplete.json"), "utf8")).scored).toBe(false)
})
test("cancellation stops an in-flight controller and cannot affect another session", async () => {
  const { service, path } = make(),
    req = args("waiting.mjs")
  const live = (await service.handle("open", req)) as LiveSide
  await expect(service.handle("open", req)).rejects.toThrow("already active")
  expect(await service.cancel(randomUUID())).toBe(false)
  const answer = simulate(service, req, live)
  const failed = expect(answer).rejects.toThrow("canceled")
  await service.cancel(req.key)
  await failed
  expect(service.active).toBe(false)
  expect(storedRows(path)).toHaveLength(0)
  expect(readdirSync(join(path, live.id))).not.toContain("complete.json")
})
test("a handoff with the right pose and time still fails replay if the weather timer changed", async () => {
  const { service, path } = make(),
    req = args("blind.mjs")
  const live = (await service.handle("open", req)) as LiveSide
  const ended = await simulate(service, req, live)
  if (!("result" in ended)) throw Error("Missing candidate result")
  const drive = new WorldDrive(req.start, req.mission)
  try {
    for (const step of ended.result.candidate.trip.steps) {
      drive.command(step.step, step.action)
      while (drive.moving) drive.advance()
    }
    const next: Start = JSON.parse(JSON.stringify(originFor(drive.sim, { source: "endpoint" })))
    const verify = () => verifyContents(trialFiles(path, live.id), live.id, next)
    expect((await verify()).id).toBe(live.id)
    next.snapshot.events.nextWeather += 2
    await expect(verify()).rejects.toThrow("events.nextWeather")
  } finally {
    drive.close()
  }
})
test("a small cancel can arrive before open, without reserving the runner or canceling a newer trial", async () => {
  const { service, path } = make()
  const first = args("waiting.mjs")
  const next = args("blind.mjs")
  await expect(service.handle("cancel", { key: "123" })).rejects.toThrow("cancellation key")
  expect(await service.handle("cancel", { key: first.key })).toMatchObject({ ok: false })
  expect(await service.handle("open", first)).toEqual({ canceled: true })
  expect(service.active).toBe(false)
  const live = (await service.handle("open", next)) as LiveSide
  expect(await service.handle("cancel", { key: first.key })).toMatchObject({ ok: false })
  expect(await service.handle("act", { key: first.key })).toEqual({ canceled: true })
  await expect(service.handle("act", { key: randomUUID() })).rejects.toThrow("Stale world request")
  await simulate(service, next, live)
  expect(storedRows(path).map((r) => r.id)).toEqual([live.id])
})
test("an explicit stop during loading acknowledges the interrupted request and closes exactly once", async () => {
  const { service, path } = make(),
    req = args("waiting.mjs")
  const opened = service.handle("open", req)
  expect(service.active).toBe(true)
  const cancel = () => service.handle("cancel", { key: req.key })
  const [result] = await Promise.all([opened, cancel(), cancel()])
  expect(result).toEqual({ canceled: true })
  expect(service.active).toBe(false)
  const folders = readdirSync(path)
  expect(folders).toHaveLength(1)
  const receipt = JSON.parse(readFileSync(join(path, folders[0], "incomplete.json"), "utf8"))
  expect(receipt).toMatchObject({ reason: "Canceled", completedSteps: 0, scored: false })
  expect(storedRows(path)).toHaveLength(0)
})

test("a trial with switched-on custom metrics stores, exports and replays them", async () => {
  const ev = mkdtempSync(join(dir, "evaluators-"))
  toggleEvaluator("oe", true, ev)
  await uploadScriptEvaluator(
    {
      filename: "bonus.mjs",
      contentBase64: Buffer.from(
        `export const METRICS=[{id:"step_bonus",name:"Step bonus",direction:"higher"}];export function evaluate(ctx){return {step_bonus: ctx.steps<=5?1:0}}`,
      ).toString("base64"),
    },
    ev,
  )
  const path = mkdtempSync(join(dir, "results-")),
    service = new WorldService(path, registry, ev),
    req = args("blind.mjs")
  const live = (await service.handle("open", req)) as LiveSide
  const ended = await simulate(service, req, live)
  if (!("result" in ended)) throw Error("Missing result")
  const r = ended.result
  expect(r.customMetrics?.map((m) => m.id).sort()).toEqual(["oe", "step_bonus"])
  expect(typeof r.candidate.customScores?.oe).toBe("number")
  expect(r.candidate.customScores?.step_bonus).toBe(1)
  const header = worldSummaryCsv([roundOf(r)]).split("\r\n")[0]
  expect(header).toContain("custom_oe")
  expect(header).toContain("custom_step_bonus")
  expect(worldReport(r)).toContain("Step bonus")
  expect(readWorld(path, live.id).customMetrics).toHaveLength(2)
  expect((await verifyContents(trialFiles(path, live.id), live.id)).id).toBe(live.id)
}, 20000)
test("without a switched-on metric the stored trial has no custom fields", async () => {
  const ev = mkdtempSync(join(dir, "evaluators-")),
    path = mkdtempSync(join(dir, "results-")),
    service = new WorldService(path, registry, ev),
    req = args("blind.mjs")
  const live = (await service.handle("open", req)) as LiveSide
  const ended = await simulate(service, req, live)
  if (!("result" in ended)) throw Error("Missing result")
  expect(ended.result.customMetrics).toBeUndefined()
  expect(ended.result.candidate.customScores).toBeUndefined()
  expect(worldSummaryCsv([roundOf(ended.result)]).split("\r\n")[0]).not.toContain("custom_")
}, 20000)
test("the live continuous-world policy keeps one process while the prompt changes, with or without memory", async () => {
  writeFileSync(
    join(dir, "live_mem.mjs"),
    `let n=0
export const SENSORS=[]
export function reset(){n=0}
export function act(obs){
  n++
  if(/stop/i.test(obs.instruction))return "STOP"
  return {speed:n/10,turn:/east/i.test(obs.instruction)?0.2:0}
}`,
  )
  const service = new LiveVlnService(registry),
    key = randomUUID(),
    c = selected("live_mem.mjs")
  const motion = { collision: false, speed: 0, heading: 0, previous: null }
  const act = (step: number) => service.handle("act", { key, step, motion }) as Promise<{ action: any }>
  try {
    const started: any = await service.handle("start", {
      key,
      candidate: c.id,
      candidateHash: c.hash,
      timeoutMs: 3000,
      instruction: "go north",
    })
    expect(started.controller.sensors).toEqual([])
    expect(service.active).toBe(true)
    await expect(service.handle("start", { key: randomUUID(), candidate: c.id, candidateHash: c.hash, timeoutMs: 3000, instruction: "x" })).rejects.toThrow("already running")
    expect((await act(0)).action).toMatchObject({ speed: 0.1, turn: 0, stop: false })
    await service.handle("prompt", { key, instruction: "turn east", resetMemory: false })
    expect((await act(1)).action).toMatchObject({ speed: 0.2, turn: 0.2 })
    await service.handle("prompt", { key, instruction: "turn east", resetMemory: true })
    expect((await act(2)).action).toMatchObject({ speed: 0.1, turn: 0.2 })
    await service.handle("prompt", { key, instruction: "stop here", resetMemory: false })
    expect((await act(3)).action.stop).toBe(true)
    await expect(service.handle("prompt", { key, instruction: "  " })).rejects.toThrow("Use an instruction")
    await expect(service.handle("act", { key: randomUUID(), step: 4, motion })).rejects.toThrow("Stale")
  } finally {
    expect(await service.handle("stop", { key })).toEqual({ ok: true })
  }
  expect(service.active).toBe(false)
}, 20000)

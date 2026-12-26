import { test, beforeAll, expect } from "vitest"
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { listAlgorithms, pythonPath, selectAlgorithm } from "../scripts/vln/discovery"
import { saveRun } from "../scripts/vln/files"
import { newId } from "../scripts/vln/registry"
import { probe } from "../scripts/vln/run"
import { Host } from "../scripts/vln/host"
import { modelFiles } from "../scripts/vln/assets"
import { loadForAudit } from "../scripts/vln/files"
import { initPhysics } from "../src/physics/engine"
import { Drive } from "../src/vln/body"
import { tasks } from "../src/vln/depot"
import { packet } from "../scripts/vln/run"
import { resolve } from "node:path"
import { zipSync, strToU8 } from "fflate"
import { readdirSync } from "node:fs"
import { uploadPolicy, deletePolicy } from "../scripts/vln/upload"
import {
  enabledEvaluators,
  evaluateContexts,
  listEvaluators,
  saveFormulaEvaluator,
  toggleEvaluator,
  uploadScriptEvaluator,
} from "../scripts/vln/evaluators"
import { evaluateFormula, synthesizeEvaluatorFromPrompt, type EvalContext } from "../src/vln/evaluators"
import { buildCustomDepotTasks } from "../src/vln/depot"
import { compare } from "../scripts/vln/run"
import { validateBundle } from "../src/vln/validate"
import { episodesCsv, reportHtml, summaryCsv } from "../src/vln/export"

mkdirSync(".local", { recursive: true })
const dir = mkdtempSync(resolve(".local", "vln-interfaces-"))
beforeAll(() => {
  mkdirSync(join(dir, "my model"))
  writeFileSync(join(dir, "my model", "helper.py"), "def value(): return 'STOP'\n")
  writeFileSync(
    join(dir, "my model", "agent.py"),
    `from .helper import value
import helper
class Agent:
    def reset(self):
        self.count = 0
    def act(self, obs):
        assert len(obs['rgb']) == 3 * obs['height'] * obs['width']
        assert len(obs['depth_mm']) == obs['height'] * obs['width']
        assert obs['instruction'] and 'goal' not in obs
        assert helper.value() == value()
        self.count += 1
        print("diagnostic text")
        return value() if self.count == 1 else 'WAIT'
`,
  )
  writeFileSync(
    join(dir, "sample.mjs"),
    `export async function act(obs){
    console.log("JS input",obs.step)
    if(!(obs.rgb instanceof Uint8Array&&obs.depth_mm instanceof Uint16Array&&obs.rgb.length===46080&&obs.instruction&&!obs.goal))throw Error("Packet mismatch")
    return {speed:1.25,turn:-.1}
  }`,
  )
  writeFileSync(join(dir, "bad.mjs"), "export const act = () => ({speed:100, turn:0})")
  writeFileSync(join(dir, "slow.mjs"), "export const act = async () => new Promise(()=>{})")
  writeFileSync(join(dir, "unusable.py"), "def something_else(): return 0\n")
  writeFileSync(join(dir, "weights.pth"), "not an entry file")
  return initPhysics()
})

const fixture = (name: string) => selectAlgorithm("local/" + name, listAlgorithms(dir), true)
const signal = () => new AbortController().signal

test("discover trusted source files without importing them or treating a weight as a policy", () => {
  const list = listAlgorithms(dir)
  expect(list.filter((x) => !x.example)).toHaveLength(5)
  expect(fixture("my model").kind).toBe("python")
  expect(fixture("sample.mjs").kind).toBe("javascript")
  expect(() => selectAlgorithm("../../sample.mjs", list, true)).toThrow()
  expect(() => selectAlgorithm(join(dir, "weights.pth"), list)).toThrow()
  expect(selectAlgorithm(join(dir, "my model"), list).hash).toBe(fixture("my model").hash)
})
test("JavaScript handles asynchronous inference, byte buffers and diagnostic stdout", async () => {
  const result = await probe(fixture("sample.mjs"), 2000, signal())
  expect(result.action).toEqual({ speed: 1.25, turn: -0.1, stop: false })
  expect(result.instruction).toContain("door")
  expect(result.inputHash.length).toBe(64)
})
test.skipIf(!pythonPath())(
  "Python receives the same frame, can import siblings and resets persistent state",
  async () => {
    const candidate = fixture("my model")
    const check = await probe(candidate, 2000, signal())
    const js = await probe(fixture("sample.mjs"), 2000, signal())
    expect(check.inputHash).toBe(js.inputHash)
    expect(check.action.stop).toBe(true)
    const host = new Host(candidate, 2000, signal())
    const t = tasks("quick")[0],
      drive = new Drive(t)
    try {
      await host.start()
      const input = packet(drive, t.instruction, 0)
      await host.reset()
      expect((await host.act(input)).action.stop).toBe(true)
      expect((await host.act(input)).action.stop).toBe(false)
      await host.reset()
      expect((await host.act(input)).action.stop).toBe(true)
    } finally {
      drive.close()
      await host.close()
    }
  },
  12000,
)
test.skipIf(!pythonPath())("missing Python interface is distinct from a poor score", async () => {
  await expect(probe(fixture("unusable.py"), 2000, signal())).rejects.toThrow("Define act")
})
test("invalid commands and timeouts never move a substituted controller", async () => {
  await expect(probe(fixture("bad.mjs"), 2000, signal())).rejects.toThrow("Expected STOP")
  await expect(probe(fixture("slow.mjs"), 120, signal())).rejects.toThrow("act timed out")
})
test("canceled evaluation cleans up its process and produces no completed record", async () => {
  const controller = new AbortController()
  const out = join(dir, "partial")
  const job = saveRun(
    {
      id: newId(),
      suite: "quick",
      baseline: fixture("slow.mjs"),
      candidate: fixture("sample.mjs"),
      reuse: true,
      signal: controller.signal,
      timeoutMs: 30000,
    },
    out,
  )
  const timer = setTimeout(() => controller.abort(), 350)
  try {
    await expect(job).rejects.toThrow("canceled")
  } finally {
    clearTimeout(timer)
  }
  expect(existsSync(join(out, "complete.json"))).toBe(false)
  expect(existsSync(join(out, "run.json"))).toBe(false)
  expect(readFileSync(join(out, "incomplete.json"), "utf8")).toContain("canceled")
  await expect(
    saveRun(
      {
        id: newId(),
        suite: "quick",
        baseline: fixture("bad.mjs"),
        candidate: fixture("sample.mjs"),
        reuse: false,
        signal: signal(),
        timeoutMs: 500,
      },
      out,
    ),
  ).rejects.toThrow("empty results directory")
})
test("an edited entry is detected between discovery and execution", async () => {
  const file = join(dir, "revision.mjs")
  writeFileSync(file, "export const act=()=> 'WAIT'")
  const found = fixture("revision.mjs")
  writeFileSync(file, "export const act=()=> 'STOP'")
  await expect(probe(found, 2000, signal())).rejects.toThrow("changed")
})

function versionFolder(name: string, version: string) {
  const root = join(dir, name)
  mkdirSync(root)
  writeFileSync(join(root, "vln.json"), JSON.stringify({ files: ["weights.bin"] }))
  writeFileSync(join(root, "weights.bin"), version)
  writeFileSync(
    join(root, "agent.mjs"),
    `import {readFileSync} from "node:fs"
 const n=Number(readFileSync("weights.bin","utf8"))
 export const act=({step})=>step<n?"MOVE_FORWARD":"STOP"`,
  )
  return fixture(name)
}

test("the same wrapper can evaluate two model versions with independently verified file fingerprints", async () => {
  const baseline = versionFolder("model-a", "1"),
    candidate = versionFolder("model-b", "2")
  expect(baseline.hash).toBe(candidate.hash)
  const out = join(dir, "versioned-output")
  await saveRun(
    { id: newId(), suite: "quick", baseline, candidate, reuse: true, signal: signal(), timeoutMs: 3000 },
    out,
  )
  const data = loadForAudit(out)
  expect(data.agents.baseline.assets?.[0].bytes).toBe(1)
  expect(data.agents.baseline.assets?.[0].sha256).not.toBe(data.agents.candidate.assets?.[0].sha256)
  expect(data.pairs[0].baseline.decisions).toHaveLength(2)
  expect(data.pairs[0].candidate.decisions).toHaveLength(3)
  expect(readFileSync(join(out, "report.html"), "utf8")).toContain(data.agents.candidate.assets![0].sha256)
}, 12000)

test("a tracked model change invalidates the comparison and leaves an incomplete record", async () => {
  const baseline = versionFolder("model-c", "1"),
    candidate = versionFolder("model-d", "2")
  const out = join(dir, "changed-output")
  const job = saveRun(
    {
      id: newId(),
      suite: "quick",
      baseline,
      candidate,
      reuse: true,
      signal: signal(),
      timeoutMs: 3000,
      progress(n) {
        if (n === 1) writeFileSync(join(dir, "model-d", "weights.bin"), "3")
      },
    },
    out,
  )
  await expect(job).rejects.toThrow("model files changed")
  expect(existsSync(join(out, "complete.json"))).toBe(false)
  expect(existsSync(join(out, "incomplete.json"))).toBe(true)
}, 12000)

test("model manifests require regular files in their own folder", async () => {
  const agent = versionFolder("invalid-list", "1")
  for (const file of ["../weights.bin", "./weights.bin", "C:/file", "/absolute", "a\\b"]) {
    writeFileSync(join(dir, "invalid-list", "vln.json"), JSON.stringify({ files: [file] }))
    await expect(modelFiles(agent, signal())).rejects.toThrow()
  }
})

const b64 = (s: string) => Buffer.from(s).toString("base64")
const scratch = (name: string) => mkdtempSync(resolve(".local", name))
const STOPPER = `export const SENSORS=[];export function act(obs){return obs.step>=2?"STOP":"MOVE_FORWARD"}`

test("uploading a single file, a zip and a folder makes a usable policy without restarting", async () => {
  const up = scratch("vln-upload-")
  const a = uploadPolicy({ kind: "single", filename: "mine.js", contentBase64: b64(STOPPER) }, up)
  expect(a.uploaded.id).toBe("local/mine.mjs")
  expect(a.agents.some((x) => x.id === "local/mine.mjs")).toBe(true)
  expect(() => uploadPolicy({ kind: "single", filename: "mine.js", contentBase64: b64(STOPPER) }, up)).toThrow(
    "already exists",
  )
  uploadPolicy({ kind: "single", filename: "mine.js", contentBase64: b64(STOPPER), overwrite: true }, up)
  const info = await probe(selectAlgorithm("local/mine.mjs", listAlgorithms(up), true), 3000, signal())
  expect(info.action.stop).toBe(false)

  const zip = zipSync({
    "bundle/agent.mjs": strToU8(STOPPER),
    "bundle/weights.bin": new Uint8Array([1, 2, 3]),
    "__MACOSX/junk": new Uint8Array([0]),
  })
  const z = uploadPolicy({ kind: "archive", folderName: "bundle.zip", zipBase64: Buffer.from(zip).toString("base64") }, up)
  expect(z.uploaded.id).toBe("local/bundle")
  const manifest = JSON.parse(readFileSync(join(up, "bundle", "vln.json"), "utf8"))
  expect(manifest.files).toEqual(["weights.bin"])

  const single = zipSync({ "solo.js": strToU8(STOPPER) })
  expect(
    uploadPolicy({ kind: "archive", folderName: "solo", zipBase64: Buffer.from(single).toString("base64") }, up)
      .uploaded.id,
  ).toBe("local/solo")
  expect(existsSync(join(up, "solo", "agent.mjs"))).toBe(true)

  const f = uploadPolicy(
    {
      kind: "folder",
      folderName: "multi",
      files: [
        { path: "multi/agent.mjs", contentBase64: b64(STOPPER) },
        { path: "multi/data/table.json", contentBase64: b64("{}") },
      ],
    },
    up,
  )
  expect(f.uploaded.id).toBe("local/multi")
  expect(existsSync(join(up, "multi", "data", "table.json"))).toBe(true)

  expect(deletePolicy("local/multi", up).agents.some((x) => x.id === "local/multi")).toBe(false)
  expect(() => deletePolicy("guided", up)).toThrow()
  expect(() => deletePolicy("local/../x", up)).toThrow()
  expect(readdirSync(up).some((n) => n.startsWith(".upload-"))).toBe(false)
})
test("uploads reject traversal, reserved names, missing entries and unsupported files", () => {
  const up = scratch("vln-upload-bad-")
  const bad = (p: Parameters<typeof uploadPolicy>[0]) => expect(() => uploadPolicy(p, up)).toThrow()
  bad({ kind: "single", filename: "../evil.mjs", contentBase64: b64(STOPPER) })
  bad({ kind: "single", filename: "CON.py", contentBase64: b64("x") })
  bad({ kind: "single", filename: "weights.pth", contentBase64: b64("x") })
  bad({ kind: "folder", folderName: "x", files: [{ path: "../agent.mjs", contentBase64: b64(STOPPER) }] })
  bad({ kind: "folder", folderName: "x", files: [{ path: "readme.txt", contentBase64: b64("hi") }] })
  const zip = zipSync({ "a/b.txt": strToU8("x"), "a/c.txt": strToU8("y") })
  bad({ kind: "archive", folderName: "nope", zipBase64: Buffer.from(zip).toString("base64") })
  expect(readdirSync(up)).toEqual([])
})
test("natural language and formulas become safe evaluators", () => {
  const oe = synthesizeEvaluatorFromPrompt("OE")
  expect(oe.id).toBe("oe")
  expect(synthesizeEvaluatorFromPrompt("轨迹最近误差").id).toBe("oe")
  const yaw = synthesizeEvaluatorFromPrompt("终点朝向误差 <= 15")
  expect(yaw.kind).toBe("formula")
  expect(yaw.formula).toContain("15")
  expect(synthesizeEvaluatorFromPrompt("collision-free").formula).toBeTruthy()
  const timed = synthesizeEvaluatorFromPrompt("elapsed <= 20 ? 1 : 0", "fast")
  expect(timed.id).toBe("fast")
  expect(evaluateFormula("elapsed <= 20 ? 1 : 0", { elapsed: 12 })).toBe(1)
  expect(evaluateFormula("elapsed <= 20 ? 1 : 0", { elapsed: 30 })).toBe(0)
  expect(() => evaluateFormula("process.exit(1)", {})).toThrow()
  expect(() => synthesizeEvaluatorFromPrompt("constructor.constructor('x')()")).toThrow()
})
const ctx = (over: Partial<EvalContext> = {}): EvalContext => ({
  source: "depot",
  id: "t",
  instruction: "go",
  start: { x: 0, z: 0, yaw: 0 },
  final: { x: 0, z: 3, yaw: 0.2 },
  track: [
    { x: 0, z: 1 },
    { x: 0, z: 3 },
  ],
  goal: { x: 0, z: 5, tolerance: 1, yaw: 0 },
  trackGoalDist: [5, 4, 2],
  finalGoalDist: 2,
  reference: null,
  shortest: 5,
  reason: "stop",
  travel: 3,
  collisions: 0,
  elapsed: 4,
  steps: 3,
  maxSteps: 10,
  energyWh: null,
  meanLatencyMs: 1,
  ...over,
})
test("evaluator state stays empty until a metric is switched on, then runs presets, formulas and scripts", async () => {
  const ev = scratch("vln-eval-")
  expect(enabledEvaluators(ev)).toEqual([])
  expect(existsSync(join(ev, "state.json"))).toBe(false)
  expect(listEvaluators(ev).find((d) => d.id === "oe")?.enabled).toBe(false)
  toggleEvaluator("oe", true, ev)
  saveFormulaEvaluator({ ...synthesizeEvaluatorFromPrompt("elapsed <= 20 ? 1 : 0", "quick"), enabled: true }, ev)
  await uploadScriptEvaluator(
    {
      filename: "bonus.mjs",
      contentBase64: b64(
        `export const METRICS=[{id:"half",name:"Half steps",direction:"higher"}];export function evaluate(ctx){return {half:ctx.steps/ctx.maxSteps}}`,
      ),
    },
    ev,
  )
  const on = enabledEvaluators(ev)
  expect(on.map((d) => d.id).sort()).toEqual(["half", "oe", "quick"])
  const rows = await evaluateContexts([ctx(), ctx({ trackGoalDist: [5, 1.5, 3], finalGoalDist: 3 })], on, ev)
  expect(rows[0].oe).toBeCloseTo(2, 6)
  expect(rows[1].oe).toBeCloseTo(1.5, 6)
  expect(rows[0].quick).toBe(1)
  expect(rows[0].half).toBeCloseTo(0.3, 6)
  await expect(uploadScriptEvaluator({ filename: "../x.mjs", contentBase64: b64("x") }, ev)).rejects.toThrow()
  await expect(uploadScriptEvaluator({ filename: "broken.mjs", contentBase64: b64("export const x=1") }, ev)).rejects.toThrow()
  expect(existsSync(join(ev, "broken.mjs"))).toBe(false)
})
test.skipIf(!pythonPath())(
  "a Python evaluator can declare its own metrics",
  async () => {
    const ev = scratch("vln-eval-py-")
    await uploadScriptEvaluator(
      {
        filename: "py_metric.py",
        contentBase64: b64(
          `METRICS=[{"id":"py_travel","name":"Travel x2"}]\ndef evaluate(ctx):\n    return {"py_travel": ctx["travel"]*2}\n`,
        ),
      },
      ev,
    )
    const rows = await evaluateContexts([ctx()], enabledEvaluators(ev), ev)
    expect(rows[0].py_travel).toBe(6)
  },
  20000,
)
test("a custom command suite carries the user's text and custom metrics through export and validation", async () => {
  const ev = scratch("vln-eval-run-")
  toggleEvaluator("oe", true, ev)
  toggleEvaluator("oe_yaw", true, ev)
  const algos = scratch("vln-custom-algos-")
  writeFileSync(join(algos, "walker.mjs"), STOPPER)
  writeFileSync(join(algos, "idle.mjs"), `export const SENSORS=[];export function act(){return "STOP"}`)
  const list = listAlgorithms(algos)
  const tasks = buildCustomDepotTasks([{ seed: 4101, layout: "open", instruction: "请开到蓝色门前停下 <b>" }])
  const bundle = await compare({
    id: newId(),
    suite: "custom",
    candidate: selectAlgorithm("local/walker.mjs", list, true),
    baseline: selectAlgorithm("local/idle.mjs", list, true),
    customTasks: tasks,
    evaluators: enabledEvaluators(ev),
    timeoutMs: 4000,
    reuse: true,
    signal: signal(),
  })
  expect(bundle.suite).toBe("custom")
  expect(bundle.customTasks).toHaveLength(1)
  expect(bundle.customMetrics?.map((m) => m.id)).toEqual(["oe", "oe_yaw"])
  const episode = bundle.pairs[0].candidate
  expect(typeof episode.customScores?.oe).toBe("number")
  expect(typeof episode.customScores?.oe_yaw).toBe("number")
  const saved = validateBundle(JSON.parse(JSON.stringify(bundle)))
  expect(saved.customMetrics).toHaveLength(2)
  expect(summaryCsv(saved)).toContain("oe")
  expect(episodesCsv(saved)).toContain("oe_yaw")
  const html = reportHtml(saved)
  expect(html).toContain("OE")
  expect(html).toContain("&lt;b&gt;")
  const clean = await compare({
    id: newId(),
    suite: "custom",
    candidate: selectAlgorithm("local/walker.mjs", list, true),
    baseline: selectAlgorithm("local/idle.mjs", list, true),
    customTasks: tasks,
    evaluators: [],
    timeoutMs: 4000,
    reuse: true,
    signal: signal(),
  })
  expect(clean.customMetrics).toBeUndefined()
  expect(clean.pairs[0].candidate.customScores).toBeUndefined()
}, 30000)

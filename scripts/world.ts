import { parseArgs } from "node:util"
import { resolve, join } from "node:path"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { spawn } from "node:child_process"
import { chromium, type Page } from "playwright"
import { build, preview } from "vite"
import { BIOMES, type Biome } from "../src/core/config"
import { conditions, MAX_FIELD_STEPS, type Round, type WorldResult } from "../src/field/types"
import { feedback, summarize } from "../src/field/summary"
import { seriesHtml, summaryCsv } from "../src/field/report"
import { listAlgorithms, selectAlgorithm, root, folder, pythonPath } from "./vln/discovery"
import { packDirectory } from "./field/dataset"
import { readWorld, worldFolder, sequenceRows, reviewHtml } from "./field/archive"
import { verifyDirectory } from "./verify-world"

// This command goes through the same page, worker, WebGL camera and local
// controller service as interactive driving. It cannot inject algorithms via URL.
const { values: o } = parseArgs({
  options: {
    agent: { type: "string", default: "field" },
    baseline: { type: "string" },
    scenario: { type: "string", default: "world" },
    biome: { type: "string", default: "Grassland" },
    seed: { type: "string", default: "42" },
    rounds: { type: "string", default: "1" },
    mode: { type: "string" },
    goal: { type: "string", default: "pad-blue" },
    via: { type: "string" },
    weather: { type: "string", default: "Clear" },
    instruction: { type: "string" },
    prompt: { type: "string", default: "route" },
    search: { type: "boolean" },
    parking: { type: "boolean" },
    video: { type: "boolean" },
    speed: { type: "string" },
    lang: { type: "string", default: "en" },
    steps: { type: "string", default: "72" },
    timeout: { type: "string", default: "30000" },
    quality: { type: "string", default: "Medium" },
    cycle: { type: "boolean" },
    "cycle-goals": { type: "boolean" },
    far: { type: "boolean" },
    help: { type: "boolean" },
    list: { type: "boolean" },
    bundle: { type: "boolean" },
    installed: { type: "boolean" },
    open: { type: "boolean" },
    "no-verify": { type: "boolean" },
    "no-build": { type: "boolean" },
  },
})
const entries = listAlgorithms()
if (o.list || o.help) {
  console.log("Registered controllers")
  for (const a of entries) console.log(" ", a.id, " · ", a.name, " · ", a.kind)
  if (o.help)
    console.log(`
npm run world -- --agent field --baseline odometry --scenario all --rounds 5 --lang zh
  --scenario room|world|changing|all        --mode independent|continuous
  --biome ${BIOMES.join("|")}
  --weather ${conditions.join("|")}      --cycle  Rotate independent terrain starts
  --rounds 1|2|3|5|8|10|20|50|100|0        0 runs until Ctrl+C
  --seed 42  --steps 72  --timeout 30000    Per-step timeout in ms
  --goal pad-blue|pad-orange|pad-green|free  --via pad-orange  --far
  --cycle-goals  Alternate available colored stations each round
  --instruction "..."  Single-trial custom prompt, quoted
  --prompt goal|route   Goal only or route directions (CLI default)
  --search              Place station signs outside the initial camera view
  --parking             Include where to stop in the goal-only sentence
  --video               Save the visible drive as WebM (Playwright FFmpeg)
  --speed 1|2|5|10      Playback speed. Default 2 with video, 10 otherwise.
  --quality Low|Medium|High|Research         --lang en|zh
  --bundle  Verify and export trials.zip     --open  Open the report on Windows
  --installed  Use the only installed entry, or the demo when the folder is empty
  --no-build  Use an existing build           --no-verify  Skip the independent replay
Local trusted code only. This command uses headless Chrome with WebGL 2. Outputs are saved per trial.`)
  process.exit(0)
}
function select(name: string) {
  const installed = entries.find(
    (e) => !e.example && (resolve(name) === e.path || resolve(name) === resolve(folder, e.name)),
  )
  if (installed) return installed
  return selectAlgorithm(entries.some((e) => e.id === name) ? name : "local/" + name, entries, true)
}
function requireOption(ok: unknown, name: string) {
  if (!ok) throw Error("Invalid " + name + ". See npm run world -- --help.")
}
if (o.installed) {
  const local = entries.filter((e) => !e.example)
  if (local.length > 1)
    throw Error(
      "Multiple entries. Drag one registered policy onto Run-VLN-World.cmd or select B in VLN Drive.",
    )
  o.agent = local[0]?.id ?? "field"
  o.baseline ??= local.length ? "field" : "odometry"
}
const b = select(o.agent),
  a = o.baseline ? select(o.baseline) : undefined
if ((b.kind === "python" || a?.kind === "python") && !pythonPath())
  throw Error("Set EVOTERRA_PYTHON to a Python interpreter before running this policy.")
o.agent = b.id
if (a) o.baseline = a.id
const n = Number(o.rounds),
  steps = Number(o.steps),
  seed = Number(o.seed),
  timeout = Number(o.timeout)
const scenarios = o.scenario === "all" ? ["room", "world", "changing"] : [o.scenario]
requireOption(b.path !== a?.path, "controller pair")
requireOption(!o.bundle || (!o["no-verify"] && n > 0), "bundle settings (use a finite, verified run)")
requireOption(
  scenarios.every((s) => ["room", "world", "changing"].includes(s)),
  "scenario",
)
requireOption(BIOMES.includes(o.biome as Biome), "biome")
requireOption(
  conditions.some((w) => w === o.weather),
  "weather",
)
requireOption(["zh", "en"].includes(o.lang), "language")
requireOption(["goal", "route"].includes(o.prompt), "prompt style")
requireOption(!o.search || o.goal.startsWith("pad-"), "search requires a station")
requireOption(
  !o.parking || (o.prompt === "goal" && o.goal.startsWith("pad-") && !o.instruction),
  "parking requires a generated sign goal",
)
requireOption(!o.speed || ["1", "2", "5", "10"].includes(o.speed), "display speed")
requireOption(!o.video || n === 1, "record one trial per scene")
requireOption(["Low", "Medium", "High", "Research"].includes(o.quality), "quality")
requireOption(
  [0, 1, 2, 3, 5, 8, 10, 20, 50, 100].includes(n) && !(n === 0 && scenarios.length > 1),
  "round count",
)
requireOption(!o.mode || ["independent", "continuous"].includes(o.mode), "mode")
requireOption(!o.cycle || (n !== 1 && o.mode !== "continuous" && o.scenario !== "room"), "cycle")
requireOption(!o["cycle-goals"] || (n !== 1 && o.goal.startsWith("pad-")), "goal sequence")
requireOption(
  !o.instruction || (n === 1 && o.instruction.trim() && o.instruction.length <= 800),
  "instruction",
)
requireOption(o.goal !== "free" || (n === 1 && o.instruction && !o.via), "free instruction")
requireOption(!o.far || o.scenario !== "room", "room distance")
requireOption(Number.isInteger(seed) && Math.abs(seed) <= 2147483647, "seed")
requireOption(Number.isInteger(timeout) && timeout >= 50 && timeout <= 600000, "timeout")
requireOption(Number.isInteger(steps) && steps >= 1 && steps <= MAX_FIELD_STEPS, "step budget")
const rootOut = resolve(
  worldFolder,
  "summaries",
  new Date().toISOString().replace(/[-:.]/g, "") + "-" + randomUUID().slice(0, 8),
)
if (!o["no-build"]) await build({ logLevel: "error" })
if (!existsSync(resolve(root, "dist", "index.html"))) throw Error("Build with npm run build first.")
mkdirSync(rootOut, { recursive: true })
console.log("Results", rootOut)
const server = await preview({ preview: { host: "127.0.0.1", port: 4198, strictPort: false, open: false } })
// The CLI owns shutdown so Ctrl+C can finish the last receipt and summary
// before closing the page or its local server.
const browser = await chromium
  .launch({ channel: process.env.BROWSER_CHANNEL || "chrome", handleSIGINT: false, handleSIGTERM: false })
  .catch(async (e) => {
    await server.close()
    throw e
  })
const all: Round[] = [],
  verified: Awaited<ReturnType<typeof verifyDirectory>>[] = []
let active: Page | undefined,
  interrupted = false
const stop = () => {
  interrupted = true
  if (active)
    void active
      .getByTestId("world-cancel")
      .click({ timeout: 4000 })
      .catch(() => {})
}
process.once("SIGINT", stop)
process.once("SIGTERM", stop)
function summary(completed: boolean) {
  if (!all.length) return
  const groups = Object.fromEntries(
    scenarios.map((s) => {
      const rows = all.filter((r) => r.setting === s)
      return [
        s,
        {
          candidate: summarize(rows),
          baseline: a ? summarize(rows, "baseline") : undefined,
          feedback: feedback(rows, o.lang === "zh"),
        },
      ]
    }),
  )
  const data = {
    completed,
    requested: n * scenarios.length,
    completedRounds: all.length,
    controller: b.name,
    comparison: a?.name,
    browser: browser.version(),
    settings: o,
    verified,
    groups,
    rows: all,
  }
  writeFileSync(join(rootOut, "results.json"), JSON.stringify(data, null, 2) + "\n")
  writeFileSync(join(rootOut, "summary.csv"), summaryCsv(all))
  writeFileSync(
    join(rootOut, "report.html"),
    completed || interrupted ? reviewHtml(worldFolder, all) : seriesHtml(all),
  )
}
try {
  for (const scenario of scenarios) {
    if (interrupted) break
    const viewport = { width: 1440, height: 960 }
    const page = (active = await browser.newPage({
      viewport,
      recordVideo: o.video ? { dir: rootOut, size: viewport } : undefined,
    }))
    const recording = page.video()
    page.setDefaultTimeout(35000)
    page.on("pageerror", (e) => console.error(e.message))
    const test = (name: string) => page.getByTestId(name)
    const selectOpt = (label: string, value: string) =>
      page.getByLabel(label, { exact: true }).selectOption(value)
    const ready = async () => {
      await page.locator('[data-testid="world-run"]:enabled,.fd-note.error,.fd-warning').first().waitFor()
    }
    const params = new URLSearchParams({
      drive: "",
      seed: o.seed,
      scene: scenario,
      biome: o.biome,
      lang: o.lang,
      prompt: o.prompt,
      agent: b.id,
      base: a?.id ?? "",
    })
    if (o.search) params.set("search", "1")
    if (o.parking) params.set("parking", "1")
    await page.goto(server.resolvedUrls!.local[0] + "?" + params)
    await test("world-run").waitFor()
    await page.waitForFunction(() => !!document.querySelector('select[aria-label="World candidate"] option'))
    await selectOpt("Simulation speed", o.speed ?? (o.video ? "2" : "10"))
    if (scenario !== "room" && o.weather !== "Clear") {
      await selectOpt("World weather", o.weather)
      await ready()
    }
    if (scenario !== "room" && o.far) {
      await test("world-range").click()
      await ready()
    }
    const goal = o.goal === "free" ? "" : o.goal
    const targets = await page
      .locator('[aria-label="World goal"] option')
      .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value))
    if (!targets.includes(goal))
      throw Error("Missing target " + goal + " in " + scenario + ". Available: " + targets.join(", "))
    await selectOpt("World goal", goal)
    if (o.via) await selectOpt("World waypoint", o.via)
    await page.getByLabel("World step budget").fill(String(steps))
    // A custom scored instruction locks the UI to a single trial. Set the
    // count first and let the asynchronous goal preview settle before editing.
    if (goal) await selectOpt("World rounds", String(n))
    if (o.instruction) {
      if (goal) await ready()
      await page.getByLabel("World instruction").fill(o.instruction)
    }
    if (n !== 1) {
      const mode = o.mode ?? (scenario === "changing" ? "continuous" : "independent")
      await selectOpt("World continuation", mode)
      if (mode === "independent" && o.cycle && scenario !== "room")
        await page.getByLabel("Cycle terrains").check()
      if (o["cycle-goals"]) await page.getByLabel("Cycle goals").check()
    }
    if (timeout !== 30000 || o.quality !== "Medium") {
      await page.locator(".fd-part details").last().locator("summary").click()
      await selectOpt("World quality", o.quality)
      await page.locator(".fd-part details input[type=number]").fill(String(timeout / 1000))
    }
    await page.screenshot({ path: join(rootOut, scenario + "-preview.png") })
    if (
      (await page.getByLabel("World candidate", { exact: true }).inputValue()) !== b.id ||
      (await page.getByLabel("World baseline", { exact: true }).inputValue()) !== (a?.id ?? "")
    )
      throw Error("Controller selection changed.")
    console.log(scenario, b.name, "vs", a?.name ?? "no comparison")
    const job: string[] = []
    const pending = new Set<Promise<void>>()
    let successes = 0,
      scored = 0
    page.on("response", (r) => {
      if (!r.url().endsWith("/world/end") || !r.ok()) return
      const handle = (async () => {
        const data = (await r.json()) as { result?: WorldResult }
        if (!data.result) return
        const result = data.result
        job.push(result.id)
        if (result.candidate.grade.success !== null) scored++
        if (result.candidate.grade.success) successes++
        console.log(
          scenario,
          result.sequence.index,
          result.id,
          result.candidate.grade.outcome,
          Math.round(result.candidate.trip.travel * 100) / 100,
          "m",
          scored
            ? "B " + successes + "/" + scored + " (" + ((successes / scored) * 100).toFixed(1) + "%)"
            : "unscored",
        )
      })().catch((e) => {
        if (!interrupted) console.error(String(e))
      })
      pending.add(handle)
      void handle.finally(() => pending.delete(handle))
    })
    if (interrupted) break
    await test("world-run").click()
    await page
      .locator(
        '[data-testid="world-outcome"],.fd-note.error,.fd-note:not(.error) + .fd-body:has(+ .fd-foot [data-testid="world-run"])',
      )
      .first()
      .waitFor({ timeout: 0 })
    await Promise.all(pending)
    const failure = await page
      .locator(".fd-note.error")
      .first()
      .textContent({ timeout: 100 })
      .catch(() => null)
    const id =
      (await test("world-outcome")
        .getAttribute("data-id", { timeout: 250 })
        .catch(() => null)) ?? job.at(-1)
    await page.screenshot({ path: join(rootOut, scenario + "-result.png") })
    if (id) {
      const rows = sequenceRows(worldFolder, id)
      for (const [index, row] of rows.entries()) {
        const r = readWorld(worldFolder, row.id)
        if (
          r.candidate.controller.sha256 !== b.hash ||
          r.baseline?.controller.sha256 !== a?.hash ||
          r.setting !== scenario
        )
          throw Error("Controller or scene changed during the job.")
        all.push(row)
        if (!o["no-verify"]) verified.push(await verifyDirectory(worldFolder, row.id, rows[index + 1]))
      }
      console.log(feedback(rows, o.lang === "zh"))
    }
    summary(false)
    if (!interrupted && (failure || !id || job.length !== n))
      throw Error(failure || "Incomplete navigation series.")
    await page.close()
    if (recording) {
      const file = join(rootOut, scenario + "-drive.webm")
      await recording.saveAs(file)
      await recording.delete()
      console.log("Recorded", file)
    }
    active = undefined
  }
  summary(!interrupted)
  if (interrupted) process.exitCode = 130
  if (!interrupted && o.bundle) await packDirectory(rootOut)
  if (all.length) {
    const file = join(rootOut, "report.html")
    console.log("Open", file)
    if (o.open && process.platform === "win32" && process.env.EVOTERRA_NO_OPEN !== "1") {
      const view = spawn("explorer.exe", [file], { detached: true, windowsHide: true, stdio: "ignore" })
      view.once("error", () => console.log("Open report.html in the summary directory."))
      view.unref()
    }
  }
} finally {
  process.removeListener("SIGINT", stop)
  process.removeListener("SIGTERM", stop)
  await browser.close()
  await server.close()
}

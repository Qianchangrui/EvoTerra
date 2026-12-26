import assert from "node:assert/strict"
import { basename, join, resolve, relative } from "node:path"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
  existsSync,
} from "node:fs"
import { chromium, type Page } from "playwright"
import { preview } from "vite"
import { unzipSync, strFromU8 } from "fflate"
import { folder, pythonPath } from "./vln/discovery"
import { readWorld, storedRows, sequenceRows, readPart } from "./field/archive"
import { verifyDirectory } from "./verify-world"
import { checkDataset } from "./field/dataset"
import { summarize } from "../src/field/summary"

mkdirSync(".local", { recursive: true })
const out = mkdtempSync(resolve(".local", "world-browser-"))
const dir = (process.env.EVOTERRA_WORLD_RESULTS = join(out, "runs"))
const server = await preview({ preview: { host: "127.0.0.1", port: 4197, strictPort: false } })
const base = server.resolvedUrls!.local[0]
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" })
const context = await browser.newContext({ viewport: { width: 1440, height: 956 }, acceptDownloads: true })
const errors: string[] = [],
  screens: string[] = [],
  ids: string[] = []
let page: Page
const observed = new WeakSet<Page>()
function observe(p: Page) {
  page = p
  if (observed.has(p)) return
  observed.add(p)
  p.setDefaultTimeout(22000)
  p.on("pageerror", (e) => errors.push(e.message))
  p.on("response", (r) => {
    if (r.status() < 400) return
    const path = new URL(r.url()).pathname
    errors.push(r.status() + " " + path)
    void r
      .text()
      .then((body) => console.error(r.status(), path, body.slice(0, 300)))
      .catch(() => {})
  })
  p.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("CANCELED")) errors.push(m.text().slice(0, 200))
  })
}
observe(await context.newPage())
const label = (name: string) => page.getByLabel(name, { exact: true })
const button = (name: string) => page.getByRole("button", { name, exact: true })
const test = (s: string) => page.getByTestId(s)
const click = (name: string) => test(name).click()
const select = (name: string, value: string) => label(name).selectOption(value)
const time = async () =>
  Number(await page.locator("time[data-simulation-seconds]").getAttribute("data-simulation-seconds"))
async function checkModes(active: string, zh = false) {
  const nav = page.getByRole("navigation", { name: zh ? "模式切换" : "Simulation modes" })
  await nav.waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.deepEqual(await nav.locator(":scope > *").allInnerTexts(), [
    "VLN Lab",
    "VLN Drive",
    zh ? "开放世界探索" : "Open World",
  ])
  assert.equal(await nav.locator('[aria-current="page"]').innerText(), active)
  const fits = await nav.evaluate((node) => {
    const header = node.closest("header")!
    return [header, node, ...node.children].every(
      (el) =>
        el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
    )
  })
  assert.ok(fits, "All mode names should be visible in " + active)
}
const shot = async (name: string) => {
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(out, name + ".png") })
  screens.push(name)
  if (await page.locator(".fd").count()) {
    const size = await page.locator(".fd").evaluate((e) => [e.clientWidth, e.scrollWidth])
    assert.ok(size[1] <= size[0] + 1, "Panel overflow at " + name + ": " + size)
    const bodySize = await page.locator(".fd-body").evaluate((e) => [e.clientWidth, e.scrollWidth])
    assert.ok(bodySize[1] <= bodySize[0] + 1, "Body overflow at " + name + ": " + bodySize)
  }
}
async function ready() {
  await test("world-run").waitFor()
  await page.locator('[data-testid="world-run"]:enabled,.fd-note.error').first().waitFor()
  if (await page.locator(".fd-note.error").count()) throw Error(await page.locator(".fd-note").innerText())
}
async function finished() {
  await page.locator('[data-testid="world-outcome"],.fd-note.error').first().waitFor({ timeout: 180000 })
  if (await page.locator(".fd-note.error").count()) throw Error(await page.locator(".fd-note").innerText())
  const id = (await test("world-outcome").getAttribute("data-id"))!
  const data = readWorld(dir, id)
  ids.push(id)
  console.log(
    id,
    data.setting,
    data.sequence.index,
    data.candidate.grade.outcome,
    data.candidate.trip.travel.toFixed(1) + " m",
  )
  return data
}
async function retest() {
  await button("Retest").click()
  await test("world-run").waitFor()
}
const py = !!pythonPath()
const source = py
  ? `
import time
class Agent:
    def reset(self):
        self.prompt=None
    def on_instruction(self,text):
        assert self.prompt is None
        self.prompt=text
    def act(self,obs):
        assert self.prompt and 'instruction' not in obs
        assert 'rgb' not in obs and len(obs['depth_mm'])==15360 and len(obs['lidar'])==108
        assert not ({'x','z','pose','goal','target','reference','map','seed','role','world'} & obs.keys())
        if not obs['step']: time.sleep(.45)
        return 'MOVE_FORWARD' if obs['step'] < 3 else 'STOP'
`
  : `
export class Agent {
  on_instruction(text){if(this.text)throw Error("duplicate");this.text=text}
  async act(obs){
    if(!this.text||"instruction" in obs||"rgb" in obs||obs.depth_mm.length!==15360||obs.lidar.length!==108||obs.goal||obs.reference)throw Error("wrong inputs")
    if(!obs.step)await new Promise(r=>setTimeout(r,450))
    return obs.step<3?"MOVE_FORWARD":"STOP"
  }
}
`
const fixture = mkdtempSync(join(folder, "Drive QA 模型 ")),
  entry = join(fixture, py ? "agent.py" : "agent.mjs")
const selected = "local/" + basename(fixture)
try {
  console.log("Artifacts", out)
  await page!.goto(base + "?vln")
  await button("Refresh algorithms").waitFor()
  await checkModes("VLN Lab")
  writeFileSync(entry, source, { flag: "wx" })
  await button("Refresh algorithms").click()
  await select("Candidate algorithm", selected)
  await select("Baseline algorithm", "depth")
  await button("Check one step").click()
  await page!.locator(".v-checked").waitFor()
  assert.match(await page!.locator(".v-checked").innerText(), /Depth \+ LiDAR/)
  const popup = page!.waitForEvent("popup")
  await page!.getByRole("link", { name: "VLN Drive" }).click()
  const original = page!
  observe(await popup)
  await ready()
  await checkModes("VLN Drive")
  assert.equal(await label("World candidate").inputValue(), selected)
  assert.equal(await label("World baseline").inputValue(), "depth")
  const back = page!.waitForEvent("popup")
  await page!.getByRole("link", { name: "VLN Lab" }).click()
  const fromWorld = await back
  await fromWorld
    .locator('select[aria-label="Candidate algorithm"] option[value="depth"]')
    .waitFor({ state: "attached" })
  assert.equal(await fromWorld.getByLabel("Candidate algorithm").inputValue(), selected)
  assert.equal(await fromWorld.getByLabel("Baseline algorithm").inputValue(), "depth")
  await fromWorld.close()
  await click("world-inspect")
  await test("sensor-check").waitFor()
  assert.match(await test("sensor-check").innerText(), /RGB OFF/)
  await select("Simulation speed", "10")
  await label("World step budget").fill("5")
  await click("world-run")
  await test("world-live").waitFor()
  const fixtureRun = await finished()
  assert.deepEqual(fixtureRun.candidate.controller.sensors, ["depth_mm", "lidar"])
  assert.equal(fixtureRun.candidate.controller.sensorSource, "detected")
  assert.equal(fixtureRun.candidate.controller.instructionMode, "callback")
  assert.equal(fixtureRun.candidate.predictions[0].depthHash, fixtureRun.baseline!.predictions[0].depthHash)
  assert.equal(fixtureRun.candidate.predictions[0].rgbHash, undefined)
  assert.equal(fixtureRun.candidate.predictions[0].laser!.lidar.length, 108)
  assert.ok(fixtureRun.candidate.trip.travel > 1.5)
  await page!.close()
  observe(original)
  await page!.setViewportSize({ width: 1180, height: 721 })
  await page!.goto(base + "?seed=42&pause&lang=zh")
  await checkModes("开放世界探索", true)
  const start = await time()
  await button("VLN Drive").click()
  await ready()
  await checkModes("VLN Drive", true)
  await page!.setViewportSize({ width: 390, height: 844 })
  await checkModes("VLN Drive", true)
  await button("开放世界探索").click()
  await button("VLN Drive").waitFor()
  await checkModes("开放世界探索", true)
  assert.equal(await time(), start)
  assert.ok(await button("Resume").isVisible())
  await page!.setViewportSize({ width: 1440, height: 956 })
  await page!.goto(base + "?seed=42&pause&lang=en")
  await button("VLN Drive").waitFor()
  await checkModes("Open World")
  const before = await time()
  await button("VLN Drive").click()
  await ready()
  if ((await label("World candidate").locator('option[value^="local/"]').count()) === 1)
    assert.equal(await label("World candidate").inputValue(), selected)
  await select("World candidate", selected)
  // Reorder two real requests deterministically. A delayed open must never
  // take over the freshly released runner after its cancel has arrived.
  const lateOpen = page!.waitForResponse("**/__vln/world/open")
  await page!.route(
    "**/__vln/world/open",
    async (route) => {
      const stopped = page!.waitForResponse("**/__vln/world/cancel")
      await click("world-cancel")
      await stopped
      await route.continue()
    },
    { times: 1 },
  )
  await click("world-run")
  assert.deepEqual(await (await lateOpen).json(), { canceled: true })
  await ready()
  assert.equal(storedRows(dir).length, 1)
  await click("world-run")
  await test("policy-frames").waitFor()
  const frozen = await time()
  await page!.waitForTimeout(140)
  assert.equal(await time(), frozen)
  await button("Pause").click()
  await page!.waitForTimeout(600)
  assert.equal(await time(), frozen)
  assert.ok(await button("Open World").isDisabled(), "Keep the active drive intact")
  await page!.getByTitle("Advance one VLN decision").click()
  await page!.waitForFunction(
    (v) => Number(document.querySelector("time")?.getAttribute("data-simulation-seconds")) === v + 0.5,
    frozen,
  )
  await click("world-cancel")
  await ready()
  assert.equal(storedRows(dir).length, 1)
  await click("world-return")
  await button("VLN Drive").waitFor()
  assert.equal(await time(), before)
  await page!.goto(base + "?drive&seed=42&biome=Grassland&agent=field")
  await ready()
  assert.equal(await label("World instruction").inputValue(), "Find the blue sign.")
  await label("Include parking instruction").check()
  assert.equal(
    await label("World instruction").inputValue(),
    "Find the blue sign and stop in the circle in front of it.",
  )
  await label("Include parking instruction").uncheck()
  await select("World goal", "pad-orange")
  await ready()
  assert.match(await label("World instruction").inputValue(), /orange sign/)
  await label("World instruction").fill("Find that orange board for me.")
  await label("Start with signs out of view").check()
  await ready()
  assert.equal(await label("World goal").inputValue(), "pad-orange")
  assert.equal(await label("World instruction").inputValue(), "Find that orange board for me.")
  await label("Start with signs out of view").uncheck()
  await ready()
  await select("World goal", "pad-blue")
  await ready()
  assert.equal(await label("World instruction").inputValue(), "Find the blue sign.")
  await click("prompt-route")
  assert.match(await label("World instruction").inputValue(), /about [0-9]+ m/)
  await test("global-line").waitFor()
  await shot("field")
  await select("World baseline", "odometry")
  await select("Simulation speed", "10")
  await click("world-run")
  await test("policy-frames").waitFor()
  await button("Satellite").click()
  const first = await finished()
  assert.equal(first.candidate.grade.success, true)
  assert.ok(first.candidate.grade.replans > 4)
  assert.equal(first.candidate.predictions.length, first.candidate.trip.steps.length)
  assert.ok(first.baseline)
  assert.equal(first.baseline.trip.steps[0].time, first.candidate.trip.steps[0].time)
  assert.deepEqual(first.baseline.trip.steps[0].reference, first.candidate.trip.steps[0].reference)
  await button("Expand route map").click()
  await label("Review decision").fill("2")
  await page!.locator('.fd-scrub canvas[aria-label="RGB"]').waitFor()
  await page!.locator('.fd-scrub canvas[aria-label="Depth · 16 bit"]').waitFor()
  assert.equal(await page!.locator('.fd-scrub [role="alert"]').count(), 0)
  await shot("review")
  await click("world-closest")
  assert.ok(+(await label("Review decision").inputValue()) > 0)
  await label("Review decision").fill("1")
  await click("play-trial")
  await page!.waitForFunction(
    () => Number(document.querySelector<HTMLInputElement>('[aria-label="Review decision"]')?.value) > 1,
  )
  await click("play-trial")
  assert.equal(await test("play-trial").getAttribute("aria-pressed"), "false")
  await button("Expand route map").click()
  const download = page!.waitForEvent("download")
  await click("world-download")
  await (await download).saveAs(join(out, "round.zip"))
  const files = unzipSync(readFileSync(join(out, "round.zip")))
  assert.equal(JSON.parse(strFromU8(files["world.json"])).id, first.id)
  assert.ok(files["report.html"] && files["frames.zip"] && files["series.csv"] && files["decisions.jsonl"])
  const png = Object.keys(unzipSync(files["frames.zip"])).filter((p) => p.endsWith(".png"))
  assert.equal(png.length, 2 * first.candidate.predictions.length)
  assert.ok(png.every((p) => p.startsWith("candidate/")))
  await retest()
  await button("First person").click()
  await select("World baseline", "")
  await click("world-run")
  const again = await finished()
  assert.equal(first.candidate.predictions[0].rgbHash, again.candidate.predictions[0].rgbHash)
  assert.equal(first.candidate.predictions[0].depthHash, again.candidate.predictions[0].depthHash)
  assert.deepEqual(first.candidate.trip, again.candidate.trip)
  await retest()
  await click("scene-room")
  await ready()
  await shot("studio")
  await click("world-run")
  const room = await finished()
  assert.equal(room.setting, "room")
  assert.equal(room.candidate.grade.success, true)
  await retest()
  await click("scene-changing")
  await ready()
  await select("World rounds", "3")
  await select("World baseline", "odometry")
  await label("World step budget").fill("36")
  await button("Follow").click()
  await click("world-run")
  await test("policy-frames").waitFor()
  await shot("policy")
  const final = await finished()
  const series = sequenceRows(dir, final.id)
  assert.equal(series.length, 3)
  const totals = summarize(series)
  assert.equal(totals.scored, 3)
  assert.equal(totals.sr, totals.successes / 3)
  for (let n = 1; n < series.length; n++) {
    const prev = readWorld(dir, series[n - 1].id),
      next = readWorld(dir, series[n].id)
    assert.deepEqual(prev.candidate.trip.final, next.start)
    assert.equal(prev.tick + Math.round(prev.candidate.trip.elapsed * 60), next.tick)
    assert.ok(next.events && next.source === "endpoint")
  }
  assert.ok(series.some((r) => readWorld(dir, r.id).candidate.trip.events.length > 0))
  const review = await context.newPage()
  await review.goto((await import("node:url")).pathToFileURL(join(dir, final.id, "series.html")).href)
  assert.equal(await review.locator(".trials details").count(), 3)
  await review.locator("#failed").check()
  assert.equal(await review.locator(".trials details:visible").count(), 3 - totals.successes)
  await review.close()
  await shot("changing")
  await retest()
  await click("scene-world")
  await ready()
  await select("World baseline", "")
  await select("World rounds", "2")
  await select("World continuation", "independent")
  await label("Cycle terrains").check()
  await label("World step budget").fill("3")
  await click("world-run")
  const varying = await finished()
  const list = sequenceRows(dir, varying.id)
  assert.deepEqual(
    list.map((r) => r.seed),
    [42, 43],
  )
  assert.deepEqual(
    list.map((r) => r.biome),
    ["Grassland", "Forest"],
  )
  await retest()
  await select("World goal", "")
  await label("World instruction").fill("Drive forward for a moment.")
  await select("World candidate", "odometry")
  await click("world-run")
  const free = await finished()
  assert.equal(free.candidate.grade.success, null)
  // Run until interrupted. Count only complete receipts and ensure that the
  // live service releases the controller for subsequent drives.
  await page!.goto(base + "?drive&scene=changing&seed=42&agent=odometry&lang=en")
  await ready()
  await select("Simulation speed", "10")
  await select("World rounds", "0")
  await label("World step budget").fill("2")
  // Stop when the third receipt is on disk, before it has reached the UI.
  // The totals after cancellation must still include this complete trial.
  let receipts = 0
  await page!.route(
    "**/__vln/world/end",
    async (route) => {
      const response = await route.fetch()
      if (++receipts === 3) {
        const canceled = page!.waitForResponse("**/__vln/world/cancel")
        await click("world-cancel")
        const receipt = await (await canceled).json()
        assert.equal(receipt.completed.id, (await response.json()).result.id)
      }
      await route.fulfill({ response })
    },
    { times: 3 },
  )
  await click("world-run")
  await test("world-totals").getByText("3 complete", { exact: true }).waitFor()
  await ready()
  const stopped = storedRows(dir).filter((r) => r.sequence.total === 0)
  assert.equal(stopped.length, 3)
  assert.equal(new Set(stopped.map((r) => r.sequence.id)).size, 1)
  assert.equal(
    await test("world-totals")
      .getByText(stopped.length + " complete", { exact: true })
      .count(),
    1,
  )
  assert.ok(stopped.every((r) => !existsSync(join(dir, r.id, "series.json"))))
  const saving = page!.waitForEvent("download")
  await button("All rows").click()
  const csv = await saving
  assert.equal(
    readFileSync((await csv.path())!, "utf8")
      .trimEnd()
      .split("\r\n").length,
    stopped.length + 1,
  )
  await shot("interrupted")
  // This regression checks two movement decisions per task. The no-camera
  // odometry demo deliberately stops on a goal without metric directions.
  await page!.goto(base + "?drive&seed=42&agent=odometry&lang=en&prompt=route")
  await ready()
  await select("Simulation speed", "10")
  await label("World step budget").fill("2")
  await page!.locator(".fd-cohort summary").click()
  await select("Trials per scene", "2")
  await click("world-cohort")
  const cohort = await finished()
  const joint = sequenceRows(dir, cohort.id)
  assert.deepEqual(
    joint.map((r) => r.setting),
    ["room", "room", "world", "world", "changing", "changing"],
  )
  assert.deepEqual(
    joint.map((r) => r.seed),
    [42, 43, 42, 43, 42, 42],
  )
  assert.deepEqual(
    joint.map((r) => r.biome),
    ["Warehouse", "Warehouse", "Grassland", "Forest", "Grassland", "Grassland"],
  )
  assert.deepEqual(
    joint.map((r) => r.goal),
    ["pad-blue", "pad-orange", "pad-blue", "pad-orange", "pad-blue", "pad-orange"],
  )
  assert.deepEqual(cohort.start, readWorld(dir, joint[4].id).candidate.trip.final)
  assert.equal(await page!.locator(".fd-groups>div").count(), 3)
  await shot("three-scenes")
  const downloadSeries = page!.waitForEvent("download")
  await click("world-series-zip")
  const jointPackage = await downloadSeries
  await jointPackage.saveAs(join(out, "series.zip"))
  const checkedSeries = await checkDataset(readFileSync(join(out, "series.zip")))
  assert.equal(checkedSeries.trials, 6)
  assert.equal(checkedSeries.actions, 12)
  const grid = test("world-trials")
  assert.equal(await grid.locator("[data-trial]").count(), 6)
  assert.match(await test("world-streak").innerText(), /1–2/)
  await click("world-failed-only")
  assert.equal(await grid.locator("[data-trial]").count(), 6)
  await click("world-streak")
  await page!.locator(`[data-testid="world-outcome"][data-id="${joint[0].id}"]`).waitFor()
  assert.equal(await test("world-failed-only").getAttribute("aria-pressed"), "true")
  await grid.locator('[data-trial="4"]').click()
  await page!.locator(`[data-testid="world-outcome"][data-id="${joint[3].id}"]`).waitFor()
  assert.equal(await grid.locator('[aria-current="true"]').getAttribute("data-trial"), "4")
  assert.equal(await page!.locator("header .seed b").innerText(), String(joint[3].seed))
  assert.equal(
    await test("world-recorded-duration").innerText(),
    "B · " + joint[3].candidate.seconds.toFixed(1) + " s",
  )
  // Weather particles use PointsMaterial. A spectator resize cannot change
  // the footprint of snow on the 160 x 96 policy camera.
  const snowy = []
  for (const [width, height] of [
    [1440, 960],
    [1100, 688],
  ]) {
    await page!.setViewportSize({ width, height })
    await page!.goto(base + "?drive&seed=49&biome=Snow&agent=field&lang=zh")
    await ready()
    await select("Simulation speed", "10")
    await select("World goal", "pad-orange")
    await label("World step budget").fill("12")
    await click("world-run")
    const data = await finished()
    snowy.push(data.candidate.predictions.map((p) => [p.rgbHash, p.depthHash, p.action]))
  }
  assert.deepEqual(snowy[0], snowy[1])
  await page!.setViewportSize({ width: 1440, height: 956 })
  // Fix the starting map for this boundary check. The independent cohort
  // above finishes on a different seed and terrain. An algorithm may still
  // miss its destination after crossing a physical chunk boundary.
  await page!.goto(base + "?drive&seed=42&biome=Grassland&agent=odometry&lang=zh&prompt=route")
  await ready()
  await select("Simulation speed", "10")
  await click("world-range")
  await ready()
  await label("World step budget").fill("60")
  await click("world-run")
  const far = await finished()
  assert.ok(far.far && far.candidate.grade.shortest! > 26)
  assert.ok(far.candidate.trip.crossings > 0)
  await page!.reload()
  await ready()
  await click("world-history")
  await page!.locator(".fd-history").first().waitFor()
  assert.equal(
    await page!.locator(".fd-history").count(),
    new Set(storedRows(dir).map((r) => r.sequence.id)).size,
  )
  await page!.locator(".fd-history").first().click()
  await test("world-outcome").waitFor()
  assert.equal(await test("world-outcome").getAttribute("data-id"), far.id)
  await label("Review decision").fill("5")
  await shot("history")
  await button("关闭复盘").click()
  await ready()
  assert.equal(await test("world-totals").count(), 0)
  await click("world-history")
  await label("Import world recording").setInputFiles(join(out, "round.zip"))
  await test("world-outcome").waitFor()
  assert.equal(await test("world-outcome").getAttribute("data-id"), first.id)
  await label("Review decision").fill("2")
  await page!.locator('.fd-scrub canvas[aria-label="Depth · 16 bit"]').waitFor()
  await button("关闭复盘").click()
  await ready()
  await click("world-history")
  await label("Import world recording").setInputFiles({
    name: "not-a-run.zip",
    mimeType: "application/zip",
    buffer: Buffer.from("bad zip"),
  })
  await page!.locator(".fd-note.error").waitFor()
  await button("Dismiss").click()
  await ready()
  await page!.setViewportSize({ width: 390, height: 844 })
  await shot("phone")
  await button("World language").click()
  await page!.setViewportSize({ width: 1280, height: 720 })
  await shot("laptop")
  const checked = []
  for (const row of storedRows(dir)) {
    const verified = await verifyDirectory(dir, row.id)
    checked.push(verified)
    assert.ok(readPart(dir, row.id, "world.json").length > 0)
  }
  assert.deepEqual(errors, [])
  const info = { browser: browser.version(), python: py, screens, series: totals, checked, ids, errors }
  writeFileSync(join(out, "browser.json"), JSON.stringify(info, null, 2) + "\n")
  console.log(
    "Verified",
    checked.length,
    "drives",
    checked.reduce((s, r) => s + r.actions, 0),
    "decisions",
  )
} catch (e) {
  console.error(errors)
  if (!page!.isClosed()) {
    console.log((await page!.locator("body").innerText()).slice(0, 1000))
    await page!.screenshot({ path: join(out, "failure.png") })
  }
  throw e
} finally {
  await browser.close()
  await server.close()
  if (relative(folder, fixture) === basename(fixture) && basename(fixture).startsWith("Drive QA 模型 ")) {
    if (existsSync(entry) && readFileSync(entry, "utf8") === source) unlinkSync(entry)
    if (readdirSync(fixture).length === 0) rmdirSync(fixture)
  }
}

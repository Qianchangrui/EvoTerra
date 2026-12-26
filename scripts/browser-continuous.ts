import assert from "node:assert/strict"
import {
  mkdirSync,
  mkdtempSync,
  existsSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { readWorld } from "./field/archive"
import { preview } from "vite"
import { unzipSync, strFromU8 } from "fflate"
import { launchRoverBrowser } from "./browser-webgl"
import { folder, digest } from "./vln/discovery"
import type { liveReport } from "../src/field/live-report"
import { PART_BYTES } from "../src/vln/package"

mkdirSync(".local", { recursive: true })
const out = mkdtempSync(resolve(".local", "continuous-browser-"))
const fixture = mkdtempSync(join(out, "weight-fixture-"))
const name = basename(fixture),
  model = resolve(folder, name)
const id = "local/" + name
const bytes = 101 * 1024 * 1024 + 13
const code = `import {statSync} from "node:fs"
if(statSync(new URL("./weights.bin",import.meta.url)).size!==${bytes})throw Error("truncated asset")
export const SENSORS=[]
export class Agent {
  reset(){this.n=0}
  on_instruction(text){
    this.n++
    if(text==="keep" && this.n!==2 || text==="reset" && this.n!==1)throw Error("incorrect memory")
    this.task=text
  }
  async act(obs) {
    for(const key of ["goal","pose","reference","instruction","rgb","depth_mm","lidar","target","seed","route"])
      if(key in obs)throw Error("unexpected input "+key)
    if(this.task==="slow")return "MOVE_FORWARD"
    return "STOP"
  }
}`
writeFileSync(join(fixture, "agent.mjs"), code)
writeFileSync(join(fixture, "weights.bin"), "model-fixture")
truncateSync(join(fixture, "weights.bin"), bytes)
assert(!existsSync(model))
process.env.EVOTERRA_WORLD_RESULTS = join(out, "world-runs")
const server = await preview({ preview: { host: "127.0.0.1", port: 4287, strictPort: false } })
const base = server.resolvedUrls!.local[0]
const { browser, context } = await launchRoverBrowser(base, 900, 22000)
const page = await context.newPage()
const errors: string[] = []
const test = (id: string) => page.getByTestId(id)
const label = (s: string) => page.getByLabel(s, { exact: true })
const click = (id: string) => test(id).click()
const shot = async (s: string) => page.screenshot({ path: join(out, s + ".png") })
let calls = 0,
  starts = 0
const partSizes: Promise<number>[] = []
page.on("pageerror", (e) => errors.push(e.message))
page.on("request", (req) => {
  if (req.url().endsWith("/live/start")) starts++
  if (req.url().endsWith("/live/act")) {
    calls++
    const data = req.postDataJSON()
    if (["goal", "reference", "target", "instruction", "route", "seed"].some((k) => k in data))
      errors.push("Act leaked extra data")
  }
})
page.on("response", (r) => {
  if (r.status() >= 400 && r.url().includes("/__vln")) errors.push(r.url() + " · " + r.status())
})
const idle = async (n: number) => {
  await page.waitForFunction(
    (n) => {
      const p = document.querySelector("[data-testid=live-vln]")
      return (
        p?.querySelector(".live-error[role=alert]") ||
        (p?.textContent?.includes("第 " + n + " 段") && p.textContent.includes("等待下一句"))
      )
    },
    n,
    { timeout: 90000 },
  )
  assert.equal(await page.locator(".live-error[role=alert]").count(), 0, await test("live-vln").innerText())
}
async function save(format: string, filename: string) {
  await label("Continuous report format").selectOption(format)
  const event = page.waitForEvent("download")
  await click("live-export")
  const file = await event
  assert(file.suggestedFilename().endsWith("." + format))
  const path = join(out, filename + "." + format)
  await file.saveAs(path)
  return readFileSync(path)
}
const json = (text: string) => JSON.parse(text) as ReturnType<typeof liveReport>
const zipReport = async (name: string) => {
  const files = unzipSync(await save("zip", name))
  assert.deepEqual(Object.keys(files).sort(), ["report.html", "report.json", "turns.csv"])
  assert.match(strFromU8(files["report.html"]), /连续世界导航报告/)
  assert(strFromU8(files["turns.csv"]).includes("final_error_m"))
  return json(strFromU8(files["report.json"]))
}
try {
  console.log("Artifacts", out)
  await page.setViewportSize({ width: 1180, height: 721 })
  await page.goto(base + "?drive&seed=42&biome=Grassland&lang=zh&agent=field&prompt=goal")
  await click("pick-pad-green")
  await page.waitForFunction(() =>
    document.querySelector<HTMLTextAreaElement>('[aria-label="World instruction"]')?.value.includes("绿"),
  )
  assert.equal(await label("World goal").inputValue(), "pad-green")
  await page.mouse.move(650, 350)
  await shot("drive-pick")
  await click("drive-continuous")
  await test("live-goal").waitFor()
  assert.equal(await label("Continuous policy").inputValue(), "field")
  await page.getByLabel("Close continuous world").click()
  await page.goto(base + "?seed=42&biome=Grassland&pause&lang=zh")
  await test("continuous-open").waitFor()
  await shot("home")
  await click("continuous-open")
  await test("live-goal").waitFor()
  await label("Simulation speed").selectOption("10")
  assert.match(await label("Live instruction").inputValue(), /蓝色板子/)
  await shot("station")
  await click("live-pick")
  await page.keyboard.press("Escape")
  assert.equal(await test("live-pick").getAttribute("aria-pressed"), "false")
  await page.getByRole("button", { name: "Satellite", exact: true }).click()
  await click("live-pick")
  const box = await page.locator("#world").boundingBox()
  assert(box)
  await page.waitForTimeout(1100)
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.72)
  await test("live-goal").filter({ hasText: "X " }).waitFor()
  assert.equal(await label("Continuous policy").inputValue(), "odometry")
  assert.match(await label("Live instruction").inputValue(), /约 \d+ 米/)
  await shot("point")
  await click("live-send")
  await idle(1)
  const firstStop = json((await save("json", "first")).toString("utf8")).rows[0].final
  await click("live-pick")
  const map = await page.locator('canvas[aria-label="Ground truth map"]').boundingBox()
  assert(map)
  // Hold the second target near world z=2.8 m even if the first stop drifts.
  await page.mouse.click(
    map.x + map.width / 2 - firstStop.x * 5.45,
    map.y + map.height / 2 + (2.8 - firstStop.z) * 5.45,
  )
  await test("live-goal").filter({ hasText: "X " }).waitFor()
  await click("live-send")
  await idle(2)
  await shot("two-turns")
  const pair = await zipReport("waypoints")
  assert.equal(starts, 1)
  assert.equal(pair.rows.length, 2)
  assert.deepEqual(pair.rows[0].final, pair.rows[1].start)
  assert.equal(pair.rows[0].endTick, pair.rows[1].startTick)
  assert.equal(pair.rows[1].memory, "keep")
  assert(
    pair.rows.every(
      (r) => r.ended === "stop" && r.success && r.travel > 3 && r.goal && r.error! <= r.goal.tolerance,
    ),
  )
  assert.equal(pair.total.scored, 2)
  assert.equal(pair.total.successRate, 1)
  console.log(
    "Map & scene",
    pair.rows.map((r) => [r.instruction, r.travel, r.error]),
  )
  await click("live-release")
  await label("Continuous policy").waitFor()
  await click("live-upload")
  const input = label("Upload model folder")
  const pattern = "**/__vln/upload/part"
  // Hold the first part long enough to exercise cancellation deterministically.
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(pattern, async (route) => {
    await gate
    await route.abort().catch(() => {})
  })
  const inFlight = page.waitForRequest(pattern)
  await input.setInputFiles(fixture)
  await inFlight
  const cancelled = page.waitForResponse("**/__vln/upload/cancel")
  await page.getByRole("button", { name: "取消导入" }).click()
  release()
  assert((await cancelled).ok())
  await page.unroute(pattern)
  await page.getByText("已取消导入。").waitFor()
  assert(!existsSync(model))
  page.on("response", (r) => {
    if (r.ok() && r.url().endsWith("/upload/part"))
      partSizes.push(
        r
          .request()
          .headerValue("content-length")
          .then((n) => Number(n)),
      )
  })
  await input.setInputFiles(fixture)
  await page.waitForFunction(
    (id) => document.querySelector<HTMLSelectElement>('[aria-label="Continuous policy"]')?.value === id,
    id,
  )
  const parts = await Promise.all(partSizes)
  assert.equal(starts, 1, "import executed user code")
  assert(parts.every((n) => n <= PART_BYTES))
  assert.equal(
    parts.reduce((a, b) => a + b, 0),
    bytes + Buffer.byteLength(code),
  )
  await label("Live reference goal").selectOption("blue")
  await test("live-goal").waitFor()
  await label("Live instruction").fill("slow")
  let unblock!: () => void
  const oldAction = new Promise<void>((resolve) => {
    unblock = resolve
  })
  await page.route(
    "**/__vln/live/act",
    async (route) => {
      const response = await route.fetch()
      await oldAction
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  const pending = page.waitForRequest("**/__vln/live/act")
  await click("live-send")
  await pending
  const snapshot = json((await save("json", "running")).toString("utf8"))
  assert.equal(snapshot.total.scored, 2)
  assert.equal(snapshot.rows[2].ended, "running")
  await label("Live reference goal").selectOption("green")
  await page.waitForFunction(() =>
    document.querySelector<HTMLTextAreaElement>('[aria-label="Live instruction"]')?.value.includes("绿"),
  )
  await click("live-resume")
  assert.equal(await label("Live instruction").inputValue(), "slow")
  assert.equal(await label("Live reference goal").inputValue(), "blue")
  await label("Live instruction").fill("keep")
  await click("live-send")
  unblock()
  await idle(2)
  await label("Live reference goal").selectOption("none")
  await page.getByRole("checkbox", { name: "发送下一句时重置模型记忆" }).check()
  await label("Live instruction").fill("reset")
  await click("live-send")
  await idle(3)
  const summary = json((await save("json", "all")).toString("utf8"))
  assert.equal(summary.rows.length, 5)
  assert.equal(summary.rows[2].ended, "interrupted")
  assert.equal(summary.rows[2].travel, 0)
  assert.equal(summary.rows[2].success, null)
  assert.equal(summary.rows[3].success, false)
  assert.equal(summary.rows[4].success, null)
  assert.equal(summary.rows[4].memory, "reset")
  assert.equal(summary.total.scored, 3)
  assert.equal(summary.total.succeeded, 2)
  assert.equal(summary.policies.length, 2)
  assert.equal(
    summary.rows[2].controller.assets?.[0].sha256,
    digest(readFileSync(join(fixture, "weights.bin"))),
  )
  assert.equal(summary.rows[2].controller.assets?.[0].bytes, bytes)
  assert(!JSON.stringify(summary).includes(folder))
  const csv = await save("csv", "all")
  assert.equal(csv.toString("utf8").trim().split("\r\n").length, 6)
  await save("html", "all")
  const viewer = await context.newPage()
  await viewer.goto(pathToFileURL(join(out, "all.html")).href)
  assert.equal(await viewer.locator("article svg").count(), 5)
  await viewer.screenshot({ path: join(out, "report.png"), fullPage: true })
  await viewer.close()
  await click("live-release")
  await label("Continuous policy").waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await click("live-pick")
  await shot("mobile-picking")
  await page.keyboard.press("Escape")
  await shot("mobile")
  assert(await test("live-vln").evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  assert(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  await page.getByLabel("Close continuous world").click()
  await page.locator("button.continuous-mobile").click()
  await test("live-vln").waitFor()
  await page.getByTitle("收起面板").click()
  assert(!(await test("live-send").isVisible()))
  await page.getByTitle("展开面板").click()
  assert(await test("live-send").isVisible())
  await page.setViewportSize({ width: 1180, height: 721 })
  await page.goto(base + "?drive&lang=zh&agent=field&seed=42&biome=Grassland&prompt=goal")
  await label("World step budget").fill("3")
  await label("Simulation speed").selectOption("10")
  await click("world-run")
  await test("world-outcome").waitFor()
  const drive = readWorld(join(out, "world-runs"), (await test("world-outcome").getAttribute("data-id"))!)
  const pose = drive.candidate.trip.final
  assert(drive.candidate.trip.travel > 0)
  await click("drive-continue-here")
  await test("live-goal").waitFor()
  assert.equal(await label("Continuous policy").inputValue(), "field")
  assert.equal(await label("Live reference goal").inputValue(), "green")
  await label("Continuous policy").selectOption(id)
  await click("live-send")
  await idle(1)
  const handoff = json((await save("json", "from-drive")).toString("utf8")).rows[0]
  assert.deepEqual(handoff.stations, drive.stations)
  assert.equal(handoff.startTick, drive.tick + Math.round(drive.candidate.trip.elapsed * 60))
  assert.deepEqual(handoff.start, { x: pose.x, z: pose.z, yaw: pose.yaw })
  await page.getByLabel("Close continuous world").click()
  await test("continuous-open").waitFor()
  assert.deepEqual(errors, [])
  console.log(
    "Continuous browser verified",
    calls,
    "decisions,",
    starts,
    "loads,",
    parts.length,
    "bounded parts, all 4 downloads",
  )
} catch (error) {
  await shot("failure").catch(() => {})
  console.log("Page diagnostics", errors, (await page.locator("body").innerText()).slice(-940))
  throw error
} finally {
  await browser.close()
  await server.close()
  // Delete only this test's randomly named package, never another installation.
  if (
    dirname(model) === resolve(folder) &&
    basename(model) === name &&
    existsSync(join(model, "agent.mjs")) &&
    readFileSync(join(model, "agent.mjs"), "utf8") === code
  )
    rmSync(model, { recursive: true })
  if (dirname(fixture) === out && basename(fixture).startsWith("weight-fixture-"))
    rmSync(fixture, { recursive: true })
}

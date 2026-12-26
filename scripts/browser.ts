import { launchRoverBrowser, software } from "./browser-webgl"
import { preview } from "vite"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import assert from "node:assert/strict"
import { join } from "node:path"
import { views } from "../src/visualization/camera"
import { BIOMES } from "../src/core/config"
import { checkDepth } from "./depth-check"

const out = ".local/browser"
mkdirSync(out, { recursive: true })
const server = process.env.APP_URL
  ? undefined
  : await preview({ preview: { host: "127.0.0.1", port: 4192, strictPort: false } })
const url = process.env.APP_URL ?? server!.resolvedUrls!.local[0]
const { browser, context } = await launchRoverBrowser(url, 900, 12000)
const page = await context.newPage()
const errors: string[] = [],
  warnings: string[] = [],
  proof: object[] = []
page.on("pageerror", (e) => errors.push(e.message))
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text())
  if (m.type() === "warning" && !warnings.includes(m.text())) warnings.push(m.text())
})
const btn = (name: string) => page.getByRole("button", { name, exact: true })
const title = (name: string) => page.getByTitle(name, { exact: true })
const combo = (label: string) => page.getByRole("combobox", { name: label, exact: true })
async function shot(name: string) {
  await page.waitForTimeout(300)
  const file = join(out, name + ".png")
  await page.screenshot({ path: file })
  assert(readFileSync(file).length > 20000)
  assert.equal(await page.locator(".toast.danger").count(), 0, await page.locator("body").innerText())
  const time = await page.locator("header time").textContent()
  const fps = await page.locator(".fps b").textContent()
  proof.push({ name, time, fps })
  console.log(name, time, fps)
}
const ready = async () => {
  await page.locator("header").waitFor()
  await page.locator(".fps b").filter({ hasText: /\d/ }).waitFor()
}
async function exportData(name: string) {
  const event = page.waitForEvent("download")
  await btn(name).click()
  const result = await event
  const path = join(out, result.suggestedFilename())
  await result.saveAs(path)
  const raw = readFileSync(path, "utf8")
  assert(raw.length > 40)
  return raw
}
try {
  await page.goto(url + "?pause")
  await ready()
  proof.push({
    browser: browser.version(),
    webgl: await page.evaluate(() => {
      const gl = (document.querySelector("#world") as HTMLCanvasElement).getContext("webgl2")!
      const e = gl.getExtension("WEBGL_debug_renderer_info")
      return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    }),
  })
  await shot("start")
  // Advance exactly seven control cycles beyond the initial scan (t = 0.8 s).
  for (let i = 0; i < 7; i++) await btn("Advance 0.1 s").click()
  await btn("Block route").click()
  await btn("Advance 0.1 s").click()
  await page.getByText("Alternative route found", { exact: true }).waitFor()
  await shot("detour")
  await btn("Resume").click()
  await page.waitForFunction(() => document.querySelector("header time")!.textContent! >= "00:00:02")
  await btn("Pause").click()
  await shot("follow")
  const readPaused = async () => {
    await title("Experiments").click()
    const state = JSON.parse(await exportData("Snapshot"))
    await btn("Close experiments").click()
    return state
  }
  const beforeViews = await readPaused()
  for (const view of views.slice(1)) {
    await btn(view).click()
    if (view === "Free") {
      await page.mouse.move(701, 395)
      await page.mouse.down()
      await page.mouse.move(895, 421, { steps: 13 })
      await page.mouse.up()
      await page.mouse.wheel(0, -110)
    }
    await shot(view.toLowerCase().replace(" ", "-"))
    if (view === "Sensors") {
      const rgbd = JSON.parse(await exportData("Save RGB-D"))
      assert(rgbd.rgbPng.startsWith("data:image/png;base64,"))
      assert.equal(rgbd.axialDepthMm.length, 512 * 288)
      assert(rgbd.axialDepthMm.every((x: number) => x >= 0 && x <= 30000))
      assert(rgbd.axialDepthMm.filter((x: number) => x > 0).length > 1000)
      assert.equal(rgbd.observation.scan.length, 108)
      proof.push({
        sensorPixels: rgbd.axialDepthMm.length,
        validDepth: rgbd.axialDepthMm.filter(Boolean).length,
      })
    }
  }
  await btn("Follow").click()
  await btn("Ground truth").click()
  await title("Expand map").click()
  await title("Zoom in").click()
  await title("Zoom out").click()
  await shot("debug-map")
  await btn("History").click()
  await page.locator('canvas[aria-label="Coverage history map"][aria-busy="false"]').waitFor()
  await page.getByText(/Local scoring/).waitFor()
  await title("Shrink map").click()
  await btn("Robot belief").click()
  assert.deepEqual(
    await readPaused(),
    beforeViews,
    "Paused camera and debug controls altered simulation state",
  )
  proof.push({
    observationIsolation: "Full snapshots identical across all cameras and all three map views while paused",
  })
  await title("Collapse map").click()
  await title("Show map").click()
  await title("Collapse robot status").click()
  await title("Show robot status").click()
  await title("Collapse intelligence").click()
  await title("Show intelligence").click()
  await title("Expand log").click()
  await title("Restore log").click()
  await title("Hide log").click()
  await title("Show log").click()
  await title("Hide route").click()
  await title("Show route").click()
  await title("Hide interface (H)").click()
  await title("Show interface (H)").click()
  for (const rate of ["0.5", "1", "2", "5", "10"]) await combo("Simulation speed").selectOption(rate)
  await combo("Navigation planner").selectOption("A*")
  await btn("Resume").click()
  await page.waitForFunction(
    () => document.querySelector("header time")!.textContent! >= "00:01:00",
    {},
    { timeout: 25000 },
  )
  await btn("Pause").click()
  await title("Simulation settings").click()
  await btn("Save").click()
  await page.getByText("Checkpoint saved on this device", { exact: false }).waitFor()
  await shot("settings")
  await page.getByLabel("LiDAR dropout").check()
  await page.getByLabel("Weather", { exact: true }).selectOption("Fog")
  await combo("World event").selectOption("Narrow lane")
  await btn("Apply event").click()
  await title("Simulation settings").click()
  await btn("Load").click()
  await page.getByRole("status").filter({ hasText: "Checkpoint restored" }).waitFor()
  const saved = await page.locator("header time").innerText()
  await combo("Simulation speed").selectOption("1")
  await title("Simulation settings").click()
  await btn("Close settings").click()
  await btn("View analytics").click()
  await shot("dashboard")
  await page.getByLabel("Inspect sample").fill("1")
  await btn("Latest").click()
  await btn("Benchmark").click()
  await page.getByText("Bundled benchmark").waitFor()
  await page.getByText("3,350.50").first().waitFor()
  await btn("Benchmark").waitFor()
  await page.locator(".pairPlot button").last().click()
  await page.getByText("Mode D by seed", { exact: false }).waitFor()
  await shot("benchmark")
  await combo("Benchmark metric").selectOption("contacts")
  await page.getByLabel("Benchmark results file").setInputFiles("package.json")
  await page.getByRole("alert").waitFor()
  await page.getByLabel("Benchmark results file").setInputFiles("experiments/evidence/paired.json")
  await page.getByText("paired.json", { exact: true }).waitFor()
  await btn("Use bundled data").click()
  await page.getByText("Bundled benchmark").waitFor()
  proof.push({ pairedBenchmark: "32 rows, metric switch, invalid file, valid import, restore" })
  await btn("Archive").click()
  const journal = page.getByLabel("Run journal")
  for (const [file, kind] of [
    ["policy", "Policy"],
    ["evolution", "Curriculum"],
    ["failures", "Recovery"],
  ]) {
    await journal.setInputFiles("experiments/evidence/sample/" + file + ".jsonl")
    await page
      .locator(".archive h3")
      .filter({ hasText: kind + " ·" })
      .waitFor()
    await btn("Previous record").click()
    await btn("Next record").click()
    await page.getByLabel("Journal record").fill("1")
  }
  await page.getByText("Incident #1 ·", { exact: false }).waitFor()
  await btn("Replay trajectory").click()
  await shot("archive")
  await btn("3D hulls").click()
  const inspector = page.getByLabel("Recorded collision geometry")
  await inspector.waitFor()
  const event = Number(await inspector.getAttribute("data-time"))
  assert(event > 0 && Number(await inspector.getAttribute("data-hulls")) > 0)
  await shot("incident")
  const bounds = await inspector.boundingBox()
  assert(bounds)
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2
  // Keep exactly the same crop for both images. Re-scrolling a live WebGL
  // canvas on every capture can time out on software-rendered frames.
  const captureGeometry = () => page.screenshot({ clip: bounds })
  const firstView = await captureGeometry()
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 65, y - 22, { steps: 8 })
  await page.mouse.up()
  assert(!firstView.equals(await captureGeometry()), "Orbit did not change the recorded view")
  await page.getByLabel("Replay time").fill("0")
  await page.waitForFunction(
    (t) => Number(document.querySelector("canvas.replayPlot")?.getAttribute("data-time")) < t,
    event,
  )
  assert(Number(await inspector.getAttribute("data-time")) < event)
  await btn("Map").click()
  assert.equal(await inspector.count(), 0)
  proof.push({
    inspection: "Orbited the captured hulls in 3D, scrubbed to the first pose and returned to the map",
  })
  proof.push({
    archive: "Read policy, evolution and failure journals, selected first record and replayed trajectory",
  })
  for (const tab of ["Curriculum", "Policy", "Planners", "Failures"]) {
    await btn(tab).click()
    await shot(tab.toLowerCase())
  }
  const result = JSON.parse(await exportData("Report JSON"))
  assert(result.policy.trials >= 4 && result.metrics.area > 600)
  assert(result.metrics.plans["A*"].calls > 0 && result.metrics.plans["D* Lite"].calls > 0)
  await exportData("Series CSV")
  const config = JSON.parse(await exportData("Config"))
  const snap = JSON.parse(await exportData("Snapshot"))
  assert(Math.abs(snap.tick / 60 - result.metrics.simulationSeconds) < 1e-6)
  assert.equal(config.seed, 42)
  await btn("Close experiments").click()
  await page.goto(url)
  await ready()
  assert.equal(await page.locator("header time").innerText(), saved)
  await btn("Resume").waitFor()
  await title("Simulation settings").click()
  await btn("Reset learning memory").click()
  await btn("Confirm memory reset").click()
  await page.locator("input[type=file]").setInputFiles(join(out, "evoterra-42-snapshot.json"))
  await page.getByText("Snapshot restored", { exact: false }).waitFor()
  await page.getByRole("dialog").waitFor({ state: "hidden" })
  await title("Experiments").click()
  assert.equal(JSON.parse(await exportData("Report JSON")).policy.trials, result.policy.trials)
  await title("Close experiments").click()
  await title("Simulation settings").click()
  for (const q of ["Research", "High", "Low", "Medium"]) await page.getByLabel("Graphics").selectOption(q)
  if (software) await page.getByLabel("Graphics").selectOption("Research")
  await page.getByLabel("Seed", { exact: true }).fill("75")
  await page.getByLabel("Starting biome").selectOption("Urban")
  await page.getByLabel("Experiment mode").selectOption("0")
  await btn("Reset environment").click()
  await page.locator("header .seed b").filter({ hasText: "75" }).waitFor()
  await btn("Pause").click()
  await shot("urban")
  await page.goto(url + "?fresh&seed=42&biome=Warehouse&pause")
  await ready()
  await btn("Sensors").click()
  await page.waitForTimeout(600)
  const depthFrame = JSON.parse(await exportData("Save RGB-D"))
  const cloudFile = page.waitForEvent("download")
  await btn("Save PLY").click()
  const cloud = await cloudFile
  const plyPath = join(out, cloud.suggestedFilename())
  await cloud.saveAs(plyPath)
  proof.push(checkDepth(depthFrame, readFileSync(plyPath)))
  await page.goto(url + "?case=passage&pause")
  await ready()
  const trial = await readPaused()
  assert.equal(trial.tick, 6)
  assert.equal(trial.config.seed, 54)
  assert.equal(trial.stats.memory[0].symptom, "Dead end")
  assert.equal(trial.curriculum.stats.Narrow.failures, 5)
  assert.equal(trial.curriculum.carriedDrives, 4)
  await shot("checkpoint-passage")
  for (let i = 0; i < 12; i++) await btn("Advance 0.1 s").click()
  const reversed = await readPaused()
  assert.equal(reversed.tick, 78)
  assert(reversed.body.pose.z - trial.body.pose.z > 0.95)
  assert.equal(reversed.stats.collisions, 0)
  await title("Experiments").click()
  await btn("Curriculum").click()
  await page.getByText("Run 5 · Seed 54").waitFor()
  await shot("passage-history")
  await btn("Passages").click()
  const lab = page.getByRole("region", { name: "Recorded passage study" })
  await lab.getByText("55", { exact: true }).waitFor()
  await shot("passages")
  await btn("Trial 1 seed 50").click()
  await lab.getByText("2.862 m", { exact: true }).waitFor()
  await btn("Fixed").click()
  assert.equal(await lab.getByText("9", { exact: true }).count(), 2)
  await lab.getByRole("slider").press("End")
  await lab.getByText(/\(105,1\)/).waitFor()
  await btn("Adaptive").click()
  const exported = JSON.parse(await exportData("Trial data"))
  assert.deepEqual(exported, JSON.parse(readFileSync("experiments/evidence/probes.json", "utf8")).narrow)
  proof.push({
    passageTrial: trial.config.seed,
    measured: trial.stats.memory[0].width,
    reverse: reversed.body.pose.z - 1,
    exportedLocations: exported[1].generated.trapped.cells.length,
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await shot("passages-mobile")
  assert(await lab.evaluate((el) => el.scrollWidth <= el.clientWidth + 2))
  assert(
    await btn("Passages").evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return rect.left >= 0 && rect.right <= window.innerWidth
    }),
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await btn("Frontiers").click()
  const frontierPage = page.getByRole("region", { name: "Recorded frontier comparison" })
  const scenes = page.getByLabel("Frontier comparison scene")
  const slider = page.getByLabel("Frontier elapsed time")
  await scenes.selectOption("2")
  await frontierPage.getByText("22,901", { exact: true }).waitFor()
  await slider.fill("130")
  await shot("frontiers")
  for (const name of ["Travel", "Contacts", "Arrivals", "Observed area"])
    await frontierPage.getByRole("button", { name, exact: true }).click()
  await title("Jump to final reading").click()
  assert.equal(await slider.inputValue(), "180")
  await scenes.selectOption("6")
  await btn("Contacts").click()
  const paired = await exportData("Paired CSV")
  const pairedRecords = paired.trim().split(/\r?\n/).slice(1)
  assert.equal(pairedRecords.length, 360)
  assert(pairedRecords.every((r) => r.startsWith('"66507"')))
  assert(pairedRecords[179].includes('"48"') && pairedRecords.at(-1)!.includes('"86"'))
  await page.setViewportSize({ width: 390, height: 844 })
  await shot("frontiers-mobile")
  assert(await frontierPage.evaluate((el) => el.scrollWidth <= el.clientWidth + 2))
  await page.setViewportSize({ width: 1440, height: 900 })
  proof.push({ frontierStudy: 66507, pairedRows: pairedRecords.length })
  await scenes.selectOption("8")
  const desertUrl = await frontierPage.getByRole("link", { name: /Drive with history/ }).getAttribute("href")
  assert(desertUrl && desertUrl.includes("case=desert") && desertUrl.includes("gain=archive"))
  assert.equal(await slider.inputValue(), "90")
  await shot("desert-pair")
  await page.goto(new URL(desertUrl, url).href)
  await ready()
  await page.locator('canvas[aria-label="Coverage history map"][aria-busy="false"]').waitFor()
  await page.getByText(/History used for scoring/).waitFor()
  const historical = await readPaused()
  assert.equal(historical.tick, 84300 * 60)
  assert.equal(historical.pilot.grid.area, 639690)
  assert.equal(historical.config.archiveGain, true)
  await shot("coverage-history")
  await title("Simulation settings").click()
  const checkHistory = page.getByLabel("Check map history when choosing frontiers")
  await checkHistory.uncheck()
  await checkHistory.check()
  await checkHistory.uncheck()
  await title("Close settings").click()
  await page.getByText(/Local scoring/).waitFor()
  const changed = await readPaused()
  assert.equal(changed.config.archiveGain, false)
  assert.equal(changed.tick, historical.tick)
  assert.deepEqual(changed.pilot, historical.pilot)
  await btn("Advance 0.1 s").click()
  await page.waitForFunction(
    () => JSON.parse(document.querySelector("#world")?.getAttribute("data-runtime") || "{}").t > 84300,
  )
  proof.push({
    desertStart: historical.tick / 60,
    observed: historical.pilot.grid.area,
    historyToggle: changed.config.archiveGain !== historical.config.archiveGain,
  })
  for (const [id, t, goals] of [
    ["forest", 13200, 388],
    ["rocks", 63600, 2637],
  ] as const) {
    await page.goto(url + "?case=" + id + "&pause")
    await ready()
    const status = async () => JSON.parse((await page.locator("#world").getAttribute("data-runtime"))!)
    await page.waitForFunction(
      (initial) =>
        JSON.parse(document.querySelector("#world")?.getAttribute("data-runtime") || "{}").t === initial,
      t,
    )
    const start = await status()
    assert.equal(start.goals, goals)
    await shot("checkpoint-" + id)
    // A valid WebGL draw can still show only the inside of a pine branch.
    // Count the rover's orange upper rails in a crop clear of the HUD.
    const crop = await page.screenshot({ clip: { x: 460, y: 230, width: 520, height: 470 }, scale: "css" })
    const orangePixels = await page.evaluate(async (base64) => {
      const image = new Image()
      image.src = "data:image/png;base64," + base64
      await image.decode()
      const canvas = document.createElement("canvas")
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext("2d")!
      ctx.drawImage(image, 0, 0)
      const data = ctx.getImageData(0, 0, image.width, image.height).data
      let orange = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 55 && data[i + 1] > 12 && data[i + 1] < 0.65 * data[i] && data[i + 2] < 0.28 * data[i])
          orange++
      }
      return orange
    }, crop.toString("base64"))
    assert(orangePixels > 500, "Rover occluded at " + id)
    proof.push({ chaseView: id, orangePixels })
    if (id === "forest") {
      // This recorded checkpoint contains failures. A new rover can drive
      // for a minute without a single incident, especially on a slow host.
      await title("Experiments").click()
      await btn("Failures").click()
      await btn("Replay trajectory").click()
      await btn("Toggle playback").click()
      await page.getByLabel("Replay time").fill("0")
      await exportData("Failures CSV")
      await btn("Close experiments").click()
    }
    await combo("Simulation speed").selectOption("10")
    await btn("Resume").click()
    await page.waitForFunction(
      (goal) =>
        JSON.parse(document.querySelector("#world")?.getAttribute("data-runtime") || "{}").goals > goal,
      goals,
      { timeout: 45000 },
    )
    await btn("Pause").click()
    const finish = await status()
    assert.equal(finish.rollovers, start.rollovers)
    assert(finish.observed > start.observed)
    proof.push({
      case: id,
      start: start.t,
      end: finish.t,
      goalGain: finish.goals - goals,
      observedGain: finish.observed - start.observed,
    })
  }
  for (const biome of BIOMES.filter((b) => b !== "Urban" && b !== "Grassland")) {
    await page.goto(url + "?fresh&biome=" + biome)
    await ready()
    await shot(biome.toLowerCase())
  }
  for (const [width, height] of [
    [1366, 768],
    [1280, 720],
    [1024, 768],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await shot("width-" + width)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    assert(!overflow)
  }
  assert.deepEqual(errors, [])
  console.log("Browser validation passed.", warnings)
} catch (error) {
  await page.screenshot({ path: join(out, "failure.png") }).catch(() => {})
  console.log("Failure location", page.url(), errors)
  throw error
} finally {
  writeFileSync(join(out, "browser.json"), JSON.stringify({ proof, errors, warnings }, null, 2))
  await browser.close()
  await server?.close()
}

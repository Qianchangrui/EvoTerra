import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile, readdir } from "node:fs/promises"
import { preview } from "vite"
import { unzipSync, strFromU8 } from "fflate"
import config from "./pages.config"
import { launchRoverBrowser } from "./browser-webgl"
import type { LiveRecord } from "../src/field/live"

const live = process.env.EVOTERRA_LIVE_DEMO === "1"
const server = live
  ? null
  : await preview({
      ...config,
      configFile: false,
      base: "/EvoTerra/",
      preview: { host: "127.0.0.1", port: 0 },
    })
const url = server ? server.resolvedUrls!.local[0] : "https://qianchangrui.github.io/EvoTerra/"
const { browser, context } = await launchRoverBrowser(url, 721, 24000)
try {
  const errors: string[] = []
  const page = await context.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  page.on("requestfailed", (r) => errors.push("Request failed " + r.url()))
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.status() + " " + r.url())
  })
  context.on("request", (r) => {
    const u = new URL(r.url())
    if (u.protocol === "blob:" || u.protocol === "data:") return
    if (!u.href.startsWith(url) || r.method() !== "GET" || u.pathname.includes("__vln"))
      errors.push("Unexpected network dependency " + u.pathname)
  })
  const state = (mode: string) => page.locator("main[data-mode=" + mode + "]").waitFor({ timeout: 90000 })
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const telemetry = page.locator(".telemetry")
  const read = async (key: string) => Number(await telemetry.getAttribute("data-" + key))
  const board = page.locator(".scene")
  async function visibleInViewport(selector: string) {
    const rect = await page.locator(selector).boundingBox()
    assert(rect, selector + " missing")
    const size = page.viewportSize()!
    assert(
      rect.x >= 0 &&
        rect.y >= 0 &&
        rect.x + rect.width <= size.width + 1 &&
        rect.y + rect.height <= size.height + 1,
      selector + " clipped",
    )
  }
  async function report(policy: string, sensors: string[]) {
    const download = page.waitForEvent("download")
    await button("导出报告").click()
    const file = await download
    const entries = unzipSync(await readFile(await file.path()))
    assert.deepEqual(Object.keys(entries).sort(), ["report.html", "report.json", "turns.csv"])
    const report = JSON.parse(strFromU8(entries["report.json"]))
    assert.equal(report.rows.length, 1)
    const row: LiveRecord = report.rows[0]
    assert.equal(
      row.controller.sha256,
      createHash("sha256")
        .update(await readFile("examples/vln/" + policy + ".mjs"))
        .digest("hex"),
    )
    assert.deepEqual(row.controller.sensors, sensors)
    assert(row.goal && row.reference && row.track.length > 2)
    assert.equal(row.ended, "stop")
    assert.equal(row.success, true)
    assert.equal(row.collisions, 0)
    assert(row.error !== null && row.error <= row.goal.tolerance)
    assert(Math.abs((await read("error")) - row.error) < 0.001)
    assert(Math.abs((await read("distance")) - row.travel) < 0.001)
    assert.equal(await read("time"), row.elapsed)
    assert(strFromU8(entries["turns.csv"]).includes(row.controller.name))
    assert(strFromU8(entries["report.html"]).includes(row.instruction))
    console.log(
      JSON.stringify({
        policy: row.controller.name,
        instruction: row.instruction,
        travel: row.travel,
        elapsed: row.elapsed,
        contacts: row.collisions,
        error: row.error,
        spl: row.spl,
        success: row.success,
        decisions: row.decisions,
      }),
    )
    await file.delete()
    return row
  }
  await page.setViewportSize({ width: 1180, height: 721 })
  await page.goto(url + "?lang=en")
  await state("ready")
  await page.locator(".scene[data-runtime]").waitFor()
  assert.equal(await page.locator(".repo").getAttribute("href"), "https://github.com/Qianchangrui/EvoTerra")
  assert.equal(
    await page.locator(".feedback").getAttribute("href"),
    "https://github.com/Qianchangrui/EvoTerra/issues/1",
  )
  const text = page.locator("textarea")
  await text.fill("Find the red sign")
  await button("Send rover").click()
  await page.getByRole("alert").waitFor()
  await state("ready")
  await button("Green").click()
  assert.match(await text.inputValue(), /green/)
  await button("Blue").click()
  await button("切换到中文").click()
  const sentence = "帮我找到蓝色板子，在它前面的圈里停下。"
  assert.equal(await text.inputValue(), sentence)
  await button("发送指令并出发").click()
  await state("running")
  await button("暂停").click()
  await state("paused")
  const pausedAt = await read("time")
  await button("深度").click()
  assert.equal(await button("深度").getAttribute("aria-pressed"), "true")
  await button("第一视角").click()
  await button("显示参考路线").click()
  await page.waitForTimeout(360)
  assert.equal(await read("time"), pausedAt)
  await button("继续").click()
  await button("跟随").click()
  await state("finished")
  const row = await report("field", ["rgb", "depth_mm"])
  assert.equal(row.instruction, sentence)
  await button("下个目标").click()
  assert.match(await text.inputValue(), /橙色/)
  await button("重置世界").click()
  await state("ready")
  await button("地图选点").click()
  await page.waitForTimeout(500)
  const r = (await board.boundingBox())!
  await board.click({ position: { x: r.width / 2, y: r.height * 0.31 } })
  await state("running")
  assert.equal(await page.locator(".monitor").count(), 0)
  await state("finished")
  const point = await report("odometry", [])
  assert.match(point.instruction, /米/)
  await button("重置世界").click()
  await state("ready")
  await page.keyboard.down("w")
  await state("manual")
  await page.locator(".telemetry[data-distance]:not([data-distance='0.000'])").waitFor()
  await page.keyboard.up("w")
  await page.waitForTimeout(2000)
  const stoppedAt = await read("distance")
  assert(stoppedAt > 0)
  await page.waitForTimeout(330)
  assert.equal(await read("distance"), stoppedAt)
  await button("重置世界").click()
  await state("ready")
  for (const [width, height] of [
    [844, 390],
    [667, 375],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await visibleInViewport(".pad")
    await visibleInViewport(".console .primary")
    await visibleInViewport(".world-tools")
  }
  await button("蓝色").click()
  await button("发送指令并出发").click()
  await state("running")
  await visibleInViewport(".action-bar")
  await button("停止").click()
  await state("manual")
  assert.equal(await page.locator(".outcome").count(), 0)
  const arrow = (await button("前进").boundingBox())!
  await page.mouse.move(arrow.x + arrow.width * 0.5, arrow.y + arrow.height * 0.5)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.move(arrow.x + arrow.width * 2, arrow.y)
  await page.mouse.up()
  assert.equal(await button("前进").getAttribute("aria-pressed"), "false")
  assert((await read("distance")) > 0)
  await button("重置世界").click()
  await state("ready")
  assert.equal(await read("distance"), 0)
  await button("前进").click()
  await state("manual")
  assert((await read("distance")) > 0)
  assert.deepEqual(errors, [])
  if (!live) {
    const publicFiles = await readdir("dist/pages", { recursive: true })
    assert(
      publicFiles.every((name) =>
        /^(?:index\.html|mark\.svg|LICENSE|THIRD_PARTY_NOTICES\.md|assets(?:[\\/][\w.-]+\.(?:js|css|woff2))?|public(?:[\\/]licenses(?:[\\/][\w.-]+\.txt)?)?)$/.test(
          name,
        ),
      ),
      "Review unexpected static files",
    )
  }
  console.log("Browser demo passed at " + url)
} finally {
  await browser.close()
  await server?.close()
}

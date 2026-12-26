import assert from "node:assert/strict"
import { writeFileSync, mkdirSync } from "node:fs"
import { chromium } from "playwright"
import { preview } from "vite"

const server = await preview({ preview: { host: "127.0.0.1", port: 4230, strictPort: false } })
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
const errors: string[] = []
page.on("pageerror", (e) => errors.push(e.message))
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text())
})
const rows: object[] = []
try {
  const url = server.resolvedUrls!.local[0]
  for (const [quality, camera, speed] of [
    ["Medium", "Follow", "1"],
    ["High", "Follow", "1"],
    ["Low", "Follow", "1"],
    ["Medium", "Sensors", "1"],
    ["Research", "Follow", "10"],
  ]) {
    await page.goto(url + "?fresh&seed=42&pause")
    await page.getByTitle("Simulation settings").click()
    await page.getByLabel("Graphics").selectOption(quality)
    await page.getByTitle("Close settings").click()
    await page.getByLabel("Simulation speed").selectOption(speed)
    await page.getByRole("button", { name: camera, exact: true }).click()
    await page.waitForTimeout(2200)
    await page.getByRole("button", { name: "Resume", exact: true }).click()
    const result = await page.evaluate(async () => {
      const gl = (document.querySelector("#world") as HTMLCanvasElement).getContext("webgl2")!
      const ext = gl.getExtension("WEBGL_debug_renderer_info")
      const renderer = gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
      const fps: number[] = [],
        start = performance.now(),
        initial = document.querySelector("header time")!.textContent!
      for (let i = 0; i < 10; i++) {
        await new Promise((ok) => setTimeout(ok, 1030))
        fps.push(Number(document.querySelector(".fps b")!.textContent))
      }
      return {
        initial,
        final: document.querySelector("header time")!.textContent!,
        wall: (performance.now() - start) / 1000,
        renderer,
        fps,
        mean: fps.reduce((a, b) => a + b, 0) / fps.length,
      }
    })
    assert(result.fps.every((v) => v > 0))
    rows.push({ quality, camera, speed, ...result })
    console.log(quality, camera, speed, result.mean, result.final)
  }
  const playback = []
  await page.getByRole("button", { name: "Pause", exact: true }).click()
  for (const requested of [0.5, 1, 2, 5, 10]) {
    await page.getByLabel("Simulation speed").selectOption(String(requested))
    await page.getByRole("button", { name: "Resume", exact: true }).click()
    const shot = await page.evaluate(async () => {
      const initial = Number(document.querySelector("header time")!.getAttribute("data-simulation-seconds")),
        start = performance.now()
      await new Promise((ok) => setTimeout(ok, 6250))
      const wall = (performance.now() - start) / 1000,
        final = Number(document.querySelector("header time")!.getAttribute("data-simulation-seconds"))
      return { initial, final, wall, achieved: (final - initial) / wall }
    })
    await page.getByRole("button", { name: "Pause", exact: true }).click()
    assert(shot.achieved > 0)
    playback.push({ requested, ...shot })
    console.log("Playback", requested, shot.achieved.toFixed(3))
  }
  assert.deepEqual(errors, [])
  const out = process.argv[2] ?? "experiments/runs/performance-" + Date.now()
  mkdirSync(out, { recursive: true })
  writeFileSync(
    out + "/rendering.json",
    JSON.stringify(
      { version: browser.version(), viewport: page.viewportSize(), rows, playback, errors },
      null,
      2,
    ),
    { flag: "wx" },
  )
  console.log("Output", out)
} finally {
  await browser.close()
  await server.close()
}

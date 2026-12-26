import { chromium } from "playwright"
import { preview } from "vite"
import { appendFileSync, mkdirSync, writeFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import assert from "node:assert/strict"

const { values } = parseArgs({
  options: {
    duration: { type: "string", default: "1800" },
    interval: { type: "string", default: "30" },
    speed: { type: "string", default: "5" },
    out: { type: "string" },
  },
})
const duration = Number(values.duration),
  interval = Number(values.interval)
if (
  ![duration, interval].every((n) => Number.isFinite(n) && n >= 2) ||
  !["0.5", "1", "2", "5", "10"].includes(values.speed)
)
  throw Error("Use wall seconds >= 2 and an available speed")
const out = values.out ?? "experiments/runs/browser-" + Date.now()
mkdirSync(out, { recursive: true })
if (readdirSync(out).length) throw Error("Use an empty output directory")
const server = await preview({ preview: { host: "127.0.0.1", port: 4197, strictPort: false } })
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
  args: ["--enable-unsafe-swiftshader"],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const client = await page.context().newCDPSession(page)
await client.send("Performance.enable")
const errors: string[] = [],
  warnings = new Set<string>()
page.on("pageerror", (e) => errors.push(e.message))
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text())
  if (m.type() === "warning") warnings.add(m.text())
})
page.on("crash", () => errors.push("Page crashed"))
try {
  await page.goto(server.resolvedUrls!.local[0] + "?fresh&seed=42&pause")
  await page.getByTitle("Simulation settings").click()
  await page.getByRole("combobox", { name: "Graphics" }).selectOption("Research")
  await page.getByTitle("Close settings").click()
  await page.getByRole("combobox", { name: "Simulation speed" }).selectOption(values.speed)
  await page.waitForFunction(
    () => JSON.parse(document.querySelector("canvas")?.dataset.runtime || "{}").quality === "Research",
  )
  await page.getByRole("button", { name: "Resume", exact: true }).click()
  const start = performance.now(),
    started = new Date().toISOString()
  let previous = -1,
    samples = 0
  const elapsed = () => (performance.now() - start) / 1000
  for (let deadline = Math.min(interval, duration); ; deadline = Math.min(deadline + interval, duration)) {
    while (elapsed() < deadline) await page.waitForTimeout(Math.max(1, (deadline - elapsed()) * 1000))
    const runtime = JSON.parse((await page.locator("#world").getAttribute("data-runtime"))!)
    const perf = await client.send("Performance.getMetrics")
    const metric = (name: string) => perf.metrics.find((m) => m.name === name)?.value
    const row = {
      ...runtime,
      wall: elapsed(),
      at: new Date().toISOString(),
      started,
      mainHeap: metric("JSHeapUsedSize"),
      domNodes: metric("Nodes"),
      eventListeners: metric("JSEventListeners"),
    }
    appendFileSync(join(out, "health.jsonl"), JSON.stringify(row) + "\n")
    console.log(JSON.stringify(row))
    samples++
    assert.deepEqual(errors, [])
    assert.equal(await page.locator(".toast.danger").count(), 0)
    assert.equal(row.quality, "Research")
    assert.equal(row.speed, Number(values.speed))
    assert.equal(row.chunks, 9)
    assert(row.t > previous && row.fps > 0 && row.draws > 0 && row.geometries > 0)
    assert(row.logs <= 160 && row.memory <= 240 && row.replays <= 24)
    previous = row.t
    if (deadline === duration) break
  }
  await page.getByRole("button", { name: "Pause", exact: true }).click()
  await page.screenshot({ path: join(out, "last.png") })
  const result = {
    started,
    ended: new Date().toISOString(),
    wallSeconds: elapsed(),
    samples,
    simulatedAtLastSample: previous,
    browser: browser.version(),
    errors,
    warnings: [...warnings],
  }
  writeFileSync(join(out, "result.json"), JSON.stringify(result, null, 2))
  console.log("Browser soak passed", result)
} finally {
  await browser.close()
  await server.close()
}

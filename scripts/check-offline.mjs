import assert from "node:assert/strict"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { writeFileSync } from "node:fs"
import { chromium } from "playwright"

const root = resolve(process.argv[2] ?? ".")
const { startOffline } = await import(pathToFileURL(resolve(root, "scripts/offline.mjs")).href)
const { server, url } = await startOffline(0)
let browser, busy
const errors = [],
  requests = new Set()
try {
  assert.equal(server.address().address, "127.0.0.1")
  busy = await startOffline(server.address().port)
  assert.notEqual(busy.url, url)
  assert.equal((await fetch(busy.url)).status, 200)
  assert.equal((await fetch(url, { method: "HEAD" })).status, 200)
  assert.equal((await fetch(url, { method: "POST" })).status, 405)
  for (const path of [
    "package.json",
    "src/main.tsx",
    "experiments/runs/",
    "scripts/offline.mjs",
    "checkpoint.json",
  ]) {
    assert.equal((await fetch(url + path)).status, 404)
  }
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
    args: ["--enable-unsafe-swiftshader"],
  })
  const software = process.env.EVOTERRA_SOFTWARE_RENDERING === "1"
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: software ? 0.5 : 1 })
  if (software) await page.addInitScript(() => localStorage.setItem("quality", "Research"))
  page.on("pageerror", (e) => errors.push(e.message))
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text())
  })
  page.on("request", (r) => {
    if (!r.url().startsWith("http")) return
    if (!r.url().startsWith(url)) errors.push("External request")
    else requests.add(new URL(r.url()).pathname)
  })
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push("HTTP " + r.status())
  })
  const state = async () => JSON.parse(await page.locator("#world").getAttribute("data-runtime"))
  const button = (name) => page.getByRole("button", { name, exact: true })
  await page.goto(url)
  await page.waitForFunction(
    () => JSON.parse(document.querySelector("#world")?.dataset.runtime || "{}").distance > 1,
  )
  await button("Pause").click()
  const launch = await state()
  assert(launch.chunks === 9 && launch.draws > 0)
  await page.getByTitle("Experiments").click()
  await button("Passages").click()
  await page
    .getByRole("region", { name: "Recorded passage study" })
    .getByText("55", { exact: true })
    .waitFor()
  const cases = []
  await button("Frontiers").click()
  await page.getByLabel("Frontier comparison scene").selectOption("2")
  await page.getByText("22,901", { exact: true }).waitFor()
  for (const [id, t] of [
    ["forest", 13200],
    ["rocks", 63600],
    ["passage", 0.1],
    ["desert", 84300],
  ]) {
    await page.goto(url + "?case=" + id + "&pause")
    await button("Resume").waitFor()
    await page.waitForFunction(
      (t) => JSON.parse(document.querySelector("#world")?.dataset.runtime || "{}").t === t,
      t,
    )
    const initial = await state()
    await button("Advance 0.1 s").click()
    await page.waitForFunction(
      (t) => JSON.parse(document.querySelector("#world")?.dataset.runtime || "{}").t > t,
      t,
    )
    const after = await state()
    assert.equal(await page.locator(".toast.danger").count(), 0)
    cases.push({ id, seed: initial.seed, start: initial.t, afterStep: after.t })
  }
  await page.goto(url + "?vln")
  await page.getByText("Report viewer", { exact: true }).waitFor()
  await page.locator(".v-route").waitFor()
  assert.equal(await page.locator(".v-kpi.active strong").innerText(), "100.0%")
  assert.equal(await page.locator(".v-run").count(), 0)
  await page.getByLabel("Run history").selectOption("evaluation")
  await page.getByText(/Recorded example · evaluation · 24/).waitFor()
  assert.equal(await page.locator(".v-results tbody").first().locator("tr").count(), 24)
  await page.getByLabel("Run history").selectOption("wording")
  await page.getByText("Wording replay · B", { exact: true }).waitFor()
  assert.equal(await page.locator(".v-quote").count(), 2)
  await page.goto(url + "?drive&seed=42&review=example")
  await page.getByTestId("world-outcome").waitFor()
  assert.match(await page.getByTestId("world-outcome").innerText(), /missed stop/i)
  await page.getByTestId("world-first-arrival").click()
  assert.ok(Number(await page.getByLabel("Review decision").inputValue()) > 0)
  await page.getByLabel("Review decision").fill("7")
  await page.locator('.fd-scrub canvas[aria-label="Depth · 16 bit"]').waitFor()
  await page.getByRole("button", { name: "Close", exact: true }).click()
  await page.getByTestId("world-run").waitFor()
  assert.ok(await page.getByTestId("world-run").isDisabled())
  await page.getByTestId("world-history").click()
  const report = page.waitForEvent("popup")
  await page.getByTestId("world-sample-report").click()
  const sample = await report
  await sample.waitForLoadState("domcontentloaded")
  assert.equal(await sample.locator(".trials details:visible").count(), 24)
  await sample.locator("#failed").check()
  assert.equal(await sample.locator(".trials details:visible").count(), 2)
  await sample.close()
  const longReport = page.waitForEvent("popup")
  await page.getByTestId("world-endurance-report").click()
  const continuous = await longReport
  await continuous.waitForLoadState("domcontentloaded")
  assert.equal(await continuous.locator(".trials details:visible").count(), 100)
  await continuous.locator("#failed").check()
  assert.equal(await continuous.locator(".trials details:visible").count(), 29)
  await continuous.close()
  await page.getByTestId("world-lidar").click()
  await page.getByTestId("world-outcome").waitFor()
  await page.getByLabel("Review decision").fill("1")
  await page.locator('.fd-scrub svg[aria-label="LiDAR"]').waitFor()
  await page.locator('.fd-scrub canvas[aria-label="Depth · 16 bit"]').waitFor()
  assert.deepEqual(errors, [])
  const result = {
    browser: browser.version(),
    node: process.version,
    launch,
    cases,
    vlnReports: ["quick", "evaluation", "wording"],
    worldReview: true,
    worldReports: [24, 100],
    requests: [...requests],
    errors,
  }
  if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(result, null, 2), { flag: "wx" })
  console.log(
    "Offline checks passed",
    browser.version(),
    launch.distance,
    "m,",
    cases.length,
    "cases,",
    requests.size,
    "local paths",
  )
} finally {
  if (browser) await browser.close()
  for (const handle of [busy?.server, server])
    if (handle) {
      handle.closeAllConnections()
      handle.close()
    }
}

import { chromium } from "playwright"
import { unzipSync, strFromU8 } from "fflate"
import { traceZip } from "../src/vln/frames"
import { gunzipSync } from "node:zlib"
import { preview } from "vite"
import assert from "node:assert/strict"
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
  unlinkSync,
  rmdirSync,
  readdirSync,
  mkdirSync,
  realpathSync,
} from "node:fs"
import { basename, join, resolve, relative } from "node:path"
import { folder, digest, results } from "./vln/discovery"
import { loadForAudit } from "./vln/files"
import { validateBundle } from "../src/vln/validate"
import { comparison } from "../src/vln/score"
import { verifyMotion } from "./verify-vln"

const out = resolve(".local", "vln-browser")
mkdirSync(out, { recursive: true })
const server = process.env.APP_URL
  ? undefined
  : await preview({ preview: { host: "127.0.0.1", port: 4196, strictPort: false } })
const base = process.env.APP_URL ?? server!.resolvedUrls!.local[0]
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" })
const page = await browser.newPage({ viewport: { width: 1440, height: 982 } })
const errors: string[] = [],
  screens: string[] = [],
  warnings: string[] = []
page.setDefaultTimeout(14000)
page.on("pageerror", (e) => errors.push(e.message))
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text())
  if (m.type() === "warning") warnings.push(m.text())
})
const button = (label: string) => page.getByRole("button", { name: label, exact: true })
const select = (label: string, value: string) => page.getByLabel(label, { exact: true }).selectOption(value)
const shot = async (name: string) => {
  await page.evaluate(() => document.fonts.ready)
  const file = join(out, name + ".png")
  await page.screenshot({ path: file })
  assert(readFileSync(file).length > 17000)
  const size = await page.locator(".vlab").evaluate((e) => [e.clientWidth, e.scrollWidth])
  assert(size[1] <= size[0] + 1, name + " viewport overflow " + size)
  screens.push(name)
}
const download = async (buttonName: string, file: string) => {
  const wait = page.waitForEvent("download")
  await button(buttonName).click()
  const result = await wait
  const path = join(out, file)
  await result.saveAs(path)
  return readFileSync(path, "utf8").replace(/^\ufeff/, "")
}
const trusted: Record<string, string> = {}
let added = ""
function put(dir: string, file: string, source: string) {
  const path = join(dir, file)
  writeFileSync(path, source, { flag: "wx", encoding: "utf8" })
  trusted[path] = source
}
async function waitForMenu() {
  await page.locator(".v-run:enabled").waitFor()
  await page.locator(".v-route").waitFor()
}
try {
  await page.goto(base + "?vln&lang=zh")
  await waitForMenu()
  const modes = page.locator("header .mode-nav")
  assert.equal(await modes.locator('[aria-current="page"]').innerText(), "VLN Lab")
  assert.equal(await modes.getByRole("link", { name: "开放世界探索" }).getAttribute("href"), "./?lang=zh")
  await select("Candidate algorithm", "guided")
  await select("Baseline algorithm", "direct")
  assert.equal(await page.locator(".v-kpi.active strong").innerText(), "100.0%")
  await page.locator(".v-scrub input").fill("11")
  await page.locator(".v-scrub input").blur()
  await page.locator(".vlab").evaluate((e) => e.scrollTo(0, 0))
  await shot("overview-zh")
  const frame = JSON.parse(await download("candidate observation", "input.json"))
  const demo = await (async () => {
    await select("Export format", "run.json")
    return validateBundle(JSON.parse(await download("Export selected report", "example.json")))
  })()
  assert.equal(frame.instruction, demo.pairs[5].task.instruction)
  assert.equal(digest(JSON.stringify(frame)), demo.pairs[5].candidate.decisions[11].inputHash)
  assert.equal(Buffer.from(frame.rgb, "base64").length, 46080)
  assert.equal(Buffer.from(frame.depth_mm, "base64").length, 30720)
  await select("Run history", "evaluation")
  await page.getByText(/示例实测 · 评测集 · 24/).waitFor()
  assert.equal(await page.getByLabel("Command set").inputValue(), "evaluation")
  assert.equal(await page.locator(".v-results tbody").first().locator("tr").count(), 24)
  await shot("evaluation-zh")
  await select("Run history", "wording")
  await page.getByText("表达变化回放 · B", { exact: true }).waitFor()
  assert.equal(await page.getByLabel("Command set").inputValue(), "wording")
  assert.equal(await page.locator(".v-quote").count(), 2)
  await page.locator(".v-scrub input").fill("18")
  await page.locator(".v-scrub input").blur()
  await page.locator(".vlab").evaluate((e) => e.scrollTo(0, 0))
  await shot("wording-zh")
  await select("Export format", "run.json")
  const diagnostic = validateBundle(JSON.parse(await download("Export selected report", "wording.json")))
  const original = gunzipSync(readFileSync("experiments/evidence/vln/wording.json.gz"))
  assert.equal(digest(JSON.stringify(diagnostic)), digest(original), "Browser changed recorded values.")
  const archive = async (name: string) => {
    const download = page.waitForEvent("download")
    await button("Download paired RGB-D").click()
    const zip = await download
    assert.equal(zip.suggestedFilename(), name)
    await zip.saveAs(join(out, name))
    const data = unzipSync(readFileSync(join(out, name)))
    const meta = JSON.parse(strFromU8(data["metadata.json"]))
    const steps = strFromU8(data["steps.jsonl"]).trim().split("\n")
    assert.equal(steps.length, meta.observations)
    assert.equal(Object.keys(data).length, 3 + steps.length * 2)
    for (const line of steps) {
      const row = JSON.parse(line)
      assert.equal(data[row.observation.rgb][24], 8)
      assert.equal(data[row.observation.depth_mm][24], 16)
      assert.equal(row.inputHash.length, 64)
    }
    return meta
  }
  const traces = await archive("D92009-wording-rgbd.zip")
  const referenceZip = await traceZip(diagnostic, 0, true)
  assert.equal(
    digest(referenceZip.data),
    digest(readFileSync(join(out, referenceZip.name))),
    "Browser and CLI produced different frame archives.",
  )
  assert.equal(traces.traces[0].id, "D92009-2")
  assert.equal(traces.traces[1].id, "D92009-1")
  assert.equal(traces.traces[0].role, "candidate")
  assert.equal(traces.traces[1].role, "candidate")
  for (const [i, role] of [
    [1, "baseline"],
    [0, "candidate"],
  ] as const) {
    const content = await download(role + " observation", "wording-" + role + ".json")
    assert.equal(digest(content), diagnostic.pairs[i].candidate.decisions[18].inputHash)
  }
  await button("对比 A 和 B").click()
  assert.equal(await page.locator(".v-quote").count(), 1)
  const ab = await archive("D92009-1-rgbd.zip")
  assert.equal(ab.traces[0].role, "baseline")
  assert.equal(ab.traces[1].role, "candidate")
  await select("Replay command", "1")
  await button("同一算法 B，换种说法").click()
  assert.equal(await page.locator(".v-quote").count(), 2)
  await select("Run history", "")
  await page.getByText("双轨迹回放", { exact: true }).waitFor()
  await button("Rewind").click()
  await button("Play replay").click()
  await page.waitForFunction(
    () => Number((document.querySelector(".v-scrub input") as HTMLInputElement).value) > 1,
  )
  await button("Pause replay").click()
  await page.locator(".v-feed").first().getByText("RGB", { exact: true }).click()
  await page.locator(".v-feed").first().getByText("Depth", { exact: true }).waitFor()
  await button("Next command").click()
  assert.equal(await page.getByLabel("Replay command").inputValue(), "0")
  await button("Previous command").click()
  await select("Filter commands", "changed")
  assert.equal(await page.locator("table").first().locator("tbody tr").count(), 1)
  await button("Replay D31033-2").click()
  await page.locator(".v-findings summary").click()
  await page.getByText(/SPL 的最短路/).waitFor()
  await button("Switch language").click()
  await page.getByText("Paired replay", { exact: true }).waitFor()
  await page.locator(".vlab").evaluate((e) => e.scrollTo(0, 0))
  for (const width of [1280, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 860 })
    assert.deepEqual(await modes.locator(":scope > *").allInnerTexts(), [
      "VLN Lab",
      "VLN Drive",
      "Open World",
    ])
    await shot("width-" + width)
  }
  await page.setViewportSize({ width: 1440, height: 982 })
  const body = await download("Template", "my_agent.py")
  assert.equal(body, readFileSync("examples/vln/template.py", "utf8"))
  await page.locator(".v-install summary").click()
  assert.equal(
    await download("Working RGB-D example", "working.py"),
    readFileSync("examples/vln/agent.py", "utf8"),
  )
  // Only create dedicated test entries after the page is already open. Never execute or
  // clean up a policy that the test did not write.
  assert.equal(realpathSync(folder), resolve(folder))
  added = mkdtempSync(join(folder, "Lab QA 文件 "))
  put(added, "agent.py", readFileSync("examples/vln/agent.py", "utf8"))
  put(added, "vln.json", JSON.stringify({ files: ["test.cfg"] }))
  put(added, "test.cfg", "integration check")
  const chosen = "local/" + basename(added)
  await button("Refresh algorithms").click()
  await page
    .getByLabel("Candidate algorithm", { exact: true })
    .locator("option")
    .filter({ hasText: basename(added) })
    .waitFor({ state: "attached" })
  await select("Candidate algorithm", chosen)
  await button("Check one step").click()
  await page.getByText(/Valid response/).waitFor()
  await page.locator(".v-options summary").click()
  await page.getByRole("checkbox").check()
  await page.getByLabel("Decision timeout").fill("5")
  await select("Command set", "quick")
  await button("Run comparison").click()
  await page.locator(".v-progress.running").waitFor()
  await shot("running")
  await page.getByText("Report saved", { exact: true }).waitFor({ timeout: 120000 })
  const id = new URL(page.url()).searchParams.get("run")!
  assert(id)
  const data = loadForAudit(join(results, id))
  const replay = await verifyMotion(data)
  assert.equal(replay.actions, replay.verifiedInputs)
  assert.equal(data.agents.candidate.name, basename(added))
  assert.equal(data.agents.candidate.assets?.[0].sha256, digest("integration check"))
  assert.equal(data.processMode, "reuse")
  assert.equal(data.timeoutMs, 5000)
  const check = comparison(data)
  assert.equal(check.wins, 1)
  assert.equal(check.losses, 0)
  assert.equal(check.b.isr, 1)
  for (const name of [
    "run.json",
    "summary.csv",
    "episodes.csv",
    "paired.csv",
    "config.json",
    "actions.jsonl",
    "report.html",
  ]) {
    await select("Export format", name)
    const content = await download("Export selected report", name)
    if (name === "run.json") assert.deepEqual(validateBundle(JSON.parse(content)), data)
    else if (name === "report.html")
      assert(content.includes("指令导航对照报告") && content.includes(data.agents.candidate.name))
    else
      assert.equal(
        digest(content),
        digest(readFileSync(join(results, id, name))),
        name + " differs from disk",
      )
  }
  await select("Run history", "")
  await page.getByText(/Recorded example ·/).waitFor()
  await select("Run history", id)
  await page.getByText(/Saved run ·/).waitFor()
  const reportInput = page.getByLabel("Import run.json", { exact: true })
  await reportInput.setInputFiles(resolve("experiments/evidence/vln/development.json.gz"))
  await page.getByText(/Imported report · development · 12/).waitFor()
  await reportInput.setInputFiles(join(out, "run.json"))
  await page.getByText(/Imported report · quick · 6/).waitFor()
  await reportInput.setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"pairs":[]}'),
  })
  await page.getByRole("alert").waitFor()
  await button("Dismiss error").click()
  await page.getByText(/Imported report ·/).waitFor()
  // Cancellation must not replace the displayed previous report.
  await button("Run comparison").click()
  await button("Cancel").click()
  await page.locator(".v-progress.canceled").waitFor()
  await page.getByText(/Imported report ·/).waitFor()
  assert.equal(await page.locator(".v-progress").getByText("Report saved").count(), 0)
  await select("Candidate algorithm", "depth")
  await button("Check one step").click()
  await page.getByText(/Valid response/).waitFor()
  assert.deepEqual(errors, [])
  const dataOut = {
    browser: browser.version(),
    screens,
    errors,
    warnings,
    replay,
    exports: 7,
    frameExports: [traces.observations, ab.observations],
    imported: true,
    malformedRejected: true,
    canceled: true,
    stepHash: demo.pairs[5].candidate.decisions[11].inputHash,
  }
  writeFileSync(join(out, "proof.json"), JSON.stringify(dataOut, null, 2))
  console.log("VLN browser checks passed", JSON.stringify(dataOut))
} catch (e) {
  console.log((await page.locator("body").innerText()).slice(0, 1250), errors)
  await page.screenshot({ path: join(out, "failure.png") })
  throw e
} finally {
  await browser.close()
  await server?.close()
  if (added && relative(folder, added) === basename(added) && basename(added).startsWith("Lab QA 文件 ")) {
    for (const [file, source] of Object.entries(trusted))
      if (existsSync(file) && readFileSync(file, "utf8") === source) unlinkSync(file)
    if (readdirSync(added).length === 0) rmdirSync(added)
  }
}

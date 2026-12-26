import { chromium } from "playwright"
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { resolve, join } from "node:path"
import { pathToFileURL } from "node:url"
import { createHash } from "node:crypto"
import assert from "node:assert/strict"
const base = resolve("docs/media")
mkdirSync(".local", { recursive: true })
const out = mkdtempSync(".local/media-review-")
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const names = readdirSync(base)
  .filter((f) => f.endsWith(".png"))
  .sort()
const url = (name: string) => pathToFileURL(join(base, name)).href
const digest = (file: string) =>
  createHash("sha256")
    .update(readFileSync(join(base, file)))
    .digest("hex")
try {
  // Open local files so the test does not depend on a running Vite server.
  const gallery = join(out, "review.html")
  writeFileSync(
    gallery,
    "<!doctype html><style>*{box-sizing:border-box}body{margin:0;padding:8px;background:#131b1f;display:grid;grid-template-columns:repeat(4,1fr);gap:7px}img{width:100%}div{color:white;font:13px system-ui}</style>" +
      names.map((f) => '<div><img src="' + url(f) + '">' + f + "</div>").join(""),
  )
  await page.goto(pathToFileURL(resolve(gallery)).href)
  const sizes = await page.evaluate(async () =>
    Promise.all(
      [...document.images].map(async (img) => {
        await img.decode()
        return [img.naturalWidth, img.naturalHeight]
      }),
    ),
  )
  assert.equal(sizes.length, names.length)
  await page.screenshot({ path: join(out, "gallery.png"), fullPage: true })
  const images = names.map((file, i) => ({
    file,
    sha256: digest(file),
    width: sizes[i][0],
    height: sizes[i][1],
  }))
  const file = "drive.webm"
  const player = join(out, "player.html")
  writeFileSync(
    player,
    '<!doctype html><style>body{margin:0;background:#12181b}video{width:100%}</style><video preload="auto" src="' +
      url(file) +
      '"></video>',
  )
  await page.goto(pathToFileURL(resolve(player)).href)
  await page.waitForFunction(() => document.querySelector("video")?.readyState! >= 2)
  const metadata = await page.locator("video").evaluate((v) => {
    if (!(v instanceof HTMLVideoElement)) throw Error("Missing video")
    v.pause()
    return { duration: v.duration, width: v.videoWidth, height: v.videoHeight }
  })
  assert(metadata.width === 1440 && metadata.height === 900 && metadata.duration > 25)
  const seeks = []
  for (const fraction of [0.1, 0.27, 0.37, 0.49, 0.55, 0.61, 0.84, 0.96]) {
    const target = fraction * metadata.duration
    const decoded = await page.locator("video").evaluate(async (v, t) => {
      if (!(v instanceof HTMLVideoElement)) throw Error("Missing video")
      const done = new Promise<void>((ok) => v.addEventListener("seeked", () => ok(), { once: true }))
      v.currentTime = t
      await done
      return v.currentTime
    }, target)
    assert(Math.abs(decoded - target) < 0.2)
    await page.waitForTimeout(230)
    await page.screenshot({ path: join(out, "frame-" + fraction + ".png") })
    seeks.push(decoded)
  }
  const result = {
    browser: browser.version(),
    images,
    video: { file, sha256: digest(file), ...metadata, seeks },
  }
  writeFileSync(join(out, "media.json"), JSON.stringify(result, null, 2))
  console.log(
    images.length,
    "images verified,",
    metadata.duration,
    "seconds of video,",
    seeks.length,
    "seeks",
  )
  console.log("Review", out)
} finally {
  await browser.close()
}

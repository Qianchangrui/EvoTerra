// This launcher also ships with the compiled site. Keep it free of npm imports.
import { createServer } from "node:http"
import { readFileSync, readdirSync } from "node:fs"
import { extname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { spawn } from "node:child_process"

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".gz": "application/gzip",
  ".zip": "application/zip",
}
const host = "127.0.0.1"

// Enumerate built assets once. Requests only read this in-memory allowlist.
// No routes serve source, user snapshots, experiment logs or the parent folder.
function assets() {
  const root = fileURLToPath(new URL("../dist/", import.meta.url))
  const files = new Map()
  for (const part of ["", "assets", "licenses"]) {
    const dir = join(root, part)
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const mime = types[extname(item.name)]
      if (!item.isFile() || !mime || (!part && !["index.html", "mark.svg"].includes(item.name))) continue
      const key = "/" + (part ? part + "/" : "") + encodeURIComponent(item.name)
      files.set(key, { body: readFileSync(join(dir, item.name)), mime })
    }
  }
  if (!files.has("/index.html")) throw new Error("Build the site first with npm run build.")
  files.set("/__vln/session", { body: Buffer.from('{"mode":"viewer"}'), mime: "application/json" })
  files.set("/", files.get("/index.html"))
  return files
}

export async function startOffline(port = 5174) {
  const files = assets()
  const server = createServer((req, res) => {
    const { port } = server.address()
    res.setHeader("Cache-Control", "no-store")
    res.setHeader("X-Content-Type-Options", "nosniff")
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin")
    if (req.headers.host !== host + ":" + port) {
      res.writeHead(403).end()
      return
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end()
      return
    }
    const file = files.get(req.url.split("?")[0])
    if (!file) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { "Content-Type": file.mime, "Content-Length": file.body.length })
    res.end(req.method === "HEAD" ? undefined : file.body)
  })
  await new Promise((resolve, reject) => {
    const failed = (e) => {
      if (e.code === "EADDRINUSE" && port !== 0) {
        port = 0
        server.once("error", failed)
        server.listen(port, host)
      } else reject(e)
    }
    server.once("error", failed)
    server.once("listening", () => {
      server.off("error", failed)
      resolve()
    })
    server.listen(port, host)
  })
  return { server, url: "http://" + host + ":" + server.address().port + "/" }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await startOffline()
  console.log("EvoTerra offline · " + url)
  console.log("Keep this terminal open. Press Ctrl+C to stop the local server.")
  if (process.argv.includes("--open") && process.platform === "win32") {
    const browser = spawn("explorer.exe", [url], { detached: true, windowsHide: true, stdio: "ignore" })
    browser.once("error", () => console.log("Open the displayed address in your browser."))
    browser.unref()
  }
}

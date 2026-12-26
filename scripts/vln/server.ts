import { fork, spawn, type ChildProcess } from "node:child_process"
import { randomBytes } from "node:crypto"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { isIP } from "node:net"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { Plugin, PreviewServer, ViteDevServer } from "vite"
import { suites, suiteSize, type Job, type Menu, type Suite } from "../../src/vln/protocol.ts"
import { buildCustomDepotTasks, type CustomDepotSpec } from "../../src/vln/depot.ts"
import { folder, listAlgorithms, publicInfo, pythonPath, root, selectAlgorithm } from "./discovery.ts"
import { getReport, listRuns, newId } from "./registry.ts"
import { deletePolicy, uploadPolicy } from "./upload.ts"
import { FolderTransfer } from "./transfer.ts"
import {
  deleteEvaluator,
  listEvaluators,
  saveFormulaEvaluator,
  toggleEvaluator,
  uploadScriptEvaluator,
} from "./evaluators.ts"
import { LiveVlnService } from "../field/live-service.ts"
import { WorldService } from "../field/service.ts"
import { seriesZip } from "../field/bundle.ts"
import { downloadWorld, readWorld, sequenceRows, storedRows, worldFolder } from "../field/archive.ts"

// Uploads and policy execution are limited to this local runner and its registry.
function sameMachine(req: IncomingMessage) {
  const address = req.socket.remoteAddress?.replace(/^::ffff:/, "") ?? ""
  const host = req.headers.host ?? "",
    localPort = req.socket.localPort
  if (!isIP(address) || !["127.0.0.1", "::1"].includes(address) || !localPort) return false
  if (!["127.0.0.1", "localhost", "[::1]"].some((name) => host === name + ":" + localPort)) return false
  const origin = req.headers.origin
  return (
    req.headers["x-evoterra-lab"] === "1" &&
    (!req.headers["sec-fetch-site"] || req.headers["sec-fetch-site"] === "same-origin") &&
    ((req.method === "GET" && !origin) || origin === "http://" + host)
  )
}
async function body(req: IncomingMessage, limit = 3072) {
  if (req.headers["content-type"] !== "application/json") throw Error("A JSON selection is required.")
  let content = ""
  req.setEncoding("utf8")
  for await (const part of req) {
    content += part
    if (content.length > limit) throw Error("Selection too large.")
  }
  return JSON.parse(content)
}
function send(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  })
  res.end(Buffer.isBuffer(value) ? value : JSON.stringify(value))
}
export function install(server: ViteDevServer | PreviewServer) {
  const world = new WorldService()
  const liveService = new LiveVlnService()
  const transfer = new FolderTransfer()
  let job: Job | undefined, child: ChildProcess | undefined
  const token = randomBytes(32).toString("hex")
  function stop() {
    if (child?.connected) child.send("cancel", () => {})
  }
  server.httpServer?.once("close", () => {
    transfer.close()
    stop()
    void liveService.stop()
    void world.cancel(undefined, "Local runner closed")
  })
  server.middlewares.use("/__vln", async (req, res) => {
    if (!sameMachine(req)) return send(res, 403, { error: "Open VLN Lab from this computer on 127.0.0.1." })
    try {
      const path = req.url ?? "/"
      if (req.method === "GET" && path === "/session") {
        const state: Menu = {
          token,
          folder,
          agents: listAlgorithms().map(publicInfo),
          python: pythonPath(),
          runs: listRuns(),
          evaluators: listEvaluators(),
          job,
        }
        return send(res, 200, state)
      }
      if (req.method === "GET" && path === "/evaluators")
        return send(res, 200, { evaluators: listEvaluators() })
      if (req.method === "GET" && path === "/status") return send(res, 200, { job })
      if (req.method === "GET" && path.startsWith("/reports/"))
        return send(res, 200, getReport(path.slice("/reports/".length)))
      if (req.method !== "POST" || req.headers["x-evoterra-session"] !== token)
        return send(res, 403, { error: "Refresh the local session." })
      if (path.startsWith("/upload/")) {
        if (path === "/upload/cancel") return send(res, 200, { ok: transfer.cancel((await body(req)).id) })
        if (child || world.active || liveService.active)
          return send(res, 409, { error: "Finish the running evaluation before uploading." })
        if (path === "/upload/start") return send(res, 200, transfer.start(await body(req, 65536)))
        if (path === "/upload/finish") return send(res, 200, transfer.finish((await body(req)).id))
        if (path === "/upload/part") {
          if (req.headers["content-type"] !== "application/octet-stream")
            throw Error("Expected a binary model part.")
          const result = await transfer.part(
            String(req.headers["x-evoterra-transfer"]),
            Number(req.headers["x-evoterra-index"]),
            Number(req.headers["x-evoterra-offset"]),
            req,
          )
          return send(res, 200, result)
        }
        throw Error("Unknown upload request.")
      }
      const request = await body(
        req,
        path === "/upload"
          ? 192 * 1024 * 1024
          : path === "/world/open"
            ? 4 * 1024 * 1024
            : path === "/world/end"
              ? 12 * 1024 * 1024
              : path === "/world/act"
                ? 128 * 1024
                : path === "/live/act"
                  ? 1024 * 1024
                  : path === "/evaluators/upload"
                    ? 4 * 1024 * 1024
                    : path === "/run"
                      ? 256 * 1024
                      : 3072,
      )
      if (path === "/upload") {
        if (child || world.active || liveService.active)
          return send(res, 409, { error: "Finish the running evaluation before uploading." })
        return send(res, 200, uploadPolicy(request))
      }
      if (path === "/delete-policy") {
        if (child || world.active || liveService.active)
          return send(res, 409, { error: "Finish the running evaluation before removing a policy." })
        return send(res, 200, deletePolicy(request.id))
      }
      if (path === "/evaluators/toggle")
        return send(res, 200, { evaluators: toggleEvaluator(String(request.id), request.enabled === true) })
      if (path === "/evaluators/save")
        return send(res, 200, { evaluators: saveFormulaEvaluator(request.def) })
      if (path === "/evaluators/delete")
        return send(res, 200, { evaluators: deleteEvaluator(String(request.id)) })
      if (path === "/evaluators/upload")
        return send(res, 200, { evaluators: await uploadScriptEvaluator(request) })
      if (path.startsWith("/live/")) {
        const op = path.slice("/live/".length)
        if (op === "start" && (child || world.active))
          return send(res, 409, { error: "Finish the running evaluation before starting a live policy." })
        return send(res, 200, await liveService.handle(op, request))
      }
      if (path.startsWith("/world/")) {
        const op = path.slice("/world/".length)
        if (op === "open" && liveService.active)
          return send(res, 409, { error: "Stop the live continuous-world policy first." })
        if (op === "history") return send(res, 200, storedRows(worldFolder, 80, true))
        if (op === "read")
          return send(res, 200, {
            result: readWorld(worldFolder, request.id),
            rows: sequenceRows(worldFolder, request.id),
          })
        if (op === "download") {
          const bytes =
            request.file === "series.zip"
              ? seriesZip(worldFolder, request.id)
              : downloadWorld(worldFolder, request.id, request.file)
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Disposition": "attachment",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Cross-Origin-Resource-Policy": "same-origin",
          })
          return res.end(bytes)
        }
        if (child)
          return send(res, 409, { error: "VLN Lab is running. Finish or cancel the lab evaluation first." })
        return send(res, 200, await world.handle(op, request))
      }
      if (path === "/cancel") {
        if (!job || job.state !== "running" || request.id !== job.id)
          return send(res, 409, { error: "No matching active evaluation." })
        stop()
        return send(res, 200, { ok: true })
      }
      if (path === "/folder" && process.platform === "win32") {
        await new Promise<void>((resolve, reject) => {
          const win = spawn(join(process.env.SystemRoot ?? "C:\\Windows", "explorer.exe"), [folder], {
            windowsHide: true,
            stdio: "ignore",
            detached: true,
          })
          win.once("error", reject)
          win.once("spawn", () => {
            win.unref()
            resolve()
          })
        })
        return send(res, 200, { ok: true })
      }
      if (path !== "/run" && path !== "/probe") return send(res, 404, { error: "Unknown lab action." })
      const checking = path === "/probe"
      if (child || world.active || liveService.active)
        return send(res, 409, { error: "An evaluation is already in progress." })
      const { candidate, baseline, suite, reuse, timeoutMs } = request as {
        candidate: string
        baseline: string
        suite: Suite
        reuse: boolean
        timeoutMs: number
      }
      if (
        !suites.includes(suite) ||
        typeof reuse !== "boolean" ||
        !Number.isInteger(timeoutMs) ||
        timeoutMs < 50 ||
        timeoutMs > 600000
      )
        throw Error("Invalid suite or response budget.")
      const customSpecs = (suite === "custom" && !checking ? request.customTasks : undefined) as
        CustomDepotSpec[] | undefined
      // Builds and validates the geometry. The runner process rebuilds the same tasks from the file.
      const customTotal = suite === "custom" && !checking ? buildCustomDepotTasks(customSpecs).length : 0
      const list = listAlgorithms()
      const b = selectAlgorithm(candidate, list, true),
        a = checking ? b : selectAlgorithm(baseline, list, true)
      if ((!checking && a.hash !== request.baselineHash) || b.hash !== request.candidateHash)
        throw Error("A controller changed. Refresh your selection before running.")
      if (!checking && a.path === b.path) throw Error("Choose different controllers.")
      if ([a, b].some((s) => s.kind === "python") && !pythonPath())
        throw Error("Set EVOTERRA_PYTHON and restart.")
      const id = newId()
      const args = [
        "--registered",
        "--agent",
        b.id,
        "--baseline",
        a.id,
        "--id",
        id,
        "--suite",
        suite,
        "--timeout",
        String(timeoutMs),
        "--expected",
        b.hash,
        "--reference",
        a.hash,
      ]
      if (reuse) args.push("--reuse")
      if (checking) args.push("--check")
      let customFile: string | undefined
      if (suite === "custom" && !checking) {
        mkdirSync(join(root, ".local"), { recursive: true })
        customFile = join(root, ".local", "custom-" + id + ".json")
        writeFileSync(customFile, JSON.stringify(customSpecs))
        args.push("--custom-tasks", customFile)
      }
      const proc = (child = fork(join(root, "scripts", "vln.ts"), args, {
        cwd: root,
        execArgv: ["--import", "tsx"],
        windowsHide: true,
        stdio: ["ignore", "ignore", "pipe", "ipc"],
      }))
      const current: Job = (job = {
        id,
        state: "running",
        completed: 0,
        total: checking ? 1 : (suite === "custom" ? customTotal : suiteSize(suite)) * 2,
        message: "Starting the agent host",
        candidate,
        baseline,
        suite,
        checking,
      })
      let lastError = ""
      proc.stderr?.setEncoding("utf8").on("data", (s) => {
        lastError = (lastError + s).slice(-480)
      })
      proc.once("error", (err) => {
        current.state = "failed"
        current.message = err.message
      })
      proc.on("message", (msg: Pick<Job, "message" | "completed" | "state" | "probe">) => {
        current.message = msg.message
        if (msg.state === "running") current.completed = msg.completed
        else {
          if (msg.probe) current.probe = msg.probe
          current.state = msg.state
        }
      })
      proc.once("close", () => {
        if (customFile) rmSync(customFile, { force: true })
        if (current.state === "running") {
          current.state = "failed"
          current.message = lastError || "The evaluation ended before writing a complete report."
        }
        if (child === proc) child = undefined
      })
      return send(res, 202, current)
    } catch (e) {
      send(res, 400, { error: (e as Error).message.slice(0, 1000) })
    }
  })
}
export function vlnPlugin(): Plugin {
  return {
    name: "evoterra-local-vln",
    configureServer(server) {
      install(server)
    },
    configurePreviewServer(server) {
      install(server)
    },
  }
}

import { existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { makePacket } from "../../src/vln/inputs.ts"
import type { Controller, Motion, Role } from "../../src/vln/protocol"
import {
  FIELD_PROTOCOL,
  type Prediction,
  type OpenWorld,
  type ActWorld,
  type RunSide,
  type LiveSide,
  type CloseWorld,
  type Ended,
  type Round,
  type WorldResult,
} from "../../src/field/types.ts"
import { roundOf } from "../../src/field/summary.ts"
import { validateOpen, validateTrip } from "../../src/field/contract.ts"
import { grade, tolerance, worldEvalContext } from "../../src/field/scoring.ts"
import { GRID } from "../../src/field/planner.ts"
import { Host } from "../vln/host.ts"
import { listAlgorithms, selectAlgorithm, ensureUnchanged, digest, type Algorithm } from "../vln/discovery.ts"
import { enabledEvaluators, evaluateContexts, evaluatorsFolder } from "../vln/evaluators.ts"
import { modelFiles } from "../vln/assets.ts"
import { newId } from "../vln/registry.ts"
import {
  archiveSensors,
  worldFolder,
  setupFolder,
  writeResult,
  sequenceRows,
  saveSequence,
} from "./archive.ts"

const validKey = (key: unknown): key is string => typeof key === "string" && /^[a-f0-9-]{36}$/.test(key)
interface Selection {
  candidate: string
  candidateHash: string
  timeoutMs: number
  key: string
  baseline?: string
  baselineHash?: string
}
function pick(req: Selection, list: Algorithm[]) {
  if (
    !req ||
    !validKey(req.key) ||
    !Number.isInteger(req.timeoutMs) ||
    req.timeoutMs < 50 ||
    req.timeoutMs > 600000
  )
    throw Error("Invalid session key or action timeout.")
  const candidate = selectAlgorithm(req.candidate, list, true)
  const baseline = req.baseline ? selectAlgorithm(req.baseline, list, true) : undefined
  if (candidate.hash !== req.candidateHash || baseline?.hash !== req.baselineHash)
    throw Error("Controller changed. Refresh the list first.")
  if (candidate.path === baseline?.path) throw Error("Choose different controllers.")
  return { candidate, baseline }
}

class Session {
  abort = new AbortController()
  id = newId().replace(/^vln-/, "world-")
  created = new Date().toISOString()
  host?: Host
  controller?: Controller
  folder?: string
  req?: OpenWorld
  selection: ReturnType<typeof pick>
  role: Role = "candidate"
  predictions: Prediction[] = []
  motions: Motion[] = []
  images: Record<string, Uint8Array> = {}
  baseline?: RunSide
  busy = false
  idle?: ReturnType<typeof setTimeout>
  constructor(
    readonly args: Selection,
    list: Algorithm[],
    private dir: string,
    private evaluatorsDir = evaluatorsFolder,
  ) {
    this.selection = pick(args, list)
  }
  get signal() {
    return this.abort.signal
  }
  async inspect() {
    const host = (this.host = new Host(this.selection.candidate, this.args.timeoutMs, this.signal))
    return await host.start()
  }
  async open(req: OpenWorld) {
    validateOpen(req)
    this.req = req
    this.folder = setupFolder(this.dir, this.id, req.start)
    return this.start(this.selection.baseline ? "baseline" : "candidate")
  }
  async start(role: Role): Promise<LiveSide> {
    const req = this.req!,
      algorithm = this.selection[role]!
    this.role = role
    this.predictions = []
    this.motions = []
    const assets = await modelFiles(algorithm, this.signal)
    this.signal.throwIfAborted()
    const host = (this.host = new Host(algorithm, req.timeoutMs, this.signal))
    const controller = await host.start()
    if (assets) controller.assets = assets
    this.controller = controller
    await host.reset(req.mission.instruction)
    return { id: this.id, role, controller }
  }
  async act(input: ActWorld) {
    const { step, motion, rgb, depth_mm, laser } = input
    const host = this.host!,
      m = this.req!.mission
    if (step !== this.predictions.length || step >= m.steps || this.predictions.at(-1)?.action.stop)
      throw Error("Unexpected decision number.")
    if (JSON.stringify(motion.previous) !== JSON.stringify(this.predictions.at(-1)?.action ?? null))
      throw Error("Unexpected previous action.")
    const present = [rgb !== undefined, depth_mm !== undefined, laser !== undefined]
    if (
      present[0] !== host.sensors.includes("rgb") ||
      present[1] !== host.sensors.includes("depth_mm") ||
      present[2] !== host.sensors.includes("lidar")
    )
      throw Error("Sensor selection does not match the running controller.")
    const packet = makePacket(m.instruction, step, m.steps, motion, { ...laser, rgb, depth_mm }, host.sensors)
    const { action, ms } = await host.act(packet)
    this.signal.throwIfAborted()
    const prediction: Prediction = { action, ms, inputHash: digest(JSON.stringify(packet)) }
    if (packet.rgb) prediction.rgbHash = digest(Buffer.from(packet.rgb, "base64"))
    if (packet.depth_mm) prediction.depthHash = digest(Buffer.from(packet.depth_mm, "base64"))
    if (packet.lidar)
      prediction.laser = {
        lidar: packet.lidar,
        lidar_angles: packet.lidar_angles!,
        lidar_max_m: packet.lidar_max_m!,
      }
    archiveSensors(this.images, this.role, packet)
    this.predictions.push(prediction)
    this.motions.push(motion)
    return { action, ms, inputHash: prediction.inputHash }
  }
  async end({ trip }: CloseWorld): Promise<Ended> {
    const { mission, start, timeoutMs, quality, sequence } = this.req!
    validateTrip(start, mission, trip, this.predictions)
    if (trip.steps.some((s, i) => JSON.stringify(s.motion) !== JSON.stringify(this.motions[i])))
      throw Error("Motion packet mismatch.")
    const algorithm = this.selection[this.role]!
    await this.host!.close()
    this.host = undefined
    this.signal.throwIfAborted()
    ensureUnchanged(algorithm)
    const assets = await modelFiles(algorithm, this.signal)
    if (JSON.stringify(assets) !== JSON.stringify(this.controller!.assets))
      throw Error("A tracked model file changed during evaluation.")
    const side: RunSide = {
      controller: this.controller!,
      predictions: this.predictions,
      trip,
      grade: grade(mission, trip),
    }
    if (this.role === "baseline") {
      this.baseline = side
      return { next: await this.start("candidate") }
    }
    // Custom metrics are optional. With none switched on, the record is unchanged.
    const active = enabledEvaluators(this.evaluatorsDir)
    if (active.length) {
      const sides = [this.baseline, side].filter((s): s is RunSide => !!s)
      const rows = await evaluateContexts(
        sides.map((s) => worldEvalContext(start, mission, s)),
        active,
        this.evaluatorsDir,
      )
      sides.forEach((s, i) => (s.customScores = rows[i]))
    }
    const { snapshot } = start,
      { config } = snapshot
    const result: WorldResult = {
      id: this.id,
      protocol: FIELD_PROTOCOL,
      created: this.created,
      seed: config.seed,
      biome: config.biome,
      initialWeather: snapshot.events.weather,
      setting: config.room ? "room" : config.volatile ? "changing" : "world",
      sequence,
      events: config.events,
      source: start.source,
      far: start.far,
      ...(start.outOfView ? { outOfView: true } : {}),
      start: snapshot.body.pose,
      tick: snapshot.tick,
      mission,
      stations: start.targets.filter((t) => t.kind === "pad"),
      obstacles: start.obstacles,
      quality,
      timeoutMs,
      candidate: side,
      baseline: this.baseline,
      grid: GRID,
      tolerance: mission.goal ? tolerance(mission.goal) : null,
      ...(active.length ? { customMetrics: active } : {}),
    }
    if (this.baseline) {
      const a = this.baseline.predictions[0],
        b = side.predictions[0]
      for (const key of ["rgbHash", "depthHash", "laser"] as const)
        if (a[key] && b[key] && JSON.stringify(a[key]) !== JSON.stringify(b[key]))
          throw Error("Paired initial observations differ for " + key + ". Retry at a fixed render quality.")
      if (JSON.stringify(this.baseline.trip.steps[0].reference) !== JSON.stringify(trip.steps[0].reference))
        throw Error("Initial routes differ between controllers.")
    }
    this.signal.throwIfAborted()
    const row = writeResult(this.folder!, result, this.images)
    if (sequence.index === sequence.total)
      saveSequence(this.dir, sequence.index === 1 ? [row] : sequenceRows(this.dir, this.id))
    return { result }
  }
  private closing?: Promise<void>
  close(reason?: string) {
    return (this.closing ??= this.dispose(reason))
  }
  private async dispose(reason?: string) {
    if (this.idle) clearTimeout(this.idle)
    if (reason) this.abort.abort()
    await this.host?.close()
    if (
      reason &&
      this.folder &&
      !existsSync(join(this.folder, "complete.json")) &&
      !existsSync(join(this.folder, "incomplete.json"))
    ) {
      const partial = {
        id: this.id,
        reason: reason.slice(0, 500),
        created: this.created,
        role: this.role,
        sequence: this.req?.sequence,
        completedSteps: this.predictions.length,
        scored: false,
      }
      writeFileSync(join(this.folder, "incomplete.json"), JSON.stringify(partial) + "\n", { flag: "wx" })
    }
  }
}

// Exactly one local model call at a time. A stale tab can neither advance nor
// abort the other tab's job. Idle cleanup also covers a closed browser window.
export class WorldService {
  private session?: Session
  // A short cancel POST can overtake a large open/act POST on a second socket.
  // Keep only recent keys. Each trial uses an independent random UUID.
  private canceled = new Set<string>()
  private committed?: { key: string; row: Round }
  constructor(
    private dir = worldFolder,
    private list = () => listAlgorithms(),
    private evaluatorsDir = evaluatorsFolder,
  ) {}
  get active() {
    return !!this.session
  }
  async cancel(key?: string, reason = "Canceled") {
    const s = this.session
    if (!s || (key !== undefined && key !== s.args.key)) return false
    await s.close(reason)
    if (this.session === s) this.session = undefined
    return true
  }
  async handle(route: string, body: any) {
    if (route === "cancel") {
      const key = body?.key
      if (!validKey(key)) throw Error("Missing cancellation key.")
      this.canceled.add(key)
      if (this.canceled.size > 64) this.canceled.delete(this.canceled.values().next().value!)
      const ok = await this.cancel(key)
      return { ok, completed: this.committed?.key === key ? this.committed.row : undefined }
    }
    if (this.canceled.has(body?.key)) return { canceled: true }
    if (route === "open" || route === "inspect") {
      if (this.session) throw Error("A controller is already active on this computer.")
      this.session = new Session(body, this.list(), this.dir, this.evaluatorsDir)
    } else if (route !== "act" && route !== "end") throw Error("Unknown world operation.")
    const s = this.session
    if (
      !s ||
      s.args.key !== body?.key ||
      ((route === "act" || route === "end") && (body.id !== s.id || body.role !== s.role))
    )
      throw Error("Stale world request.")
    if (s.busy) throw Error("Wait for the pending model call.")
    if (s.idle) clearTimeout(s.idle)
    s.busy = true
    try {
      const answer =
        route === "inspect"
          ? await s.inspect()
          : route === "open"
            ? await s.open(body)
            : route === "act"
              ? await s.act(body)
              : await s.end(body)
      s.signal.throwIfAborted()
      if (route === "inspect" || "result" in answer) {
        if ("result" in answer) this.committed = { key: s.args.key, row: roundOf(answer.result) }
        await s.close()
        if (this.session === s) this.session = undefined
      } else s.idle = setTimeout(() => void this.cancel(s.args.key, "Inactive tab"), 600000).unref()
      return answer
    } catch (e) {
      const canceled = this.canceled.has(s.args.key) && s.signal.aborted
      await this.cancel(s.args.key, String(e))
      if (canceled) return { canceled: true }
      throw e
    } finally {
      s.busy = false
    }
  }
}

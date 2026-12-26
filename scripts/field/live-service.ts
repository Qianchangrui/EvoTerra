import type { Controller, Motion, Laser } from "../../src/vln/protocol.ts"
import { makePacket } from "../../src/vln/inputs.ts"
import { Host } from "../vln/host.ts"
import { listAlgorithms, selectAlgorithm, type Algorithm } from "../vln/discovery.ts"

const validKey = (key: unknown): key is string => typeof key === "string" && /^[a-f0-9-]{36}$/.test(key)
const MAX_PROMPT = 800
type Live = {
  key: string
  host: Host
  controller: Controller
  instruction: string
  busy: boolean
  abort: AbortController
  idle?: ReturnType<typeof setTimeout>
}
const text = (value: unknown) => {
  if (typeof value !== "string" || !value.trim() || value.length > MAX_PROMPT)
    throw Error("Use an instruction with 1 to " + MAX_PROMPT + " characters.")
  return value
}
// One continuous-world policy at a time. It keeps its process, so a model loads once while the
// user changes the prompt as often as needed. The browser is the only source of camera frames.
export class LiveVlnService {
  private s?: Live
  constructor(private list: () => Algorithm[] = () => listAlgorithms()) {}
  get active() {
    return !!this.s
  }
  async stop(key?: string) {
    const s = this.s
    if (!s || (key !== undefined && key !== s.key)) return false
    this.s = undefined
    if (s.idle) clearTimeout(s.idle)
    s.abort.abort()
    await s.host.close()
    return true
  }
  async handle(op: string, body: any) {
    if (op === "stop") return { ok: await this.stop(validKey(body?.key) ? body.key : undefined) }
    if (!validKey(body?.key)) throw Error("Invalid live session key.")
    if (op === "start") {
      if (this.s) throw Error("A live policy is already running. Stop it first.")
      const timeoutMs = body.timeoutMs
      if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 600000) throw Error("Invalid action timeout.")
      const algorithm = selectAlgorithm(String(body.candidate), this.list(), true)
      if (algorithm.hash !== body.candidateHash) throw Error("Controller changed. Refresh the list first.")
      const abort = new AbortController()
      const host = new Host(algorithm, timeoutMs, abort.signal)
      try {
        const controller = await host.start()
        const instruction = text(body.instruction)
        await host.reset(instruction)
        const s: Live = { key: body.key, host, controller, instruction, busy: false, abort }
        this.s = s
        this.touch(s)
        return { key: s.key, controller }
      } catch (e) {
        abort.abort()
        await host.close()
        throw e
      }
    }
    const s = this.s
    if (!s || s.key !== body.key) throw Error("Stale live request.")
    if (s.busy) throw Error("Wait for the pending model call.")
    s.busy = true
    if (s.idle) clearTimeout(s.idle)
    try {
      if (op === "prompt") {
        const instruction = text(body.instruction)
        if (body.resetMemory === false) await s.host.setInstruction(instruction)
        else await s.host.reset(instruction)
        s.instruction = instruction
        return { ok: true }
      }
      if (op === "act") {
        const { step, motion, rgb, depth_mm, laser } = body as {
          step: number
          motion: Motion
          rgb?: string
          depth_mm?: string
          laser?: Laser
        }
        if (!Number.isInteger(step) || step < 0) throw Error("Invalid decision number.")
        const sensors = s.host.sensors
        if (
          (rgb !== undefined) !== sensors.includes("rgb") ||
          (depth_mm !== undefined) !== sensors.includes("depth_mm") ||
          (laser !== undefined) !== sensors.includes("lidar")
        )
          throw Error("Sensor selection does not match the running controller.")
        const packet = makePacket(s.instruction, step, 1_000_000, motion, { ...laser, rgb, depth_mm }, sensors)
        const { action, ms } = await s.host.act(packet)
        s.abort.signal.throwIfAborted()
        return { action, ms }
      }
      throw Error("Unknown live operation.")
    } finally {
      s.busy = false
      if (this.s === s) this.touch(s)
    }
  }
  private touch(s: Live) {
    if (s.idle) clearTimeout(s.idle)
    s.idle = setTimeout(() => void this.stop(s.key), 900000).unref()
  }
}

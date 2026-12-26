import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { join } from "node:path"
import { agentDir, bridgeFolder, pythonPath, ensureUnchanged, type Algorithm } from "./discovery.ts"
import { parseAction, type Controller, type Sensor, type SensorPacket } from "../../src/vln/protocol.ts"
import { makePacket, normalizeSensors } from "../../src/vln/inputs.ts"

type Answer = {
  ready?: boolean
  runtime?: string
  reset?: boolean
  action?: unknown
  error?: string
  sensors?: unknown
  sensorSource?: Controller["sensorSource"]
  callback?: boolean
}
type Pending = {
  resolve: (r: Answer) => void
  reject: (e: Error) => void
  timer: ReturnType<typeof setTimeout>
}

// One request in flight, no shell, bounded replies and timeout. This isolates process lifetime,
// not OS privileges. Only explicitly selected trusted code belongs in the installation folder.
export class Host {
  sensors: Sensor[] = []
  private instruction?: string
  private child: ChildProcessWithoutNullStreams
  private pending?: Pending
  private stopped = false
  private buffer = ""
  private stderr = ""
  private loadStart = performance.now()
  private failure?: Error
  private abort = () => this.fail(Error("Run canceled"))
  private closed: Promise<void>
  constructor(
    private algorithm: Algorithm,
    private timeout: number,
    private signal: AbortSignal,
  ) {
    ensureUnchanged(algorithm)
    const py = algorithm.kind === "python"
    const command = py ? pythonPath() : process.execPath
    if (!command)
      throw Error(
        "Python was not found. Set EVOTERRA_PYTHON to an existing interpreter path, then restart the server.",
      )
    const args = py
      ? ["-B", "-u", "-X", "utf8", join(bridgeFolder, "python_host.py"), algorithm.path]
      : [join(bridgeFolder, "js-host.mjs"), algorithm.path]
    const child = (this.child = spawn(command, args, {
      cwd: agentDir(algorithm),
      windowsHide: true,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    }))
    this.closed = new Promise((resolve) => child.once("close", () => resolve()))
    child.stderr.setEncoding("utf8")
    child.stderr.on("data", (s) => {
      this.stderr = (this.stderr + s).slice(-2048)
    })
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (s) => this.read(s))
    child.once("error", (err) => this.fail(err))
    child.stdin.once("error", (err) => this.fail(err))
    child.once("close", (code) => {
      if (!this.stopped) this.fail(Error("Agent process ended (" + code + "). " + this.stderr.slice(-400)))
    })
    signal.addEventListener("abort", this.abort, { once: true })
    if (signal.aborted) this.abort()
  }
  private fail(error: Error) {
    if (this.failure || this.stopped) return
    this.failure = error
    if (this.pending) {
      clearTimeout(this.pending.timer)
      this.pending.reject(error)
      this.pending = undefined
    }
    if (this.child.exitCode === null) this.child.kill()
  }
  private read(s: string) {
    if (this.stopped) return
    this.buffer += s
    if (this.buffer.length > 16384) {
      this.fail(Error("Agent response exceeded 16 KiB."))
      return
    }
    const n = this.buffer.indexOf("\n")
    if (n === -1) return
    const pending = this.pending
    if (!pending || this.buffer.slice(n + 1).trim()) {
      this.fail(Error("Unexpected agent output on stdout."))
      return
    }
    let msg: Answer
    try {
      msg = JSON.parse(this.buffer.slice(0, n))
      if (!msg || typeof msg !== "object") throw Error()
    } catch {
      this.fail(Error("Invalid agent response. Send diagnostic output to stderr."))
      return
    }
    this.buffer = this.buffer.slice(n + 1)
    if (msg.error) {
      this.fail(Error(String(msg.error)))
      return
    }
    clearTimeout(pending.timer)
    this.pending = undefined
    pending.resolve(msg)
  }
  private ask(op: string, observation?: Partial<SensorPacket>, instruction?: string) {
    return new Promise<Answer>((resolve, reject) => {
      if (this.failure) return reject(this.failure)
      if (this.stopped || this.pending) return reject(Error("Invalid controller state"))
      const wait = op === "load" ? Math.max(90000, this.timeout) : this.timeout
      this.pending = {
        resolve,
        reject,
        timer: setTimeout(() => this.fail(Error(op + " timed out after " + wait + " ms.")), wait),
      }
      if (op !== "load") this.child.stdin.write(JSON.stringify({ op, observation, instruction }) + "\n")
    })
  }
  async start(): Promise<Controller> {
    const response = await this.ask("load")
    if (!response.ready || !response.runtime) throw Error("Agent did not signal readiness.")
    const { name, kind, hash } = this.algorithm
    this.sensors = normalizeSensors(response.sensors)
    return {
      name,
      kind,
      sha256: hash,
      runtime: response.runtime,
      loadMs: performance.now() - this.loadStart,
      sensors: this.sensors,
      sensorSource: response.sensorSource,
      instructionMode: response.callback ? "callback" : "cached",
    }
  }
  async reset(instruction?: string) {
    if (!(await this.ask("reset", undefined, instruction)).reset) throw Error("Invalid agent reset reply.")
    this.instruction = instruction
  }
  // Live continuous worlds can change the single active prompt between decisions.
  async setInstruction(instruction: string) {
    if (!(await this.ask("instruction", undefined, instruction)).reset)
      throw Error("Invalid agent instruction reply.")
    this.instruction = instruction
  }
  async act(input: SensorPacket) {
    const packet = makePacket(input.instruction, input.step, input.max_steps, input, input, this.sensors)
    if (this.instruction !== undefined && packet.instruction !== this.instruction)
      throw Error("Instruction changed during episode.")
    const { instruction, ...readings } = packet
    const begin = performance.now()
    const response = await this.ask("act", this.instruction === undefined ? packet : readings)
    return { action: parseAction(response.action), ms: performance.now() - begin }
  }
  async close() {
    if (this.stopped) return this.closed
    this.stopped = true
    this.signal.removeEventListener("abort", this.abort)
    if (this.child.stdin.writable) this.child.stdin.end('{"op":"close"}\n')
    const timer = setTimeout(() => this.child.kill("SIGKILL"), 500)
    await this.closed
    clearTimeout(timer)
  }
}

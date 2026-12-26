import type { Scene } from "../visualization/scene"
import type { Action, Controller, Menu, Registered } from "../vln/protocol"
import type { CustomMetricDef } from "../vln/evaluators"
import type { Request } from "../workers/frames"
import type { GoalChoice, LiveEvent } from "./live"

const api = () => import("../vln/view")
function bytes(a: Uint8Array) {
  let text = ""
  for (let i = 0; i < a.length; i += 8192) text += String.fromCharCode(...a.subarray(i, i + 8192))
  return btoa(text)
}
export type LiveState = {
  zh: boolean
  menu?: Menu | null
  // "" selects the built-in explorer. Otherwise the id of a registered VLN policy.
  controllerId: string
  controller?: Controller
  instruction: string
  resetOnPrompt: boolean
  goalChoice: GoalChoice
  busy: "" | "starting" | "prompting"
  lastMs: number | null
  error: string
  uploadOpen: boolean
  evalOpen: boolean
}
const builtin = (id: string) => id === "" || id === "D* Lite" || id === "A*"
// Lets any registered Python or JavaScript policy drive the ordinary, never-ending exploration world.
export class LiveVlnClient {
  private listeners = new Set<() => void>()
  private key = ""
  private epoch = 0
  private state: LiveState = {
    zh: typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("zh"),
    controllerId: "",
    instruction: "",
    resetOnPrompt: false,
    goalChoice: "none",
    busy: "",
    lastMs: null,
    error: "",
    uploadOpen: false,
    evalOpen: false,
  }
  constructor(
    private send: (req: Request) => void,
    private scene: () => Scene | null,
    private warn: (text: string) => void,
  ) {
    this.state.instruction = this.defaultPrompt()
    void this.refresh()
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  snapshot = () => this.state
  update = (part: Partial<LiveState>) => {
    this.state = { ...this.state, ...part }
    this.listeners.forEach((fn) => fn())
  }
  get running() {
    return !!this.key
  }
  private defaultPrompt() {
    return this.state.zh ? "向前探索，避开障碍物。" : "Explore ahead and avoid obstacles."
  }
  private text(en: string, cn: string) {
    return this.state.zh ? cn : en
  }
  private enabledEvaluators(): CustomMetricDef[] {
    return (this.state.menu?.evaluators ?? []).filter((e) => e.enabled)
  }
  private async post<T>(op: string, body: unknown = {}) {
    const token = this.state.menu?.token
    if (!token)
      throw Error(this.text("Start the local runner with npm run dev.", "请从本地启动器或 npm run dev 打开。"))
    return (await api()).request<T>("live/" + op, { token, body })
  }
  async refresh() {
    try {
      const menu = await (await api()).session()
      this.update({ menu })
    } catch {
      this.update({ menu: null })
    }
  }
  private async halt() {
    const key = this.key
    this.key = ""
    if (!key) return
    this.send({ type: "live-vln-stop" })
    await this.post("stop", { key }).catch(() => {})
  }
  async selectController(id: string) {
    const epoch = ++this.epoch
    await this.halt()
    if (builtin(id)) {
      this.update({ controllerId: id, controller: undefined, error: "", busy: "", lastMs: null })
      if (id) this.send({ type: "planner", planner: id as "A*" | "D* Lite" })
      return
    }
    const agent = this.state.menu?.agents.find((a) => a.id === id)
    if (!agent) {
      this.update({ error: this.text("Choose an installed policy.", "请选择已登记的算法。") })
      return
    }
    const key = crypto.randomUUID()
    this.update({ controllerId: id, controller: undefined, error: "", busy: "starting", lastMs: null })
    try {
      const res = await this.post<{ key: string; controller: Controller }>("start", {
        key,
        candidate: agent.id,
        candidateHash: agent.hash,
        instruction: this.state.instruction.trim() || this.defaultPrompt(),
        timeoutMs: 30000,
      })
      if (this.epoch !== epoch) {
        void this.post("stop", { key }).catch(() => {})
        return
      }
      this.key = key
      this.update({ controller: res.controller, busy: "" })
      this.send({
        type: "live-vln-start",
        key,
        name: res.controller.name,
        instruction: this.state.instruction.trim() || this.defaultPrompt(),
        sensors: res.controller.sensors ?? [],
        goal: this.state.goalChoice,
        evaluators: this.enabledEvaluators(),
      })
    } catch (e) {
      if (this.epoch === epoch) this.update({ busy: "", controllerId: "", error: e instanceof Error ? e.message : String(e) })
    }
  }
  async sendPrompt(text = this.state.instruction) {
    const instruction = text.trim()
    if (!instruction) return
    this.update({ instruction })
    if (!this.key) {
      if (!builtin(this.state.controllerId)) await this.selectController(this.state.controllerId)
      return
    }
    const key = this.key
    this.update({ busy: "prompting", error: "" })
    try {
      // A model call can be in flight. The service accepts one request at a time.
      for (let attempt = 0; ; attempt++) {
        try {
          await this.post("prompt", { key, instruction, resetMemory: this.state.resetOnPrompt })
          break
        } catch (e) {
          if (attempt > 40 || !String(e).includes("pending")) throw e
          await new Promise((r) => setTimeout(r, 150))
        }
      }
      if (this.key === key) this.send({ type: "live-vln-prompt", key, instruction })
      this.update({ busy: "" })
    } catch (e) {
      this.fail(e)
    }
  }
  setGoal(goal: GoalChoice) {
    this.update({ goalChoice: goal })
    if (this.key) this.send({ type: "live-vln-goal", goal })
  }
  applyUploaded(uploaded: Registered, agents: Registered[]) {
    const menu = this.state.menu
    if (!menu) return
    this.update({ menu: { ...menu, agents }, error: "" })
    void this.selectController(uploaded.id)
  }
  applyRemoved(agents: Registered[]) {
    const menu = this.state.menu
    if (!menu) return
    const gone = !agents.some((a) => a.id === this.state.controllerId)
    this.update({ menu: { ...menu, agents } })
    if (gone && !builtin(this.state.controllerId)) void this.selectController("")
  }
  applyEvaluators(evaluators: CustomMetricDef[]) {
    const menu = this.state.menu
    if (!menu) return
    this.update({ menu: { ...menu, evaluators } })
    if (this.key) this.send({ type: "live-vln-evaluators", specs: evaluators.filter((e) => e.enabled) })
  }
  receive = (ev: LiveEvent) => {
    if (ev.key !== this.key) return
    if (ev.type === "live-vln-stopped") {
      const key = this.key
      this.key = ""
      this.update({ controller: undefined, controllerId: "", busy: "" })
      void this.post("stop", { key }).catch(() => {})
      return
    }
    void this.act(ev)
  }
  private async act(ev: Extract<LiveEvent, { type: "live-vln-observe" }>) {
    const key = this.key,
      epoch = this.epoch
    try {
      const sensors = this.state.controller?.sensors ?? []
      const frame = this.scene()?.livePolicyFrame(ev.step, sensors)
      const res = await this.post<{ action: Action; ms: number }>("act", {
        key,
        step: ev.step,
        motion: ev.motion,
        laser: ev.laser,
        rgb: frame?.rgb.length ? bytes(frame.rgb) : undefined,
        depth_mm: frame?.depth.length ? bytes(new Uint8Array(frame.depth.buffer)) : undefined,
      })
      if (this.key !== key || this.epoch !== epoch) return
      this.update({ lastMs: res.ms })
      this.send({ type: "live-vln-command", key, step: ev.step, action: res.action })
    } catch (e) {
      if (this.key === key) this.fail(e)
    }
  }
  private fail(e: unknown) {
    const error = e instanceof Error ? e.message : String(e)
    this.update({ error, busy: "" })
    this.warn(error)
    void this.halt()
  }
  stop() {
    this.epoch++
    return this.halt().then(() => this.update({ controller: undefined, controllerId: "", busy: "" }))
  }
  abandon = () => {
    const key = this.key
    if (!key || !this.state.menu) return
    void fetch("./__vln/live/stop", {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        "x-evoterra-lab": "1",
        "x-evoterra-session": this.state.menu.token,
      },
      body: JSON.stringify({ key }),
    }).catch(() => {})
  }
}

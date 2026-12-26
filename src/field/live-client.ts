import type { Scene } from "../visualization/scene"
import type { Action, Controller, Menu, Registered } from "../vln/protocol"
import type { CustomMetricDef } from "../vln/evaluators"
import type { Request } from "../workers/frames"
import type { ExportFormat, LiveEvent, LiveRecord, LiveVlnStatus } from "./live"
import type { GoalChoice, LivePlan } from "./live-plan"
import type { Point } from "../core/math"

const api = () => import("../vln/view")
function bytes(a: Uint8Array) {
  let text = ""
  for (let i = 0; i < a.length; i += 8192) text += String.fromCharCode(...a.subarray(i, i + 8192))
  return btoa(text)
}
export const HISTORY_LIMIT = 200
export type LiveState = {
  zh: boolean
  menu?: Menu | null
  controllerId: string
  controller?: Controller
  instruction: string
  resetOnPrompt: boolean
  goalChoice: GoalChoice
  plan?: LivePlan
  picking: boolean
  planning: boolean
  panelOpen: boolean
  busy: "" | "starting" | "prompting" | "stopping"
  lastMs: number | null
  error: string
  uploadOpen: boolean
  evalOpen: boolean
  records: LiveRecord[]
  omitted: number
  format: ExportFormat
}
export class LiveVlnClient {
  private listeners = new Set<() => void>()
  private key = ""
  private starting = ""
  private epoch = 0
  private turn = 0
  private previewId = 0
  private pending?: Promise<void>
  private wasPaused = false
  private pausedBeforePick = false
  private userSelected = false
  private state: LiveState = {
    zh: typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("zh"),
    controllerId: "field",
    instruction: "",
    resetOnPrompt: false,
    goalChoice: "blue",
    panelOpen: false,
    planning: false,
    picking: false,
    busy: "",
    lastMs: null,
    error: "",
    uploadOpen: false,
    evalOpen: false,
    records: [],
    omitted: 0,
    format: "zip",
  }
  constructor(
    private send: (req: Request) => void,
    private scene: () => Scene | null,
    private warn: (text: string) => void,
  ) {
    const query = new URLSearchParams(location.search)
    if (query.has("lang")) this.state.zh = query.get("lang") === "zh"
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
  private text(en: string, cn: string) {
    return this.state.zh ? cn : en
  }
  private async post<T>(op: string, body: unknown = {}) {
    const token = this.state.menu?.token
    if (!token)
      throw Error(
        this.text("Start the local runner with npm run dev.", "请从本地启动器或 npm run dev 打开。"),
      )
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
  open(paused: boolean, upload = false, id?: string, next?: GoalChoice) {
    if (!this.state.panelOpen) this.wasPaused = paused
    if (id) this.userSelected = true
    this.update({
      panelOpen: true,
      uploadOpen: upload,
      error: "",
      controllerId: id || this.state.controllerId,
    })
    if (!this.key)
      this.setGoal(next ?? (id === "odometry" ? "ahead" : id === "field" ? "blue" : this.state.goalChoice))
  }
  setPolicy(id: string) {
    this.userSelected = true
    this.update({ controllerId: id, error: "" })
  }
  choose(id: string, paused: boolean) {
    if (id === "A*" || id === "D* Lite") this.send({ type: "planner", planner: id })
    else this.open(paused, false, id)
  }
  private clearPlan() {
    this.previewId++
    this.scene()?.previewPlan()
    this.update({ plan: undefined, picking: false, planning: false })
  }
  setGoal(goal: GoalChoice) {
    if (this.state.busy) return
    const current = this.state.controllerId
    let controllerId = current
    if (!this.key && !this.userSelected) {
      // Match the two bundled demos to their input language. A user's
      // installed policy is never replaced when they choose a goal.
      if (current === "field" && (typeof goal === "object" || goal === "ahead")) controllerId = "odometry"
      if (current === "odometry" && typeof goal === "string" && goal !== "ahead" && goal !== "none")
        controllerId = "field"
    }
    this.update({
      goalChoice: goal,
      planning: true,
      picking: false,
      error: "",
      controllerId,
      plan: undefined,
    })
    this.send({ type: "live-vln-plan", id: ++this.previewId, goal })
  }
  beginPick(paused: boolean) {
    if (this.state.busy) return
    this.pausedBeforePick = paused
    this.send({ type: "pause", paused: true })
    this.update({ picking: true, error: "" })
  }
  pick(point?: Point) {
    if (!this.state.picking) return
    if (!point) {
      this.update({
        error: this.text("Click visible ground or use the map.", "请点选可见地面或使用左下角地图。"),
      })
      return
    }
    this.setGoal(point)
  }
  cancelPick() {
    this.update({ picking: false, error: "" })
    if (this.key && !this.state.plan && !this.pausedBeforePick) this.send({ type: "pause", paused: false })
  }
  resume(active: LiveVlnStatus) {
    if (this.state.busy || active.key !== this.key || active.turn !== this.turn || active.phase === "idle")
      return
    this.clearPlan()
    this.update({ error: "", instruction: active.instruction, goalChoice: active.choice })
    this.send({ type: "pause", paused: false })
  }
  private async halt(failed = false, dismiss = false) {
    const key = this.key || this.starting
    this.epoch++
    this.key = ""
    this.starting = ""
    if (key || dismiss) this.send({ type: "live-vln-stop", failed, dismiss })
    if (!key) return
    await this.post("stop", { key }).catch(() => {})
  }
  async stop(close = true) {
    if (this.state.busy === "stopping") return
    const open = this.state.panelOpen
    this.update({ busy: "stopping" })
    this.clearPlan()
    if (!close) this.send({ type: "pause", paused: true })
    await this.halt(false, close && open)
    this.update({
      busy: "",
      controller: undefined,
      uploadOpen: false,
      panelOpen: !close,
      lastMs: null,
      error: "",
    })
    if (close && open) this.send({ type: "pause", paused: this.wasPaused })
    if (!close) this.setGoal(this.state.goalChoice)
  }
  private async start(instruction: string) {
    const agent = this.state.menu?.agents.find((a) => a.id === this.state.controllerId)
    if (!agent)
      return this.update({ error: this.text("Choose an installed policy.", "请选择已登记的算法。") })
    const epoch = ++this.epoch
    const key = (this.starting = crypto.randomUUID())
    this.send({ type: "pause", paused: true })
    this.update({ busy: "starting", controller: undefined, lastMs: null, error: "", uploadOpen: false })
    try {
      const res = await this.post<{ key: string; controller: Controller }>("start", {
        key,
        candidate: agent.id,
        candidateHash: agent.hash,
        instruction,
        timeoutMs: 180000,
      })
      if (this.epoch !== epoch) {
        void this.post("stop", { key }).catch(() => {})
        return
      }
      this.key = key
      this.starting = ""
      this.turn = 1
      this.clearPlan()
      this.update({ controller: res.controller, busy: "" })
      this.send({
        type: "live-vln-start",
        key,
        controller: res.controller,
        instruction,
        goal: this.state.goalChoice,
        evaluators: (this.state.menu?.evaluators ?? []).filter((e) => e.enabled),
      })
    } catch (e) {
      if (this.epoch === epoch) {
        this.starting = ""
        this.update({ busy: "", error: e instanceof Error ? e.message : String(e) })
      }
    }
  }
  async sendPrompt() {
    const instruction = this.state.instruction.trim()
    if (
      !instruction ||
      this.state.busy ||
      this.state.planning ||
      this.state.picking ||
      this.state.plan?.issue
    )
      return
    this.update({ instruction })
    if (!this.key) return this.start(instruction)
    const key = this.key,
      reset = this.state.resetOnPrompt
    this.send({ type: "pause", paused: true })
    this.update({ busy: "prompting", error: "" })
    try {
      // Freeze the world first. Drain the single in-flight call and discard
      // its old command, then start a new turn with an independent step zero.
      this.turn++
      await this.pending
      if (this.key !== key) return
      await this.post("prompt", { key, instruction, resetMemory: reset })
      if (this.key !== key) return
      this.clearPlan()
      this.send({ type: "live-vln-prompt", key, instruction, goal: this.state.goalChoice, reset })
      this.update({ busy: "", lastMs: null })
    } catch (e) {
      if (this.key === key) this.fail(e)
    }
  }
  applyUploaded(uploaded: Registered, agents: Registered[]) {
    const menu = this.state.menu
    this.userSelected = true
    if (menu)
      this.update({ menu: { ...menu, agents }, controllerId: uploaded.id, error: "", uploadOpen: false })
  }
  applyRemoved(agents: Registered[]) {
    const menu = this.state.menu
    if (!menu) return
    const id = this.state.controllerId
    if (!agents.some((a) => a.id === id)) this.userSelected = false
    this.update({ menu: { ...menu, agents }, controllerId: agents.some((a) => a.id === id) ? id : "field" })
  }
  applyEvaluators(evaluators: CustomMetricDef[]) {
    const menu = this.state.menu
    if (!menu) return
    this.update({ menu: { ...menu, evaluators } })
    if (this.key) this.send({ type: "live-vln-evaluators", specs: evaluators.filter((e) => e.enabled) })
  }
  exportReport() {
    this.send({ type: "live-vln-export", format: this.state.format })
  }
  receive = (ev: LiveEvent) => {
    if (ev.type === "live-vln-preview") {
      if (ev.id !== this.previewId) return
      const plan = ev.plan
      this.scene()?.previewPlan(plan)
      const instruction = this.state.zh ? plan.zh : plan.en
      this.update({
        plan,
        planning: false,
        instruction:
          instruction ||
          (plan.choice === "none"
            ? this.text("Explore ahead and avoid obstacles.", "向前探索，避开障碍物。")
            : this.state.instruction),
      })
      return
    }
    if (ev.type === "live-vln-record") {
      const rows = [...this.state.records, ev.row]
      this.update({
        records: rows.slice(-HISTORY_LIMIT),
        omitted: this.state.omitted + Number(rows.length > HISTORY_LIMIT),
      })
      return
    }
    if (ev.type === "live-vln-exported") {
      const { records, omitted, zh } = this.state
      const rows = ev.active ? [...records, ev.active] : records
      if (rows.length)
        void import("./live-report")
          .then((m) => m.saveLiveReport(rows, omitted, zh, ev.format))
          .catch((e) => this.update({ error: String(e) }))
      return
    }
    if (ev.key !== this.key) return
    if (ev.type === "live-vln-stopped") {
      const key = this.key
      this.key = ""
      this.update({ controller: undefined, busy: "" })
      void this.post("stop", { key }).catch(() => {})
      return
    }
    if (ev.turn === this.turn && !this.state.busy) this.pending = this.act(ev)
  }
  private async act(ev: Extract<LiveEvent, { type: "live-vln-observe" }>) {
    const { key, turn, step } = ev
    try {
      const sensors = this.state.controller?.sensors ?? []
      const frame = this.scene()?.livePolicyFrame(step, sensors)
      const res = await this.post<{ action: Action; ms: number }>("act", {
        key,
        step,
        motion: ev.motion,
        laser: ev.laser,
        rgb: frame?.rgb.length ? bytes(frame.rgb) : undefined,
        depth_mm: frame?.depth.length ? bytes(new Uint8Array(frame.depth.buffer)) : undefined,
      })
      if (this.key !== key || this.turn !== turn) return
      this.update({ lastMs: res.ms })
      this.send({ type: "live-vln-command", key, turn, step, action: res.action, ms: res.ms })
    } catch (e) {
      if (this.key === key) this.fail(e)
    }
  }
  private fail(e: unknown) {
    const error = e instanceof Error ? e.message : String(e)
    this.send({ type: "pause", paused: true })
    this.update({ error, busy: "", controller: undefined })
    this.warn(error)
    void this.halt(true)
  }
  abandon = () => {
    const key = this.key || this.starting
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

import { BIOMES, type Biome } from "../core/config"
import type { Scene } from "../visualization/scene"
import type { Controller, Laser, Menu, Registered } from "../vln/protocol"
import type { CustomMetricDef } from "../vln/evaluators"
import type {
  ActWorld,
  Ended,
  FieldEvent,
  FieldRequest,
  LiveSide,
  Mission,
  OpenWorld,
  Plan,
  Prediction,
  Round,
  Sequence,
  Start,
  Station,
  WorldResult,
  WorldSetup,
} from "./types"
import { roundOf } from "./summary"
import { validateMission } from "./contract"
import { goalInstruction } from "./targets"
import { MAX_FIELD_STEPS, sceneAt, sceneIndex } from "./types"

export type Sample = { step: number; rgb?: Uint8Array; depth?: Uint16Array; laser?: Laser }
type State = {
  zh: boolean
  prompt: "goal" | "route"
  includeParking: boolean
  menu?: Menu | null
  history: Round[]
  rows: Round[]
  result?: WorldResult
  historic: boolean
  imported?: boolean
  start?: Start
  plan?: Plan
  goal: string
  via: string
  instruction: string
  edited: boolean
  // The user's own prompt. With several tasks each line is one round and the lines repeat.
  custom: boolean
  steps: number
  timeoutMs: number
  candidate: string
  baseline: string
  inspect?: Controller
  busy: "" | "prepare" | "inspect" | "launch" | "drive" | "save" | "stop" | "history"
  error: string
  note: string
  packing?: boolean
  failedSequence?: string
  sample?: Sample
  decision?: Prediction
  live?: LiveSide
  sequence?: Sequence
  count: number
  continuous: boolean
  rotate: boolean
  cycleGoals: boolean
}
type Batch = {
  prompt: State["prompt"]
  includeParking: boolean
  selection: Pick<OpenWorld, "candidate" | "candidateHash" | "baseline" | "baselineHash" | "timeoutMs">
  setup: WorldSetup
  goal: string
  via: string
  sequence: Sequence
  steps: number
  rotate: boolean
  cycleGoals: boolean
  zh: boolean
  attempts: number
  customPrompts?: string[]
}
const url = new URLSearchParams(location.search)
const api = () => import("../vln/view")
function bytes(a: Uint8Array) {
  let text = ""
  for (let i = 0; i < a.length; i += 8192) text += String.fromCharCode(...a.subarray(i, i + 8192))
  return btoa(text)
}
const nextSeed = (seed: number, n: number) => (seed + n) % 2147483647
export class WorldClient {
  private listeners = new Set<() => void>()
  private key = ""
  private batch?: Batch
  private setup: WorldSetup = { source: "current" }
  private seq = 0
  private epoch = 0
  private release = false
  private recording?: { id: string; file: Blob; frames: Blob }
  private pending = url.has("drive") ? url.get("review") : null
  private preserve = false
  private mission?: Mission
  private state: State = {
    zh: url.get("lang") === "zh",
    prompt: url.get("prompt") === "route" ? "route" : "goal",
    includeParking: url.has("parking"),
    candidate: url.get("agent") ?? "field",
    baseline: url.get("base") ?? "",
    goal: "pad-blue",
    via: "",
    instruction: "",
    edited: false,
    custom: false,
    steps: url.has("far") || url.has("search") ? 160 : 72,
    timeoutMs: 30000,
    count: 1,
    continuous: false,
    rotate: false,
    cycleGoals: false,
    history: [],
    rows: [],
    historic: false,
    busy: "",
    error: "",
    note: "",
  }
  constructor(
    private send: (req: FieldRequest) => void,
    private scene: () => Scene | null,
    private warn: (text: string) => void,
  ) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  snapshot = () => this.state
  get signsOutOfView() {
    return !!this.setup.outOfView
  }
  reviewSnapshot = () => (this.state.historic ? this.state : undefined)
  update = (part: Partial<State>) => {
    this.state = { ...this.state, ...part }
    this.listeners.forEach((fn) => fn())
  }
  private text(en: string, cn: string) {
    return this.state.zh ? cn : en
  }
  private remember(row: Round) {
    return [row, ...this.state.history.filter((r) => r.sequence.id !== row.sequence.id)].slice(0, 80)
  }
  private async post<T>(op: string, body: unknown = {}) {
    const token = this.state.menu?.token
    if (!token)
      throw Error(
        this.text("Start the local runner with npm run dev.", "请从本地启动器或 npm run dev 打开。"),
      )
    const reply = await (await api()).request<T & { canceled?: boolean }>("world/" + op, { token, body })
    if (reply.canceled) throw Error(this.text("Run canceled.", "已停止。"))
    return reply
  }
  private auth() {
    const { menu, candidate, baseline, timeoutMs } = this.state
    const b = menu?.agents.find((row) => row.id === candidate),
      a = menu?.agents.find((row) => row.id === baseline)
    if (!b || (baseline && !a) || baseline === candidate)
      throw Error(this.text("Choose valid, distinct policies.", "请选择已登记且互不相同的算法。"))
    if (!menu?.python && (b.kind === "python" || a?.kind === "python"))
      throw Error(
        this.text(
          "Select a Python interpreter with EVOTERRA_PYTHON and restart the server.",
          "没有可用的 Python。请用 EVOTERRA_PYTHON 指定解释器并重启本地服务。",
        ),
      )
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 600000)
      throw Error(this.text("Use a timeout of 0.05–600 s.", "单步超时应在 0.05 至 600 秒内。"))
    return { candidate, candidateHash: b.hash, baseline: a?.id, baselineHash: a?.hash, timeoutMs }
  }
  async refresh(preferNew = false) {
    try {
      const old = this.state.menu,
        menu = await (await api()).session()
      if (!menu) {
        this.update({ menu: null })
        this.checkReview()
        return
      }
      const list = menu.agents
      const added = list.filter((x) => !x.example && !old?.agents.some((a) => a.id === x.id))
      // Never execute on discovery. Preselect a sole new controller only
      // when the operator has not requested a particular entry in a link.
      const pick = preferNew || (!old && !url.has("agent"))
      const candidate =
        pick && added.length === 1
          ? added[0].id
          : list.some((a) => a.id === this.state.candidate)
            ? this.state.candidate
            : ""
      const baseline = list.some((a) => a.id === this.state.baseline && a.id !== candidate)
        ? this.state.baseline
        : ""
      this.update({ menu, candidate, baseline, inspect: undefined })
      this.update({ history: await this.post<Round[]>("history") })
      this.checkReview()
    } catch (e) {
      this.update({ error: String(e), menu: null })
    }
  }
  async folder() {
    try {
      const menu = this.state.menu
      if (!menu) return
      await (await api()).request("folder", { token: menu.token, body: {} })
    } catch {
      this.update({ note: this.state.menu?.folder ?? "" })
    }
  }
  open(setup: WorldSetup = { source: "current" }) {
    this.release = false
    this.configure({ ...setup, far: url.has("far"), outOfView: url.has("search") })
    void this.refresh()
  }
  private checkReview() {
    if (!this.pending || this.state.busy || this.state.menu === undefined || this.release) return
    const id = this.pending
    this.pending = null
    if (id === "example" || id === "lidar") void this.importFile(undefined, id === "lidar")
    else if (/^world-[0-9]{8}T[0-9]{9}Z-[a-f0-9]{8}$/.test(id)) void this.history(id)
  }
  configure(setup: WorldSetup, keepTargets = false) {
    if (this.key) return
    this.epoch++
    this.batch = undefined
    this.recording = undefined
    this.setup = setup
    // Changing sign visibility or distance should not erase a hand-written
    // sentence. Recheck the destination after the new layout arrives.
    this.preserve = keepTargets && this.state.edited
    this.update({
      busy: "prepare",
      error: "",
      note: "",
      plan: undefined,
      edited: this.preserve,
      goal: keepTargets ? this.state.goal : "pad-blue",
      via: keepTargets ? this.state.via : "",
      result: undefined,
      sample: undefined,
      decision: undefined,
      live: undefined,
      historic: false,
      imported: false,
      sequence: undefined,
      rows: [],
    })
    this.send({ type: "world-config", setup })
  }
  switchScene(scene: "room" | "world" | "changing" | "current", biome?: Biome, seed?: number) {
    const s = this.state.start?.snapshot.config
    const changing = scene === "changing"
    this.update({ continuous: changing, count: changing ? 5 : 1, rotate: false, cycleGoals: false })
    this.configure(
      scene === "current"
        ? { source: "current", outOfView: this.signsOutOfView }
        : {
            source: "new",
            outOfView: this.signsOutOfView,
            room: scene === "room",
            volatile: changing,
            seed: seed ?? s?.seed ?? 42,
            biome: biome ?? (s?.room ? "Grassland" : s?.biome) ?? "Grassland",
            events: scene !== "room",
          },
    )
  }
  reconfigure(part: Partial<WorldSetup>) {
    this.configure({ ...this.setup, ...part }, true)
  }
  plan(goal = this.state.goal, via = this.state.via, keep = false) {
    const start = this.state.start
    if (!start) return
    const g = start.targets.find((t) => t.id === goal) ?? null
    const v =
      g?.kind === "pad"
        ? (start.targets.find((t): t is Station => t.kind === "pad" && t.id === via && t.id !== g.id) ?? null)
        : null
    this.update({
      plan: undefined,
      goal: g?.id ?? "",
      via: v?.id ?? "",
      edited:
        this.state.custom ||
        (keep && this.state.edited && this.state.goal === (g?.id ?? "") && this.state.via === (v?.id ?? "")),
      ...(!g ? { count: 1 } : {}),
      ...(keep || this.state.custom ? {} : { instruction: "" }),
    })
    this.send({ type: "world-plan", seq: ++this.seq, goal: g, via: v })
  }
  private generated(plan: Plan, zh: boolean, style = this.state.prompt, parking = this.state.includeParking) {
    if (style === "route") return zh ? plan.zh : plan.en
    const { start, goal, via } = this.state
    const g = start?.targets.find((v) => v.id === goal) ?? null
    const v = start?.targets.find((t): t is Station => t.kind === "pad" && t.id === via) ?? null
    return goalInstruction(g, v, zh, parking)
  }
  choosePrompt(prompt: State["prompt"], includeParking = this.state.includeParking) {
    const { plan, zh, goal } = this.state
    if (!plan || !goal || this.batch) return
    this.update({
      prompt,
      includeParking,
      instruction: this.generated(plan, zh, prompt, includeParking),
      edited: false,
      custom: false,
    })
  }
  // Write your own prompt. One line per round when you run several tasks.
  chooseCustom(text?: string) {
    if (this.batch) return
    const s = this.state
    this.update({ custom: true, edited: true, instruction: text ?? s.instruction })
  }
  applyUploaded(uploaded: Registered, agents: Registered[]) {
    const menu = this.state.menu
    if (!menu) return
    const candidate = uploaded.id
    this.update({
      menu: { ...menu, agents },
      candidate,
      baseline: this.state.baseline === candidate ? "" : this.state.baseline,
      inspect: undefined,
      error: "",
    })
  }
  applyRemoved(agents: Registered[]) {
    const menu = this.state.menu
    if (!menu) return
    const has = (id: string) => agents.some((a) => a.id === id)
    this.update({
      menu: { ...menu, agents },
      candidate: has(this.state.candidate) ? this.state.candidate : "",
      baseline: has(this.state.baseline) ? this.state.baseline : "",
      inspect: undefined,
    })
  }
  applyEvaluators(evaluators: CustomMetricDef[]) {
    const menu = this.state.menu
    if (menu) this.update({ menu: { ...menu, evaluators } })
  }
  toggleLanguage() {
    const { zh, plan, edited, instruction } = this.state
    this.update({
      zh: !zh,
      instruction: edited || !plan || this.batch ? instruction : this.generated(plan, !zh),
    })
  }
  async inspect() {
    if (this.key || this.state.busy) return
    const epoch = ++this.epoch
    try {
      const a = this.auth()
      const key = (this.key = crypto.randomUUID())
      this.update({ busy: "inspect", error: "", inspect: undefined })
      const inspect = await this.post<Controller>("inspect", {
        key,
        candidate: a.candidate,
        candidateHash: a.candidateHash,
        timeoutMs: a.timeoutMs,
      })
      if (this.epoch !== epoch) return
      this.key = ""
      this.update({ inspect, busy: "" })
    } catch (e) {
      if (this.epoch === epoch) this.fail(e)
    }
  }
  run(perScene?: number) {
    const { start, count, continuous, goal, via, steps, rotate, zh, edited, custom } = this.state
    if (!start || this.key || this.state.busy) return
    try {
      if (!Number.isInteger(count) || count < 0 || count > 10000)
        throw Error(this.text("Use a task count from 0 to 10000.", "任务数范围为 0 至 10000。"))
      if (!perScene && count !== 1 && (!goal || (edited && !custom)))
        throw Error(
          this.text(
            "Use an automatic goal and prompt for batches.",
            "多轮任务需要指定目标并使用自动生成的指令。",
          ),
        )
      const customPrompts =
        custom && !perScene && count !== 1
          ? this.state.instruction
              .split(/\r?\n/)
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined
      if (customPrompts && !customPrompts.length)
        throw Error(this.text("Write at least one prompt line.", "请至少写一行提示词。"))
      if (!Number.isInteger(steps) || steps < 1 || steps > MAX_FIELD_STEPS)
        throw Error(this.text("Use 1 to 180 steps.", "每轮步数须为 1 至 180。"))
      const sequence: Sequence = {
        id: crypto.randomUUID(),
        index: 1,
        total: count,
        mode: count === 1 ? "single" : continuous ? "continuous" : "independent",
      }
      const selection = this.auth()
      const config = start.snapshot.config
      this.epoch++
      this.batch = {
        prompt: this.state.prompt,
        includeParking: this.state.includeParking,
        selection,
        goal,
        via,
        sequence,
        steps,
        rotate,
        cycleGoals: this.state.cycleGoals && goal.startsWith("pad-"),
        zh,
        attempts: 0,
        ...(customPrompts ? { customPrompts } : {}),
        setup: {
          source: "new",
          far: start.far,
          outOfView: start.outOfView,
          seed: config.seed,
          room: config.room,
          biome: config.biome,
          volatile: config.volatile,
          weather: start.snapshot.events.weather,
          events: config.events,
        },
      }
      if (perScene) {
        Object.assign(sequence, { perScene, total: 3 * perScene, mode: "independent" })
        Object.assign(this.batch, { cycleGoals: true, goal: "pad-blue", via: "", rotate: false })
        this.update({
          sequence,
          rows: [],
          result: undefined,
          historic: false,
          error: "",
          note: "",
          count: 1,
          via: "",
          edited: false,
          goal: "pad-blue",
          rotate: false,
          cycleGoals: false,
        })
        this.newer()
        return
      }
      this.update({ sequence, rows: [], result: undefined, historic: false, error: "", note: "" })
      void this.launch(this.epoch)
    } catch (e) {
      this.fail(e)
    }
  }
  private async launch(epoch: number) {
    try {
      const { start, plan, instruction, goal, via } = this.state
      const batch = this.batch!
      if (!start || !plan || !batch) throw Error("Wait for a world preview.")
      const text = batch.customPrompts
        ? batch.customPrompts[(batch.sequence.index - 1) % batch.customPrompts.length]
        : instruction.trim()
      if (batch.customPrompts) this.update({ instruction: text })
      const mission: Mission = {
        instruction: text,
        prompt: batch.customPrompts || this.state.edited ? "custom" : batch.prompt,
        steps: batch.steps,
        goal: start.targets.find((v) => v.id === goal) ?? null,
        via: start.targets.find((t): t is Station => t.kind === "pad" && t.id === via) ?? null,
      }
      validateMission(start, mission)
      if (mission.goal && plan.reference?.distance == null)
        throw Error(
          this.text(
            "No safe reference. Choose another target or start.",
            "当前没有安全参考路线，请换个目标或起点。",
          ),
        )
      const key = (this.key = crypto.randomUUID())
      this.mission = mission
      this.update({ busy: "launch", sample: undefined, live: undefined, decision: undefined })
      const req: OpenWorld = {
        ...batch.selection,
        key,
        start,
        mission,
        sequence: batch.sequence,
        quality: this.scene()!.quality,
      }
      const live = await this.post<LiveSide>("open", req)
      if (epoch !== this.epoch) {
        void this.post("cancel", { key }).catch(() => {})
        return
      }
      this.begin(live)
    } catch (e) {
      if (epoch === this.epoch) this.fail(e)
    }
  }
  private begin(live: LiveSide) {
    this.update({ live, busy: "drive", sample: undefined, decision: undefined })
    this.send({
      type: "world-begin",
      trial: live.id + "-" + live.role,
      role: live.role,
      sensors: live.controller.sensors!,
      mission: this.mission!,
    })
  }
  private newer(reason?: "rollover" | "no route") {
    const b = this.batch!,
      { sequence } = b,
      n = sceneIndex(sequence) - 1
    const scene = sceneAt(sequence)
    if (scene && n === 0 && !reason) {
      b.setup = {
        source: "new",
        seed: b.setup.seed,
        far: false,
        outOfView: b.setup.outOfView,
        biome: "Grassland",
        room: scene === "room",
        volatile: scene === "changing",
        weather: "Clear",
        events: scene !== "room",
      }
      b.rotate = scene === "world"
      sequence.mode = scene === "changing" ? "continuous" : "independent"
    }
    const setup = b.setup
    const independent = sequence.mode === "independent"
    const biome = setup.biome ?? "Grassland"
    const next: WorldSetup =
      scene && n === 0 && !reason
        ? setup
        : independent || reason
          ? {
              ...setup,
              seed: nextSeed(setup.seed!, n + b.attempts),
              biome: b.rotate ? BIOMES[(BIOMES.indexOf(biome) + n) % BIOMES.length] : biome,
            }
          : { source: "endpoint", far: setup.far, outOfView: setup.outOfView }
    this.setup = next
    if (reason) sequence.restarted = reason
    this.update({
      busy: "prepare",
      sequence,
      plan: undefined,
      edited: false,
      note: reason
        ? this.text(
            "Restarted after " + reason + ".",
            reason === "rollover" ? "上一轮翻覆，已换起点。" : "上一轮终点不可通行，已换起点。",
          )
        : "",
    })
    this.send({ type: "world-config", setup: next })
  }
  private ready(start: Start) {
    const b = this.batch,
      keep = this.preserve
    this.preserve = false
    const via = b?.via ?? this.state.via
    let selection = b?.goal ?? this.state.goal
    if (b?.cycleGoals) {
      const order = ["pad-blue", "pad-orange", "pad-green"].filter((id) => id !== via)
      const index = (order.indexOf(b.goal) + sceneIndex(b.sequence) - 1) % order.length
      const available = order
        .slice(index)
        .concat(order.slice(0, index))
        .find((id) => start.targets.some((g) => g.id === id))
      if (available) selection = available
    }
    const goal =
      start.targets.find((t) => t.id === selection) ?? (selection && !b ? start.targets[0] : undefined)
    if (b && (!goal || (via && !start.targets.find((t) => t.id === via)))) {
      if (b.sequence.mode === "continuous" && b.attempts++ === 0) {
        this.newer("no route")
        return
      }
      this.batch = undefined
      this.update({
        error: this.text(
          "The chosen goal is absent. Series paused. Completed tasks are saved.",
          "本轮没有所选目标，已停止批次并保留完成记录。",
        ),
      })
    }
    this.update({ start, busy: "prepare", result: undefined, historic: false, live: undefined })
    this.plan(goal?.id ?? "", via, keep)
  }
  private planned(plan: Plan) {
    const s = this.state,
      b = this.batch
    const zh = b?.zh ?? s.zh
    this.update({
      plan,
      instruction: s.edited ? s.instruction : this.generated(plan, zh, b?.prompt, b?.includeParking),
      busy: "",
    })
    if (b) {
      if (plan.reference?.distance == null && b.sequence.mode === "continuous" && b.attempts++ === 0)
        this.newer("no route")
      else void this.launch(this.epoch)
    } else this.checkReview()
  }
  receive = (ev: FieldEvent) => {
    if (ev.type === "world-closed") {
      this.release = true
      return
    }
    if (this.release) return
    if (ev.type === "world-ready") {
      this.ready(ev.start)
      return
    }
    if (ev.type === "world-planned") {
      if (ev.seq === this.seq) this.planned(ev.plan)
      return
    }
    if (ev.type === "world-failed") {
      this.fail(ev.error)
      return
    }
    const { live } = this.state
    if (!live || ev.trial !== live.id + "-" + live.role || !this.key) return
    void this.advance(ev, live, this.epoch)
  }
  private async advance(
    ev: Extract<FieldEvent, { type: "world-observe" | "world-finished" }>,
    live: LiveSide,
    epoch: number,
  ) {
    try {
      const auth = { id: live.id, role: live.role, key: this.key }
      if (ev.type === "world-observe") {
        const step = ev.step
        const frame = this.scene()!.policyFrame(step, live.controller.sensors!)
        const sample: Sample = {
          step,
          laser: ev.laser,
          rgb: frame?.rgb.length ? frame.rgb : undefined,
          depth: frame?.depth.length ? frame.depth : undefined,
        }
        this.update({ sample })
        const req: ActWorld = {
          ...auth,
          step,
          motion: ev.motion,
          laser: ev.laser,
          rgb: sample.rgb ? bytes(sample.rgb) : undefined,
          depth_mm: sample.depth ? bytes(new Uint8Array(sample.depth.buffer)) : undefined,
        }
        const decision = await this.post<Prediction>("act", req)
        if (this.epoch !== epoch) return
        this.update({ decision })
        this.send({ type: "world-command", step, trial: ev.trial, action: decision.action })
      } else {
        this.update({ busy: "save" })
        const ended = await this.post<Ended>("end", { ...auth, trip: ev.trip })
        if (this.epoch !== epoch) return
        if ("next" in ended) {
          this.begin(ended.next)
          return
        }
        this.key = ""
        const { result } = ended,
          b = this.batch!,
          row = roundOf(result),
          rows = [...this.state.rows, row]
        this.update({ result, rows, history: this.remember(row) })
        if (!b.sequence.total || b.sequence.index < b.sequence.total) {
          b.sequence = { ...b.sequence, index: b.sequence.index + 1, restarted: undefined }
          b.attempts = 0
          this.newer(
            result.candidate.trip.reason === "rollover" && b.sequence.mode === "continuous"
              ? "rollover"
              : undefined,
          )
        } else {
          this.batch = undefined
          this.update({ busy: "", live: undefined })
        }
      }
    } catch (e) {
      if (epoch === this.epoch) this.fail(e)
    }
  }
  private fail(e: unknown) {
    const error = e instanceof Error ? e.message : String(e)
    const running = !!this.batch || !!this.state.live
    if (!this.state.start) this.warn(error)
    this.update({ error })
    if (running || this.key) void this.cancel(false)
    else this.update({ busy: "" })
  }
  async cancel(notify = true) {
    if (this.state.busy === "stop") return
    const epoch = ++this.epoch,
      key = this.key
    const needReset = !!this.batch || !!this.state.live
    this.key = ""
    this.batch = undefined
    this.seq++
    this.update({
      live: undefined,
      busy: "stop",
      note: notify ? this.text("Stopped. Only finished trials count.", "已停止。仅统计完整结束的任务。") : "",
    })
    if (key)
      try {
        const { completed } = await this.post<{ completed?: Round }>("cancel", { key })
        // A committed result can be in transit when Stop wins the browser race.
        if (epoch === this.epoch && completed && !this.state.rows.some((r) => r.id === completed.id))
          this.update({
            rows: [...this.state.rows, completed],
            history: this.remember(completed),
          })
      } catch (e) {
        this.update({ error: String(e) })
      }
    if (this.epoch !== epoch) return
    if (needReset) this.reset(true)
    else this.update({ busy: "" })
  }
  reset(keepCompleted = false) {
    this.preserve = true
    this.recording = undefined
    this.update({
      busy: "prepare",
      result: undefined,
      historic: false,
      imported: false,
      sample: undefined,
      live: undefined,
      decision: undefined,
      ...(keepCompleted ? {} : { rows: [], sequence: undefined, note: "", error: "" }),
    })
    this.send({ type: "world-reset" })
  }
  returnToWorld(here = false, continuous = false) {
    if (this.key || this.batch) return
    this.epoch++
    this.seq++
    this.send({ type: "world-return", here, continuous })
  }
  abandon = () => {
    if (!this.key || !this.state.menu) return
    void fetch("./__vln/world/cancel", {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        "x-evoterra-lab": "1",
        "x-evoterra-session": this.state.menu.token,
      },
      body: JSON.stringify({ key: this.key }),
    }).catch(() => {})
  }
  filterFailures(sequence?: string) {
    this.update({ failedSequence: sequence })
  }
  async history(id: string) {
    if (!id || this.state.busy) return
    this.update({ busy: "history", error: "" })
    try {
      const { result, rows } = await this.post<{ result: WorldResult; rows: Round[] }>("read", { id })
      this.recording = undefined
      this.update({
        result,
        rows,
        historic: true,
        imported: false,
        busy: "",
        sample: undefined,
        decision: undefined,
        note: "",
      })
    } catch (e) {
      this.fail(e)
    }
  }
  async importFile(file?: Blob, laser = false) {
    if (this.state.busy) return
    this.update({ busy: "history", error: "", note: "" })
    try {
      const { importRecording, exampleFile } = await import("./recording")
      const loaded = await importRecording(file ?? (await exampleFile(laser)))
      this.recording = { id: loaded.result.id, file: loaded.file, frames: loaded.frames }
      this.update({
        result: loaded.result,
        rows: [loaded.row],
        historic: true,
        imported: true,
        busy: "",
        sample: undefined,
        decision: undefined,
        note: this.text("Recorded trial • read-only playback", "正在查看已保存的单轮记录"),
      })
    } catch (e) {
      this.fail(e)
    }
  }
  async file(id: string, file: string) {
    if (this.recording?.id === id) {
      if (file === "frames.zip") return this.recording.frames
      if (file === "all.zip") return this.recording.file
      throw Error("Use the original archive for this export.")
    }
    const { menu } = this.state
    if (!menu) throw Error("Start the local runner to load this recording.")
    const r = await fetch("./__vln/world/download", {
      method: "POST",
      headers: {
        "x-evoterra-lab": "1",
        "x-evoterra-session": menu.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ id, file }),
    })
    if (!r.ok) throw Error((await r.json()).error)
    return r.blob()
  }
  async download(file: string) {
    const pack = file === "series.zip"
    if (pack && this.state.packing) return
    try {
      const { result, rows } = this.state
      const id = result?.id ?? rows.at(-1)?.id
      if (!id) return
      if (pack) this.update({ packing: true, error: "" })
      const blob = await this.file(id, file)
      ;(await api()).downloadBlob(blob, id + "-" + file)
    } catch (e) {
      this.update({ error: String(e) })
    } finally {
      if (pack) this.update({ packing: false })
    }
  }
}

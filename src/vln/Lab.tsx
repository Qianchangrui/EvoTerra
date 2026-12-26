import { useEffect, useRef, useState } from "react"
import {
  ArrowRight,
  Box,
  CheckCircle2,
  ChevronDown,
  Download,
  FolderOpen,
  Globe2,
  History,
  LoaderCircle,
  Play,
  RefreshCw,
  Square,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react"
import { Results } from "./Results"
import { ModeNav } from "../ui/ModeNav"
import type { Bundle, Job, Menu, Suite } from "./protocol"
import { suites } from "./protocol"
import { suiteSize } from "./depot"
import {
  actionText,
  demoBundle,
  loadFile,
  names,
  request,
  save,
  session,
  wording,
  type Example,
} from "./view"
import { validateBundle } from "./validate"
import { Gauge, Plus } from "lucide-react"
import type { CustomDepotSpec } from "./depot"
import type { Registered } from "./protocol"
import { UploadPolicy, post as postJson } from "./UploadPolicy"
import { EvaluatorModal } from "./EvaluatorModal"
import template from "../../examples/vln/template.py?raw"
import pilot from "../../examples/vln/agent.py?raw"
import "./lab.css"

type Source = "local" | "example" | "file"
const query = new URLSearchParams(location.search)
const exampleFrom = (id: string | null): Example => (id === "wording" || id === "evaluation" ? id : "quick")
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const newSpec = (n: number): CustomDepotSpec => ({
  seed: 41000 + n * 2,
  layout: "open",
  doorIndex: 1,
  gateIndex: null,
  instruction: "Go to the center door and stop in front of it.",
})
function CustomBuilder({
  specs,
  setSpecs,
  zh,
  disabled,
  onImport,
}: {
  specs: CustomDepotSpec[]
  setSpecs: (next: CustomDepotSpec[]) => void
  zh: boolean
  disabled: boolean
  onImport: () => void
}) {
  const t = wording(zh)
  const change = (i: number, part: Partial<CustomDepotSpec>) =>
    setSpecs(specs.map((s, k) => (k === i ? { ...s, ...part } : s)))
  return (
    <div className="v-custom" data-testid="custom-builder">
      {specs.map((s, i) => (
        <div className="v-custom-row" key={i}>
          <div className="v-row">
            <b>#{i + 1}</b>
            <button
              type="button"
              disabled={disabled || specs.length < 2}
              aria-label={"Remove command " + (i + 1)}
              onClick={() => setSpecs(specs.filter((_, k) => k !== i))}
            >
              {t("Remove", "删除")}
            </button>
          </div>
          <label>
            <span>{t("Layout", "布局")}</span>
            <select
              aria-label={"Layout " + (i + 1)}
              disabled={disabled}
              value={s.layout}
              onChange={(e) => {
                const layout = e.target.value as CustomDepotSpec["layout"]
                change(i, { layout, gateIndex: layout === "gates" ? 0 : null })
              }}
            >
              <option value="open">{t("Open floor", "开阔区")}</option>
              <option value="shelves">{t("Shelf aisle", "货架区")}</option>
              <option value="gates">{t("Gate sequence", "按序过门")}</option>
            </select>
          </label>
          <label>
            <span>{t("Scene seed", "场景种子")}</span>
            <input
              type="number"
              aria-label={"Seed " + (i + 1)}
              disabled={disabled}
              value={s.seed}
              onChange={(e) => change(i, { seed: e.target.valueAsNumber })}
            />
          </label>
          <label>
            <span>{t("Target door", "目标门")}</span>
            <select
              aria-label={"Door " + (i + 1)}
              disabled={disabled}
              value={s.doorIndex ?? 1}
              onChange={(e) => change(i, { doorIndex: Number(e.target.value) as 0 | 1 | 2 })}
            >
              <option value={0}>{t("Left", "左")}</option>
              <option value={1}>{t("Center", "中")}</option>
              <option value={2}>{t("Right", "右")}</option>
            </select>
          </label>
          {s.layout === "gates" && (
            <label>
              <span>{t("Required gate", "必须经过的门")}</span>
              <select
                aria-label={"Gate " + (i + 1)}
                disabled={disabled}
                value={s.gateIndex ?? 0}
                onChange={(e) => change(i, { gateIndex: Number(e.target.value) as 0 | 1 })}
              >
                <option value={0}>{t("Left", "左")}</option>
                <option value={1}>{t("Right", "右")}</option>
              </select>
            </label>
          )}
          <label>
            <span>{t("Your instruction", "你的指令")}</span>
            <textarea
              aria-label={"Instruction " + (i + 1)}
              rows={2}
              maxLength={400}
              disabled={disabled}
              value={s.instruction}
              onChange={(e) => change(i, { instruction: e.target.value })}
            />
          </label>
        </div>
      ))}
      <div className="v-install-buttons">
        <button
          type="button"
          disabled={disabled || specs.length >= 16}
          onClick={() => setSpecs([...specs, newSpec(specs.length)])}
        >
          <Plus />
          {t("Add command", "添加指令")}
        </button>
        <button type="button" disabled={disabled} onClick={onImport}>
          {t("Import JSON", "导入 JSON")}
        </button>
      </div>
    </div>
  )
}
export function Lab() {
  const [zh, setZh] = useState(query.get("lang") === "zh")
  const t = wording(zh)
  const [menu, setMenu] = useState<Menu | null>()
  const [job, setJob] = useState<Job>()
  const [busy, setBusy] = useState(false),
    [error, showError] = useState("")
  const [report, setReport] = useState<{ data: Bundle; source: Source }>()
  const [candidate, pick] = useState("guided"),
    [baseline, choose] = useState("direct")
  const [suite, split] = useState<Suite>(exampleFrom(query.get("example"))),
    [reuse, share] = useState(false),
    [timeout, limit] = useState("30")
  const [working, importing] = useState(false)
  const [evalOpen, setEvalOpen] = useState(false)
  const [specs, setSpecs] = useState<CustomDepotSpec[]>(() => [newSpec(0)])
  const importer = useRef<HTMLInputElement>(null)
  const uploader = useRef<HTMLInputElement>(null)
  const ticket = useRef(0)
  const loading = job?.state === "running" || busy
  const available = menu?.agents ?? []
  const a = available.find((x) => x.id === baseline),
    b = available.find((x) => x.id === candidate)
  const needsPython = !!menu && (a?.kind === "python" || b?.kind === "python") && !menu.python
  const timeoutMs = Math.round(Number(timeout) * 1000)
  const valid =
    a &&
    b &&
    a.id !== b.id &&
    !needsPython &&
    timeoutMs >= 50 &&
    timeoutMs <= 600000 &&
    (suite !== "custom" || specs.every((s) => s.instruction.trim()))
  const local = available.filter((x) => !x.example)
  const complete = job?.state === "done" && job.id === report?.data.run
  function updateURL(id: string | undefined, chinese: boolean, example: Example = "quick") {
    const url = new URL(location.href)
    if (id) url.searchParams.set("run", id)
    else url.searchParams.delete("run")
    if (example !== "quick") url.searchParams.set("example", example)
    else url.searchParams.delete("example")
    if (chinese) url.searchParams.set("lang", "zh")
    else url.searchParams.delete("lang")
    history.replaceState(null, "", url.href)
  }
  async function load(id?: string, file?: File, example: Example = "quick") {
    const latest = ++ticket.current
    importing(true)
    try {
      if (id && !/^vln-\d{8}T\d{9}Z-[a-f0-9]{8}$/.test(id)) throw Error("Invalid run identifier.")
      const data = file
        ? await loadFile(file)
        : id
          ? validateBundle(await request("reports/" + id))
          : await demoBundle(example)
      if (ticket.current !== latest) return
      setReport({ data, source: file ? "file" : id ? "local" : "example" })
      updateURL(id, new URL(location.href).searchParams.get("lang") === "zh", example)
    } catch (e) {
      showError(message(e))
    } finally {
      if (latest === ticket.current) importing(false)
    }
  }
  async function refresh(initial = false) {
    try {
      const state = await session()
      setMenu(state)
      if (!state) return
      const entries = state.agents
      const first = entries.find((x) => !x.example)
      const next =
        initial || !entries.some((x) => x.id === candidate) || (!local.length && first)
          ? initial && entries.some((x) => x.id === query.get("agent"))
            ? query.get("agent")!
            : (first?.id ?? "guided")
          : candidate
      pick(next)
      const other = initial && entries.find((a) => a.id === query.get("base") && a.id !== next)
      if (other) choose(other.id)
      else if (!entries.some((x) => x.id === baseline) || baseline === next)
        choose(next === "direct" ? "depth" : "direct")
      if (state.job?.state === "running") {
        setJob(state.job)
        pick(state.job.candidate)
        choose(state.job.baseline)
        split(state.job.suite)
      }
    } catch (e) {
      showError(message(e))
      setMenu(null)
    }
  }
  useEffect(() => {
    document.title = "EvoTerra · VLN Lab"
    void refresh(true)
    void load(
      query.get("run") ?? undefined,
      undefined,
      query.get("run") ? "quick" : exampleFrom(query.get("example")),
    )
    return () => {
      ticket.current++
    }
  }, [])
  useEffect(() => {
    if (!menu || loading) return
    function focus() {
      void refresh()
    }
    window.addEventListener("focus", focus)
    return () => window.removeEventListener("focus", focus)
  }, [menu, loading, baseline, candidate])
  useEffect(() => {
    if (job?.state !== "running") return
    let stopped = false,
      id: number
    async function poll() {
      try {
        const status = await request<{ job?: Job }>("status")
        if (stopped) return
        if (!status.job || status.job.id !== job?.id)
          throw Error(
            t("Runner changed. Refresh to view completed runs.", "本地服务已变化，请刷新运行记录。"),
          )
        const next = status.job
        setJob(next)
        if (next.state === "done") {
          if (!next.checking) await load(next.id)
          void refresh()
          return
        }
        if (next.state !== "running") return
        id = window.setTimeout(poll, 420)
      } catch (e) {
        if (!stopped) {
          setJob(undefined)
          showError(message(e))
        }
      }
    }
    id = window.setTimeout(poll, 200)
    return () => {
      stopped = true
      clearTimeout(id)
    }
  }, [job?.id, job?.state])
  async function post<T>(path: string, body: object) {
    if (!menu) throw Error("Local runner unavailable")
    return await request<T>(path, { token: menu.token, body })
  }
  async function run(checking = false) {
    if (!a || !b || (!valid && !checking) || loading) return
    setBusy(true)
    showError("")
    setJob(undefined)
    try {
      const j = await post<Job>(checking ? "probe" : "run", {
        candidate,
        baseline,
        candidateHash: b.hash,
        baselineHash: a.hash,
        suite,
        timeoutMs,
        reuse,
        ...(suite === "custom" && !checking ? { customTasks: specs } : {}),
      })
      setJob(j)
    } catch (e) {
      showError(message(e))
    } finally {
      setBusy(false)
    }
  }
  // A new upload is selected as B and checked once with a single development frame.
  async function uploaded(u: Registered, agents: Registered[]) {
    setMenu((m) => (m ? { ...m, agents } : m))
    pick(u.id)
    if (baseline === u.id) choose("direct")
    if (!menu || (u.kind === "python" && !menu.python) || loading) return
    setBusy(true)
    showError("")
    setJob(undefined)
    try {
      setJob(
        await postJson<Job>("probe", menu.token, {
          candidate: u.id,
          baseline: u.id,
          candidateHash: u.hash,
          baselineHash: u.hash,
          suite: "quick",
          timeoutMs,
          reuse: false,
        }),
      )
    } catch (e) {
      showError(message(e))
    } finally {
      setBusy(false)
    }
  }
  async function importSpecs(file: File) {
    try {
      const list = JSON.parse((await file.text()).replace(/^\uFEFF/, ""))
      if (!Array.isArray(list) || !list.length || list.length > 64) throw Error("Use a JSON list of 1 to 64 commands.")
      setSpecs(list)
    } catch (e) {
      showError(message(e))
    }
  }
  const select = (role: "candidate" | "baseline") => (
    <select
      aria-label={role === "baseline" ? "Baseline algorithm" : "Candidate algorithm"}
      disabled={!menu || loading}
      value={role === "baseline" ? baseline : candidate}
      onChange={(e) => (role === "baseline" ? choose : pick)(e.target.value)}
    >
      {!menu && <option>{t("Viewer only", "仅查看报告")}</option>}
      {local.length > 0 && (
        <optgroup label={t("My algorithms", "我的算法")}>
          {local.map((s) => (
            <option value={s.id} key={s.id}>
              {s.name}
            </option>
          ))}
        </optgroup>
      )}
      {!!menu && (
        <optgroup label={t("Built-in examples", "内置示例")}>
          {available
            .filter((s) => s.example)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </optgroup>
      )}
    </select>
  )
  const changeRun = (id: string) => {
    if (id === "imported") return
    const example = exampleFrom(id)
    if (!id || example !== "quick") split(example)
    showError("")
    setJob(undefined)
    void load(example !== "quick" ? undefined : id || undefined, undefined, example)
  }
  const example = report?.source === "example" ? exampleFrom(report.data.suite) : "quick"
  return (
    <div className="vlab" lang={zh ? "zh-CN" : "en"}>
      <header className="sim-header">
        <a className="brand" href={zh ? "./?lang=zh" : "./?lang=en"} title={t("Simulation home", "仿真主页")}>
          <img src="./mark.svg" alt="" />
          EvoTerra
        </a>
        <ModeNav active="lab" zh={zh} candidate={candidate} baseline={baseline} />
        <div className="v-grow" />
        <div className={"v-online" + (menu ? " yes" : "")}>
          <i />
          {menu === undefined
            ? t("Connecting", "连接中")
            : menu
              ? t("Local runner", "本地运行器")
              : t("Report viewer", "报告查看器")}
        </div>
        <button
          aria-label="Switch language"
          onClick={() => {
            updateURL(new URL(location.href).searchParams.get("run") ?? undefined, !zh, example)
            setZh(!zh)
          }}
        >
          <Globe2 />
          {zh ? "EN" : "中文"}
        </button>
      </header>
      {evalOpen && (
        <EvaluatorModal
          token={menu?.token}
          zh={zh}
          evaluators={menu?.evaluators ?? []}
          onChange={(next) => setMenu((m) => (m ? { ...m, evaluators: next } : m))}
          onClose={() => setEvalOpen(false)}
        />
      )}
      <div className="v-shell">
        <div className="v-banner">
          <div>
            <h1>{t("Instruction navigation", "视觉语言导航评测")}</h1>
            <p>
              {t(
                "Compare controllers with matched starts, camera settings and action limits.",
                "同场景、同起点、同一相机规格、同样的行动预算。",
              )}
            </p>
          </div>
          <div className="v-actions">
            <div className="v-control">
              <History />
              <select
                value={
                  report?.source === "file"
                    ? "imported"
                    : report?.source === "local"
                      ? report.data.run
                      : example === "quick"
                        ? ""
                        : example
                }
                disabled={working || loading}
                aria-label="Run history"
                onChange={(e) => changeRun(e.target.value)}
              >
                <option value="">{t("Recorded example", "示例记录")}</option>
                <option value="evaluation">{t("Evaluation · 24 commands", "评测示例 · 24 条")}</option>
                <option value="wording">{t("Wording example", "表达变化示例")}</option>
                {report?.source === "file" && (
                  <option value="imported">{t("Imported file", "导入文件")}</option>
                )}
                {menu?.runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id.slice(13, 15)}:{r.id.slice(15, 17)}:{r.id.slice(17, 19)} UTC · {r.title} ·{" "}
                    {r.id.slice(4, 12)}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </div>
            <button
              className="v-outline"
              disabled={working || loading}
              onClick={() => uploader.current?.click()}
            >
              <Upload />
              {t("Import report", "导入报告")}
            </button>
            <input
              hidden
              type="file"
              accept="application/json,.json,.gz,application/gzip"
              ref={uploader}
              aria-label="Import run.json"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (file) {
                  showError("")
                  setJob(undefined)
                  void load(undefined, file)
                }
              }}
            />
          </div>
        </div>
        {error && (
          <div role="alert" className="v-alert">
            <TriangleAlert />
            {error}
            <button aria-label="Dismiss error" onClick={() => showError("")}>
              <X />
            </button>
          </div>
        )}
        <div className="v-workspace">
          <aside className="v-setup v-panel">
            <div className="v-row">
              <strong>{t("New comparison", "新建对照")}</strong>
              <button
                className="v-refresh"
                aria-label="Refresh algorithms"
                disabled={loading}
                onClick={() => {
                  showError("")
                  void refresh()
                }}
              >
                <RefreshCw />
                {t("Refresh", "刷新")}
              </button>
            </div>
            {menu === null ? (
              <div className="v-guide">
                <Box />
                <p>
                  {t(
                    "This viewer can open run.json and replay examples. Start the source edition to run your own code.",
                    "这里可查看示例和导入 run.json。运行算法需要启动源码版。",
                  )}
                </p>
                <code>npm run vln:lab</code>
              </div>
            ) : (
              <>
                <div className="v-picker">
                  <div className="v-row">
                    <span>
                      <b className="v-b">B</b> {t("Your algorithm", "候选算法")}
                    </span>
                    <button
                      aria-label="Check one step"
                      disabled={
                        !b ||
                        loading ||
                        timeoutMs < 50 ||
                        timeoutMs > 600000 ||
                        (!menu?.python && b.kind === "python")
                      }
                      onClick={() => run(true)}
                    >
                      {t("Test one step", "试跑一步")}
                    </button>
                  </div>
                  {select("candidate")}
                  {job?.checking &&
                    job.candidate === candidate &&
                    job.probe &&
                    job.probe.agent.sha256 === b?.hash && (
                      <div className="v-checked" role="status">
                        <CheckCircle2 /> {t("Valid response", "动作有效")} ·{" "}
                        {actionText(job.probe.action, zh)}
                        <small>
                          {job.probe.ms.toFixed(1)} ms ·{" "}
                          {job.probe.agent.sensors
                            ?.map((v) => (v === "depth_mm" ? "Depth" : v === "lidar" ? "LiDAR" : "RGB"))
                            .join(" + ") || t("Motion only", "仅运动信息")}{" "}
                          · {t("One frame only. No score.", "仅测试一帧，不计成绩。")}
                        </small>
                      </div>
                    )}
                </div>
                <div className="v-install">
                  <div className="v-row">
                    <b>{t("Add a controller", "放入自己的算法")}</b>
                    <Box />
                  </div>
                  <p>
                    {t(
                      "Place a .py or .mjs file here, then refresh. For a model folder use agent.py or agent.mjs.",
                      "把 .py 或 .mjs 放入下方目录后点刷新。多文件模型用子文件夹，入口命名为 agent.py 或 agent.mjs。",
                    )}
                  </p>
                  <code title={menu?.folder}>algorithms/vln/</code>
                  <UploadPolicy
                    token={menu?.token}
                    selectedId={candidate}
                    zh={zh}
                    onUploaded={(u, agents) => void uploaded(u, agents)}
                    onRemoved={(agents) => {
                      setMenu((m) => (m ? { ...m, agents } : m))
                      if (!agents.some((x) => x.id === candidate)) pick("guided")
                    }}
                    onError={showError}
                  />
                  <div className="v-install-buttons">
                    <button
                      aria-label="Algorithms folder"
                      disabled={!menu}
                      onClick={async () => {
                        try {
                          if (!menu) return
                          if (/^[a-z]:/i.test(menu.folder)) await post("folder", {})
                          else await navigator.clipboard.writeText(menu.folder)
                        } catch (e) {
                          showError(message(e) + " · " + menu?.folder)
                        }
                      }}
                    >
                      <FolderOpen />
                      {menu && /^[a-z]:/i.test(menu.folder)
                        ? t("Open folder", "打开文件夹")
                        : t("Copy path", "复制路径")}
                    </button>
                    <button onClick={() => save(template, "my_agent.py")}>
                      <Download />
                      {t("Template", "下载模板")}
                    </button>
                  </div>
                  <details>
                    <summary>{t("What goes in the file?", "文件里写什么？")}</summary>
                    <p>
                      {t(
                        "Use act(obs) or Agent.act(self, obs). Read instruction, RGB bytes and depth_mm. Return STOP, MOVE_FORWARD, TURN_LEFT, TURN_RIGHT or speed and turn.",
                        "实现 act(obs) 或 Agent.act(self, obs)，读取 instruction、rgb 和 depth_mm，返回 STOP、MOVE_FORWARD、TURN_LEFT、TURN_RIGHT 或速度和转向。",
                      )}
                    </p>
                    <button onClick={() => save(pilot, "gate_aware.py")}>
                      <Download />
                      {t("Working RGB-D example", "下载完整示例")}
                    </button>
                  </details>
                </div>
                <label>
                  <span>
                    <b className="v-a">A</b> {t("Baseline", "对照基线")}
                  </span>
                  {select("baseline")}
                </label>
                <label>
                  <span>{t("Command set", "任务集")}</span>
                  <select
                    disabled={loading}
                    value={suite}
                    onChange={(e) => split(e.target.value as Suite)}
                    aria-label="Command set"
                  >
                    {suites.map((s) => (
                      <option key={s} value={s}>
                        {(zh ? names[s] : s.charAt(0).toUpperCase() + s.slice(1)) +
                          (s === "custom" ? "" : " · " + suiteSize(s) + " " + t("commands", "条指令"))}
                      </option>
                    ))}
                  </select>
                </label>
                <small>
                  {suite === "custom"
                    ? t(
                        "Your own commands in generated depots. Both policies get the same start image.",
                        "你自己写的指令，场景由种子生成。两个算法看到相同的起始画面。",
                      )
                    : suite === "evaluation"
                      ? t(
                          "Separate scenes. Freeze choices before evaluating.",
                          "独立场景。请在评测之前固定配置。",
                        )
                      : suite === "wording"
                        ? t(
                            "Same target, different wording. Test a named color against a spatial description.",
                            "同一目标两种说法，比较直接点名与空间描述。",
                          )
                        : t(
                            "Use for setup and tuning. Quick is a subset of Development.",
                            "用于联调和选参数。快速检查是开发集的子集。",
                          )}
                </small>
                {suite === "custom" && (
                  <CustomBuilder
                    specs={specs}
                    setSpecs={setSpecs}
                    zh={zh}
                    disabled={loading}
                    onImport={() => importer.current?.click()}
                  />
                )}
                <input
                  ref={importer}
                  hidden
                  type="file"
                  accept=".json,application/json"
                  aria-label="Import custom commands"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ""
                    if (f) void importSpecs(f)
                  }}
                />
                <details className="v-options">
                  <summary>{t("Runtime settings", "运行设置")}</summary>
                  <small>{menu?.python ?? t("Python unavailable", "未找到 Python")}</small>
                  <label>
                    <span>{t("Decision timeout · seconds", "单步超时 · 秒")}</span>
                    <input
                      aria-label="Decision timeout"
                      type="number"
                      min={0.05}
                      max={600}
                      step={0.05}
                      value={timeout}
                      disabled={loading}
                      onChange={(e) => limit(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>
                      <input
                        type="checkbox"
                        disabled={loading}
                        checked={reuse}
                        onChange={(e) => share(e.target.checked)}
                      />
                      {t("Keep models loaded", "复用模型进程")}
                    </span>
                  </label>
                  <small>
                    {reuse
                      ? t(
                          "Call reset() to clear memory between commands. Two models may occupy memory.",
                          "调用 reset() 清除每轮状态。两份模型可能同时占用内存。",
                        )
                      : t("Fresh process for each command.", "每条指令独立启动进程。")}
                  </small>
                </details>
                {needsPython && (
                  <div className="v-warn">
                    {t(
                      "Set EVOTERRA_PYTHON to your Python executable and restart.",
                      "请设置 EVOTERRA_PYTHON 指向解释器后重启。",
                    )}
                  </div>
                )}
                {a && b && a.id === b.id && (
                  <div className="v-warn">
                    {t("Select two distinct controllers.", "请选择两个不同的算法。")}
                  </div>
                )}
                {a && b && a.id !== b.id && a.hash === b.hash && (
                  <div className="v-warn">
                    {t(
                      "Identical entry code. List weights or settings in each folder’s vln.json to track versions.",
                      "入口代码相同。可在各自目录的 vln.json 中列出权重和配置，记录版本。",
                    )}
                  </div>
                )}
                <button className="v-outline" type="button" data-testid="lab-custom-eval" onClick={() => setEvalOpen(true)}>
                  <Gauge />
                  {t("Custom eval (OE…)", "自定义评测 (OE…)")}
                  {(menu?.evaluators ?? []).some((m) => m.enabled)
                    ? " · " + (menu?.evaluators ?? []).filter((m) => m.enabled).length
                    : ""}
                </button>
                <button className="v-run" disabled={!valid || loading || working} onClick={() => run()}>
                  {loading ? (
                    <>
                      <LoaderCircle className="v-spin" />
                      {t("Running", "运行中")}
                    </>
                  ) : (
                    <>
                      <Play fill="currentColor" />
                      {t("Run comparison", "开始对照")}
                      <ArrowRight />
                    </>
                  )}
                </button>
                <small>
                  {b?.example
                    ? t(
                        "B is a bundled example. No user model selected.",
                        "当前 B 为内置示例，未选择你的模型。",
                      )
                    : t(
                        "Only run trusted files. Local code uses your account permissions.",
                        "只运行可信代码。它将以你的本机权限执行。",
                      )}
                </small>
              </>
            )}
            {job && !(job.checking && job.state === "done") && (
              <div className={"v-progress " + job.state} role="status">
                {loading && (
                  <>
                    <div className="v-row">
                      <b>
                        {job.completed} / {job.total}
                      </b>
                      <button
                        onClick={() => post("cancel", { id: job.id }).catch((e) => showError(message(e)))}
                      >
                        <Square />
                        {t("Cancel", "取消")}
                      </button>
                    </div>
                    <progress value={job.completed} max={job.total} />
                  </>
                )}
                {complete && (
                  <span>
                    <CheckCircle2 /> {t("Report saved", "报告已保存")}
                  </span>
                )}
                {job.state === "failed" && (
                  <b>{t("Run failed. No new scores.", "评测失败，未生成新分数。")}</b>
                )}
                {job.state === "canceled" && <b>{t("Canceled. No new scores.", "已取消，未生成新分数。")}</b>}
                <small>{complete ? "experiments/runs/vln/" + job.id : job.message}</small>
                {report && !complete && (
                  <small>{t("The panel shows the previous report.", "面板保留的是之前的报告。")}</small>
                )}
              </div>
            )}
            <div className="v-spec">DEPOT 01 &nbsp;·&nbsp; RGB-D &nbsp;·&nbsp; 160 × 96</div>
          </aside>
          {report ? (
            <Results
              key={report.source + report.data.run}
              data={report.data}
              source={report.source}
              zh={zh}
            />
          ) : (
            <div className="v-blank">
              {working ? (
                <LoaderCircle className="v-spin" />
              ) : (
                <button onClick={() => changeRun("")}>{t("Load example", "加载示例")}</button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

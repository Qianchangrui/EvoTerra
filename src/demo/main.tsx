import { createRoot } from "react-dom/client"
import { useCallback, useEffect, useRef, useState } from "react"
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Code2,
  Crosshair,
  Download,
  Eye,
  Focus,
  Languages,
  Layers,
  MapPin,
  MessageSquarePlus,
  MountainSnow,
  MousePointer2,
  Pause,
  Play,
  RotateCcw,
  Route,
  Send,
  Signpost,
  Square,
  X,
} from "lucide-react"
import { saveLiveReport } from "../field/live-report"
import type { LiveRecord } from "../field/live"
import { PAD_RADIUS } from "../field/types"
import type { View } from "../visualization/camera"
import { colors, type Color, type Input, type Output } from "./messages"
import { openSession, type Session, type ViewState } from "./session"
import { Pad, useSteering } from "./controls"
import { Monitor, Telemetry } from "./Monitor"
import "./style.css"

const repo = "https://github.com/Qianchangrui/EvoTerra"
const names = { blue: "蓝色", orange: "橙色", green: "绿色" }
type Warning = Extract<Output, { type: "invalid" }>["issue"] | "color" | "sky"
const warnings: Record<Warning, [string, string]> = {
  color: [
    "Name one sign color in your instruction. Try blue, green or orange.",
    "请在一句指令中指定一种颜色，支持蓝色、绿色或橙色。",
  ],
  close: [
    "Already inside that circle. Pick another goal or reset the world.",
    "小车已经在这个圈里。请换一个目标或重置世界。",
  ],
  blocked: [
    "An obstacle blocks this point. Pick a clear patch of ground.",
    "该位置被障碍物挡住了，请换一片空地。",
  ],
  missing: ["This sign is missing. Reset the world to try again.", "当前没有这块板子，请重置世界。"],
  range: ["This point is too far. Pick a closer one.", "该位置太远了，请选择近一点的目标。"],
  start: ["Reverse away from the obstacle, then try again.", "请先倒车离开障碍物，再试一次。"],
  unreachable: ["No clear route. Pick a different point.", "找不到可行路线，请换一个位置。"],
  sky: ["Click the ground to set a destination.", "请点击地面选择目标。"],
}
const sentence = (c: Color, zh: boolean) =>
  zh
    ? "帮我找到" + names[c] + "板子，在它前面的圈里停下。"
    : "Find the " + c + " sign and stop in its circle."
function signColor(text: string) {
  const words = text
    .toLowerCase()
    .replaceAll("蓝色", "blue")
    .replaceAll("绿色", "green")
    .replaceAll("橙色", "orange")
  const targets = Array.from(words.matchAll(/\b(blue|green|orange)\b/g))
  return targets.length === 1 ? (targets[0][1] as Color) : null
}
const cameras = [
  ["Follow", Focus, "Follow", "跟随"],
  ["First person", Eye, "Rover", "第一视角"],
  ["Satellite", Layers, "Overhead", "俯视"],
] as const
const lang = new URLSearchParams(location.search).get("lang")
const chinese = lang ? lang === "zh" : navigator.language.startsWith("zh")
function App() {
  const [zh, setZh] = useState(chinese)
  const t = (en: string, cn: string) => (zh ? cn : en)
  const canvas = useRef<HTMLCanvasElement>(null)
  const session = useRef<Session | null>(null)
  const [view, setView] = useState<ViewState>()
  const [camera, setCamera] = useState<View>("Follow")
  const [text, setText] = useState(sentence("blue", chinese))
  const [picking, setPicking] = useState(false)
  const [folded, setFolded] = useState(false)
  const [warning, warn] = useState<Warning>()
  const [failure, fail] = useState(false)
  const [result, setResult] = useState<LiveRecord>()
  const [lines, setLines] = useState(false)
  const [editing, setEditing] = useState(true)
  const send = useCallback((input: Input) => session.current?.send(input), [])
  const driver = useSteering(send)
  const { mode, status: s } = view ?? {}
  const active = mode === "running" || mode === "paused"
  const showResult = !editing && (mode === "finished" || mode === "limit" || mode === "rollover")
  const panel = !active && !showResult
  const color = signColor(text)
  const manual = mode === "manual"
  const ready = !!view && !failure
  const point = typeof s?.choice === "object"
  const paused = mode === "paused"

  useEffect(() => {
    try {
      const runtime = openSession(canvas.current!, setView, (m) => {
        if (m.type === "error") fail(true)
        else if (m.type === "invalid") warn(m.issue)
        else {
          setEditing(false)
          setPicking(false)
          warn(undefined)
          setResult(m.result)
          if (m.observe) setLines(typeof m.data.liveVln?.choice === "object")
        }
      })
      session.current = runtime
      return () => {
        session.current = null
        runtime.dispose()
      }
    } catch {
      fail(true)
    }
  }, [])
  useEffect(() => {
    if (failure) session.current?.dispose()
  }, [failure])
  useEffect(() => {
    session.current?.look(camera, lines)
  }, [camera, lines])
  useEffect(() => {
    document.documentElement.lang = zh ? "zh-CN" : "en"
  }, [zh])
  useEffect(() => {
    if (mode === "rollover") setEditing(false)
    if (mode === "manual") {
      setEditing(true)
      setLines(false)
      setPicking(false)
      warn(undefined)
    }
  }, [mode])
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape") return
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      setPicking(false)
      setFolded(false)
      warn(undefined)
      if (active) send({ type: "pause" })
    }
    window.addEventListener("keydown", escape)
    return () => window.removeEventListener("keydown", escape)
  }, [send, active])
  function switchLanguage() {
    if (color && sentence(color, zh) === text) setText(sentence(color, !zh))
    setZh(!zh)
    const url = new URL(location.href)
    url.searchParams.set("lang", zh ? "en" : "zh")
    history.replaceState(null, "", url)
  }
  function reset() {
    driver.clear()
    send({ type: "reset" })
    warn(undefined)
    setPicking(false)
    setEditing(true)
    setFolded(false)
    setResult(undefined)
    setLines(false)
    setCamera("Follow")
  }
  function start() {
    if (!ready || active) return
    if (!color) return warn("color")
    driver.clear()
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    send({ type: "start", text: text.trim(), destination: color, zh })
    setLines(false)
  }
  function pick(x: number, y: number) {
    if (!picking || active || !ready) return
    const destination = session.current?.pick(x, y)
    setFolded(false)
    if (!destination) return warn("sky")
    driver.clear()
    send({ type: "start", text: "", destination, zh })
  }
  const newGoal = () => {
    setEditing(true)
    setFolded(false)
    setLines(false)
    if (point) {
      setPicking(true)
      setCamera("Satellite")
    } else if (color) {
      const next = colors[(colors.indexOf(color) + 1) % colors.length]
      setText(sentence(next, zh))
    }
  }
  const save = () => {
    if (result) saveLiveReport([result], 0, zh, "zip")
  }
  const outcome =
    mode === "limit"
      ? t("Search limit reached", "达到搜索上限")
      : mode === "rollover"
        ? t("Rover rolled over", "小车侧翻")
        : result?.success
          ? t("Target reached", "到达目标")
          : t("Stopped outside the circle", "停在目标圈外")
  return (
    <main data-mode={mode ?? "loading"} data-result={showResult ? String(result?.success) : undefined}>
      <header>
        <div className="brand">
          <img src="./mark.svg" alt="" width="35" height="34" />
          <strong>EvoTerra</strong>
          <span>VLN Drive</span>
        </div>
        {ready && (
          <nav className="cameras" aria-label={t("View", "视角")}>
            {cameras.map(([id, Icon, en, cn]) => (
              <button
                key={id}
                title={t(en, cn)}
                aria-label={t(en, cn)}
                aria-pressed={camera === id}
                onClick={() => setCamera(id)}
              >
                <Icon size={17} />
                <span>{t(en, cn)}</span>
              </button>
            ))}
          </nav>
        )}
        <div className="links">
          <button onClick={switchLanguage} aria-label={t("切换到中文", "Switch to English")}>
            <Languages size={17} />
            {t("中文", "EN")}
          </button>
          <a
            className="feedback"
            href={repo + "/issues/1"}
            target="_blank"
            rel="noreferrer"
            title={t("What should we add next?", "你希望下一版加什么？")}
          >
            <MessageSquarePlus size={17} />
            {t("Feedback", "提建议")}
          </a>
          <a className="repo" href={repo} target="_blank" rel="noreferrer" aria-label="GitHub">
            <Code2 size={18} />
            <span>GitHub</span>
            <ArrowUpRight size={14} />
          </a>
        </div>
      </header>
      <section className="playground">
        <div className="world">
          <canvas
            className="scene"
            ref={canvas}
            aria-label={t("Simulated six-wheel rover in grassland", "草原中的仿真六轮车")}
            data-picking={picking}
            onClick={(e) => pick(e.clientX, e.clientY)}
          />
          {ready && (
            <>
              <div className="world-tools">
                <div className="location glass">
                  <MountainSnow size={17} />
                  {t("Grassland", "草原")}
                  <i />
                  {t("Seed 42", "种子 42")}
                </div>
                {(active || showResult) && (
                  <button
                    className="glass path"
                    title={t("Show reference route", "显示参考路线")}
                    aria-pressed={lines}
                    aria-label={t("Show reference route", "显示参考路线")}
                    onClick={() => setLines(!lines)}
                  >
                    <Route size={17} />
                  </button>
                )}
                <button
                  className="glass reset"
                  onClick={reset}
                  aria-label={t("Reset world", "重置世界")}
                  title={t("Reset world", "重置世界")}
                >
                  <RotateCcw size={17} />
                  <span>{t("Reset", "重置")}</span>
                </button>
              </div>
              {panel && (
                <div className="joystick">
                  <Pad driver={driver} zh={zh} />
                  <span>
                    {manual
                      ? t("Manual drive", "手动驾驶")
                      : t("Hold arrows or use WASD", "按住方向键或使用 WASD")}
                  </span>
                </div>
              )}
              {!panel && s && (
                <div className="mission">
                  {s.instruction && (
                    <div className="instruction glass">
                      <Send size={18} />
                      <span>{s.instruction}</span>
                    </div>
                  )}
                  {showResult && (
                    <div role="status" className={"outcome glass " + (result?.success ? "success" : "miss")}>
                      {result?.success ? <CircleCheck size={19} /> : <CircleAlert size={19} />}
                      {outcome}
                      {result && result.error !== null && result.ended === "stop" && (
                        <small>
                          {result.error.toFixed(2)} m {result.success ? "≤" : ">"} {PAD_RADIUS} m
                        </small>
                      )}
                    </div>
                  )}
                </div>
              )}
              {active && view.image && <Monitor image={view.image} zh={zh} />}
              {picking && panel && (
                <div role="status" className="pick-hint glass">
                  <MousePointer2 size={16} />
                  {t("Click the ground to drive", "点击地面发车")}
                </div>
              )}
              <Telemetry view={view} zh={zh} spl={showResult ? result?.spl : undefined} />
            </>
          )}
        </div>
        {ready && panel && (
          <aside className={"console glass" + (folded ? " folded" : "")}>
            <button className="panel-title" onClick={() => setFolded(!folded)} aria-expanded={!folded}>
              <span>
                <Signpost size={21} />
                {t("Give an instruction", "给小车一句指令")}
              </span>
              <ChevronDown size={18} />
            </button>
            {!folded && (
              <>
                {!picking ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      start()
                    }}
                  >
                    <div className="swatches">
                      {colors.map((c) => (
                        <button
                          type="button"
                          key={c}
                          aria-pressed={color === c}
                          onClick={() => {
                            setText(sentence(c, zh))
                            warn(undefined)
                          }}
                        >
                          <i className={c}>{color === c && <Check size={11} strokeWidth={3} />}</i>
                          {zh ? names[c] : c[0].toUpperCase() + c.slice(1)}
                        </button>
                      ))}
                    </div>
                    <textarea
                      value={text}
                      spellCheck={false}
                      onChange={(e) => {
                        setText(e.target.value)
                        warn(undefined)
                      }}
                      maxLength={160}
                      aria-label={t("Instruction", "导航指令")}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault()
                          start()
                        }
                      }}
                    />
                    {warning && (
                      <p className="warning" role="alert">
                        {warnings[warning][zh ? 1 : 0]}
                      </p>
                    )}
                    <button type="submit" className="primary">
                      <Send size={17} />
                      {t("Send rover", "发送指令并出发")}
                    </button>
                  </form>
                ) : (
                  <div className="pick-help">
                    <h2>
                      <Crosshair size={17} />
                      {t("Pick a destination", "点选目的地")}
                    </h2>
                    <p>
                      {t(
                        "Click open ground. The map turns your point into a single instruction for the odometry controller.",
                        "点击空地，系统会把路线写成一句指令，交给里程计算法执行。",
                      )}
                    </p>
                    {warning && (
                      <p className="warning" role="alert">
                        {warnings[warning][zh ? 1 : 0]}
                      </p>
                    )}
                  </div>
                )}
                <div className="alternatives">
                  <button
                    onClick={() => {
                      setPicking(!picking)
                      warn(undefined)
                      setCamera(picking ? "Follow" : "Satellite")
                    }}
                  >
                    {picking ? <X size={16} /> : <MapPin size={16} />}
                    {picking ? t("Back to signs", "返回找板子") : t("Pick a point", "地图选点")}
                  </button>
                  {result ? (
                    <button onClick={save}>
                      <Download size={15} />
                      {t("Last report", "上次报告")}
                    </button>
                  ) : (
                    <span>{picking ? t("Odometry", "里程计") : "Station RGB-D"}</span>
                  )}
                </div>
              </>
            )}
          </aside>
        )}
        {ready && active && (
          <div className="action-bar glass">
            <div className="run-state" role="status">
              <i />
              {paused
                ? t("Paused", "已暂停")
                : s?.action?.stop
                  ? t("Braking", "正在刹车")
                  : point
                    ? t("Following route", "执行路线")
                    : t("Navigating", "自主导航")}
            </div>
            <button className="primary" onClick={() => send({ type: paused ? "resume" : "pause" })}>
              {paused ? <Play size={16} /> : <Pause size={16} />}
              {paused ? t("Resume", "继续") : t("Pause", "暂停")}
            </button>
            <button onClick={driver.brake} title={t("Stop and take over", "停止并接管")}>
              <Square size={14} fill="currentColor" />
              {t("Stop", "停止")}
            </button>
          </div>
        )}
        {ready && showResult && (
          <div className="action-bar end glass">
            {mode !== "rollover" && (
              <button className="primary" onClick={newGoal}>
                <Signpost size={18} />
                {t("Next goal", "下个目标")}
              </button>
            )}
            <button onClick={reset}>
              <RotateCcw size={16} />
              {t("Start over", "回到起点")}
            </button>
            {result && (
              <button
                onClick={save}
                title={t("Download offline HTML, CSV and JSON", "下载离线 HTML、CSV 和 JSON")}
              >
                <Download size={16} />
                {t("Report", "导出报告")}
              </button>
            )}
          </div>
        )}
        {!ready && (
          <div className="splash" role="status">
            <img src="./mark.svg" width="56" height="54" alt="" />
            {failure ? (
              <>
                <strong>{t("The 3D world could not start.", "无法启动三维场景")}</strong>
                <span>
                  {t(
                    "Check that WebGL 2 and hardware acceleration are available, then reload.",
                    "请检查 WebGL 2 和硬件加速是否可用，然后刷新页面。",
                  )}
                </span>
                <a href={repo + "#readme"}>
                  {t("See the recorded drive", "观看行驶动图")} <ArrowUpRight size={16} />
                </a>
              </>
            ) : (
              <>
                <strong>{t("Preparing the rover…", "正在准备六轮车…")}</strong>
                <div className="loader" />
              </>
            )}
          </div>
        )}
      </section>
    </main>
  )
}
createRoot(document.getElementById("root")!).render(<App />)

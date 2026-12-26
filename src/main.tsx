import { createRoot } from "react-dom/client"
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import {
  Activity,
  ChartNoAxesCombined,
  ChevronDown,
  Clock3,
  Eye,
  Focus,
  Hash,
  Infinity as Infinite,
  Layers3,
  Maximize,
  Minimize,
  Orbit,
  Pause,
  Play,
  Route,
  ScanLine,
  Settings2,
  SkipForward,
  TriangleAlert,
  Video,
  Waypoints,
  X,
} from "lucide-react"
import { Scene } from "./visualization/scene"
import { WorldClient } from "./field/client"
import { LiveVlnClient } from "./field/live-client"
import type { LiveEvent } from "./field/live"
import { LiveVlnPanel } from "./ui/LiveVlnPanel"
import { EvaluatorModal } from "./vln/EvaluatorModal"
import { Gauge, Upload } from "lucide-react"
import type { FieldEvent } from "./field/types"
import { views, type View as CameraView } from "./visualization/camera"
import type { Quality } from "./visualization/batches"
import type { Analysis, Frame, MapFrame, Request, Response } from "./workers/frames"
import { Dashboard } from "./ui/Analysis"
import { Settings } from "./ui/Settings"
import { MapPanel } from "./ui/MapPanel"
import { ModeNav } from "./ui/ModeNav"
import { EventBar, Intelligence, Robot, Target } from "./ui/Telemetry"
import { Sensors } from "./ui/Sensors"
import { download } from "./ui/format"
import { defaults, BIOMES, type Biome } from "./core/config"
import { clock } from "./core/math"
import { recordedIncident } from "./storage/incidents"
import type { Chunk } from "./world/generate"
import "./ui/style.css"

const viewIcons = [Focus, Eye, Layers3, Orbit, Video, ScanLine]
const query = new URLSearchParams(location.search)
const Dock = lazy(() => import("./field/Dock"))
function WorldModes({
  world,
  driving,
  onDrive,
}: {
  world: WorldClient
  driving: boolean
  onDrive: () => void
}) {
  const { zh, candidate, baseline, busy, live } = useSyncExternalStore(world.subscribe, world.snapshot)
  return driving ? (
    <ModeNav
      active="drive"
      zh={zh}
      candidate={candidate}
      baseline={baseline}
      locked={!!busy || !!live}
      onExplore={() => world.returnToWorld()}
    />
  ) : (
    <ModeNav active="explore" zh={zh} onDrive={onDrive} />
  )
}
const speedChoices = [0.5, 1, 2, 5, 10]
function savedQuality(): Quality {
  try {
    const value = localStorage.getItem("quality")
    if (value === "Medium" || value === "High" || value === "Research" || value === "Low") return value
  } catch {
    // Some browser profiles prohibit origin storage.
  }
  return "Medium"
}
function App() {
  const canvas = useRef<HTMLCanvasElement>(null),
    worker = useRef<Worker | null>(null),
    scene = useRef<Scene | null>(null)
  const [f, update] = useState<Frame>(),
    map = useRef<MapFrame | undefined>(undefined),
    chunks = useRef<Chunk[]>([])
  const [view, look] = useState<CameraView>("Follow"),
    [quality, choose] = useState<Quality>(savedQuality)
  const [fps, rate] = useState(0),
    [draws, count] = useState(0)
  const [hidden, hide] = useState(false),
    [lines, show] = useState(true)
  const [dialog, setDialog] = useState<"settings" | "analytics" | null>(null),
    [data, analysis] = useState<Analysis>()
  const [toast, notify] = useState(""),
    [error, warn] = useState("")
  const send = useCallback((req: Request) => worker.current?.postMessage(req), [])
  const [world] = useState(() => {
    const client = new WorldClient(send, () => scene.current, warn)
    if (!query.has("drive") && !query.has("lang"))
      client.update({ zh: navigator.language.toLowerCase().startsWith("zh") })
    return client
  })
  const [liveClient] = useState(() => new LiveVlnClient(send, () => scene.current, warn))
  const liveState = useSyncExternalStore(liveClient.subscribe, liveClient.snapshot)
  const autoOpen = useRef(query.has("continuous") && !query.has("drive"))
  useEffect(() => {
    if (!autoOpen.current || !f || f.field || !liveState.menu) return
    autoOpen.current = false
    const id = query.get("agent")
    liveClient.open(query.has("pause"), false, liveState.menu.agents.find((a) => a.id === id)?.id)
  }, [f, liveState.menu, liveClient])
  const history = useSyncExternalStore(world.subscribe, world.reviewSnapshot)
  const recording = f?.field ? history?.result : undefined
  const seed = recording?.seed ?? f?.config.seed
  const close = () => setDialog(null)
  const dashboard = () => {
    send({ type: "inspect", file: "dashboard" })
    setDialog("analytics")
  }
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => notify(""), 3800)
    return () => clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    if (dialog !== "analytics") return
    const interval = setInterval(() => send({ type: "inspect", file: "dashboard" }), 1800)
    return () => clearInterval(interval)
  }, [dialog, send])
  useEffect(() => {
    if (!canvas.current) return
    let renderer: Scene
    try {
      renderer = new Scene(
        canvas.current,
        (n, d) => {
          rate(n)
          count(d)
        },
        warn,
      )
    } catch (e) {
      warn("WebGL 2 unavailable · " + String(e))
      return
    }
    scene.current = renderer
    const w = new Worker(new URL("./workers/sim.worker.ts", import.meta.url), { type: "module" })
    worker.current = w
    w.onmessage = (event: MessageEvent<Response>) => {
      const msg = event.data
      if (msg.type.startsWith("live-vln-")) {
        liveClient.receive(msg as LiveEvent)
        return
      }
      if (msg.type.startsWith("world-")) {
        world.receive(msg as FieldEvent)
        return
      }
      switch (msg.type) {
        case "frame":
          if (msg.map) map.current = msg.map
          if (msg.chunks) chunks.current = msg.chunks
          try {
            renderer.receive(msg.data, msg.map, msg.chunks)
          } catch (e) {
            warn(String(e))
          }
          update(msg.data)
          break
        case "dashboard":
          analysis(msg.data)
          break
        case "file":
          download(msg.content, msg.filename)
          break
        case "message":
          if (msg.error) warn(msg.text)
          else notify(msg.text)
          break
      }
    }
    w.onerror = (e) => warn(e.message || "Worker did not initialize")
    const requested = query.get("seed")
    const validSeed =
      requested !== null &&
      requested.trim() !== "" &&
      Number.isInteger(+requested) &&
      Math.abs(+requested) <= 2147483647
    const seed = validSeed ? Number(requested) : defaults.seed
    if (requested !== null && !validSeed) notify("Invalid seed · using seed " + defaults.seed)
    const biome = query.get("biome") as Biome
    const id = query.get("case")
    const archiveGain = query.get("gain") === "archive"
    const fresh = query.has("fresh") || query.has("seed") || query.has("gain") || !!biome || !!id
    const request = new AbortController()
    function start() {
      send({
        type: "start",
        fresh,
        config: { ...defaults, seed, archiveGain, biome: BIOMES.includes(biome) ? biome : defaults.biome },
      })
      if (query.has("pause") || query.has("continuous")) send({ type: "pause", paused: true })
    }
    if (id === "forest" || id === "rocks" || id === "passage" || id === "desert") {
      recordedIncident(id, request.signal)
        .then((incident) => {
          if (query.has("gain")) incident.config.archiveGain = archiveGain
          if (!request.signal.aborted)
            send({ type: "start", fresh: true, incident, paused: query.has("pause") })
        })
        .catch((e) => {
          if (request.signal.aborted) return
          warn("Could not open saved case · started a fresh run · " + String(e))
          start()
        })
    } else start()
    if (query.has("drive")) {
      const scenario = query.get("scene")
      if (scenario === "room" || scenario === "changing") {
        world.open({
          source: "new",
          seed,
          biome: BIOMES.includes(biome) ? biome : "Grassland",
          room: scenario === "room",
          volatile: scenario === "changing",
        })
        if (scenario === "changing") world.update({ continuous: true, count: 5 })
      } else
        world.open(
          fresh
            ? { source: "new", seed, biome: BIOMES.includes(biome) ? biome : "Grassland" }
            : { source: "current" },
        )
    }
    window.addEventListener("pagehide", world.abandon)
    window.addEventListener("pagehide", liveClient.abandon)
    const save = () => {
      if (document.hidden && !fresh) send({ type: "save", slot: "auto" })
    }
    document.addEventListener("visibilitychange", save)
    return () => {
      document.removeEventListener("visibilitychange", save)
      window.removeEventListener("pagehide", world.abandon)
      window.removeEventListener("pagehide", liveClient.abandon)
      liveClient.abandon()
      world.abandon()
      request.abort()
      w.terminate()
      renderer.dispose()
    }
  }, [send, world, liveClient])
  useEffect(() => {
    if (!scene.current) return
    scene.current.view = f?.field && view === "Sensors" ? "Follow" : view
    scene.current.lines = lines
    scene.current.setQuality(quality)
    try {
      localStorage.setItem("quality", quality)
    } catch {
      notify("Quality applies to this tab only · browser storage unavailable")
    }
  }, [quality, view, lines, !!f?.field])
  const paused = f?.paused ?? false
  const liveLocked =
    liveState.panelOpen &&
    (!f?.liveVln ||
      !!liveState.busy ||
      !!liveState.plan ||
      liveState.picking ||
      liveState.planning ||
      f.liveVln.phase === "idle")
  const liveGoal = liveState.plan ? liveState.plan.goal : f?.liveVln?.goal
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (liveState.picking) {
          liveClient.cancelPick()
          return
        }
        close()
        hide(false)
        return
      }
      if (
        dialog ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        /input|select|textarea/i.test((e.target as HTMLElement)?.tagName)
      )
        return
      if (e.code === "Space") {
        if (liveLocked) return
        if ((e.target as HTMLElement)?.tagName === "BUTTON") return
        e.preventDefault()
        send({ type: "pause", paused: !paused })
      }
      if (e.key === "h" || e.key === "H") hide((v) => !v)
      if (+e.key >= 1 && +e.key <= 6) look(views[+e.key - 1])
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [paused, dialog, send, liveClient, liveState.picking, liveLocked])
  return (
    <main className={hidden ? "immersive" : f?.field ? "field-mode" : ""}>
      {f && !hidden && (
        <header className="sim-header">
          <div className="brand">
            <img src="./mark.svg" alt="" />
            EvoTerra
          </div>
          <WorldModes
            world={world}
            driving={!!f.field}
            onDrive={() => {
              if (view === "Sensors") look("Follow")
              void liveClient.stop().then(() => world.open())
            }}
          />
          <div className={"readouts" + (String(seed).length > 4 ? " long-seed" : "")}>
            <span className={"status " + (paused ? "paused" : "")}>
              <i />
              {recording
                ? history?.zh
                  ? "复盘"
                  : "Review"
                : f.liveVln?.phase === "idle"
                  ? liveState.zh
                    ? "已停车"
                    : "Stopped"
                  : f.field?.phase === "preview"
                    ? "Preview"
                    : f.field?.phase === "done"
                      ? "Finished"
                      : paused
                        ? "Paused"
                        : f.field?.phase === "thinking"
                          ? "VLN"
                          : "Running"}
            </span>
            <div className="topMetric">
              <Clock3 />
              {recording ? (
                <span
                  data-testid="world-recorded-duration"
                  title={history?.zh ? "B 算法本轮仿真时长" : "Recorded duration of B"}
                >
                  B · {recording.candidate.trip.elapsed.toFixed(1)} s
                </span>
              ) : (
                <time data-simulation-seconds={f.t.toFixed(1)}>{clock(f.t)}</time>
              )}
            </div>
            <div className="topMetric seed">
              <Hash />
              <span>{recording && history?.zh ? "种子" : "Seed"}</span>
              <b>{seed}</b>
            </div>
            {!recording && (
              <div className="topMetric fps" title={draws + " draw calls"}>
                <Activity />
                <b>{fps || "—"}</b> FPS
              </div>
            )}
          </div>
          {!recording && (
            <div className="playGroup">
              <div className="selectSpeed">
                <select
                  aria-label="Simulation speed"
                  value={f.speed}
                  onChange={(e) => send({ type: "speed", value: +e.target.value })}
                >
                  {speedChoices.map((n) => (
                    <option key={n} value={n}>
                      {n}×
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </div>
              <button
                className="play"
                disabled={liveLocked || f.field?.phase === "preview" || f.field?.phase === "done"}
                aria-label={paused ? "Resume" : "Pause"}
                title={paused ? "Resume (Space)" : "Pause (Space)"}
                onClick={() => send({ type: "pause", paused: !paused })}
              >
                {paused ? <Play fill="currentColor" /> : <Pause fill="currentColor" />}
              </button>
              {paused &&
                !liveLocked &&
                (!f.field || f.field.phase === "thinking" || f.field.phase === "driving") && (
                  <button
                    title={f.field ? "Advance one VLN decision" : "Advance 0.1 s"}
                    onClick={() => send({ type: "step" })}
                  >
                    <SkipForward />
                  </button>
                )}
            </div>
          )}
          {!f.field && (
            <>
              <button
                className="experimentBtn"
                aria-label="Experiments"
                title="Experiments"
                onClick={dashboard}
              >
                <ChartNoAxesCombined />
                <span>Experiments</span>
              </button>
              <button className="square" title="Simulation settings" onClick={() => setDialog("settings")}>
                <Settings2 />
              </button>
            </>
          )}
        </header>
      )}
      <div className="stage">
        <canvas
          ref={canvas}
          id="world"
          aria-label="Live 3D simulation"
          className={liveState.picking ? "pick-floor" : ""}
          onClick={(ev) => {
            if (liveState.picking && !hidden && !f?.field)
              liveClient.pick(scene.current?.pickFloor(ev.clientX, ev.clientY))
          }}
        />
        {!f && (
          <div className="loading">
            <img src="./mark.svg" alt="" />
            Initializing EvoTerra…
          </div>
        )}
        {f && (
          <>
            {f.impact && <div className="bump" />}
            {!hidden && (
              <>
                {f.field ? (
                  <Suspense fallback={null}>
                    <Dock
                      client={world}
                      f={f}
                      chunks={chunks.current}
                      quality={quality}
                      choose={choose}
                      continuous={(here = false) => {
                        const { candidate, zh, result } = world.snapshot()
                        const lastGoal = result?.mission.goal
                        const nextSign =
                          here && lastGoal?.kind === "pad"
                            ? lastGoal.color === "blue"
                              ? "green"
                              : "blue"
                            : undefined
                        world.returnToWorld(here, true)
                        liveClient.update({ zh })
                        void liveClient.refresh()
                        liveClient.open(
                          false,
                          false,
                          candidate,
                          candidate === "odometry" ? undefined : nextSign,
                        )
                      }}
                    />
                  </Suspense>
                ) : (
                  <>
                    <div className="left">
                      <Robot f={f} objective={liveState.panelOpen ? (liveGoal?.label ?? "VLN") : undefined} />
                      <MapPanel
                        f={f}
                        map={map.current}
                        chunks={chunks.current}
                        send={send}
                        pick={liveState.picking ? (p) => liveClient.pick(p) : undefined}
                        draft={liveState.plan}
                      />
                    </div>
                    {liveState.panelOpen ? (
                      <LiveVlnPanel
                        client={liveClient}
                        f={f}
                        onPick={() => {
                          if (view === "Sensors") look("Follow")
                          show(true)
                          liveClient.beginPick(paused)
                        }}
                      />
                    ) : (
                      <div className="right">
                        <Intelligence f={f} open={dashboard} />
                        <section className="panel tools">
                          <div className="planner">
                            <Waypoints />
                            <label>Planner</label>
                            <select
                              aria-label="Navigation planner"
                              value={f.config.planner}
                              onChange={(e) => liveClient.choose(e.target.value, paused)}
                            >
                              <option>D* Lite</option>
                              <option>A*</option>
                              {liveState.menu && (
                                <>
                                  {liveState.menu.agents.some((a) => !a.example) && (
                                    <optgroup label="My VLN policies">
                                      {liveState.menu.agents
                                        .filter((a) => !a.example)
                                        .map((a) => (
                                          <option key={a.id} value={a.id}>
                                            {a.name} · {a.kind === "python" ? "PY" : "JS"}
                                          </option>
                                        ))}
                                    </optgroup>
                                  )}
                                  <optgroup label="VLN examples">
                                    {liveState.menu.agents
                                      .filter((a) => a.example)
                                      .map((a) => (
                                        <option key={a.id} value={a.id}>
                                          {a.name} · {a.kind === "python" ? "PY" : "JS"}
                                        </option>
                                      ))}
                                  </optgroup>
                                </>
                              )}
                            </select>
                          </div>
                          {liveState.menu && (
                            <button
                              className="continuous-open"
                              data-testid="continuous-open"
                              onClick={() => liveClient.open(paused)}
                            >
                              <Infinite />
                              {liveState.zh ? "连续世界" : "Continuous world"}
                            </button>
                          )}
                          <button
                            title="Place a physical roadblock on the active route"
                            onClick={() => send({ type: "block" })}
                          >
                            <TriangleAlert />
                            Block route
                          </button>
                          {liveState.menu && (
                            <>
                              <button
                                title="Upload a VLN policy and drive with it"
                                onClick={() => liveClient.open(paused, true)}
                              >
                                <Upload />
                                {liveState.zh ? "上传 VLN" : "Upload VLN"}
                              </button>
                              <button
                                title="Switch on OE and other custom metrics"
                                onClick={() => liveClient.update({ evalOpen: true })}
                              >
                                <Gauge />
                                {liveState.zh ? "自定义评测 (OE…)" : "Custom eval (OE…)"}
                                {(liveState.menu.evaluators ?? []).filter((m) => m.enabled).length
                                  ? " · " + (liveState.menu.evaluators ?? []).filter((m) => m.enabled).length
                                  : ""}
                              </button>
                            </>
                          )}
                        </section>
                      </div>
                    )}
                    {!liveState.panelOpen && liveState.menu && (
                      <button className="continuous-mobile" onClick={() => liveClient.open(paused)}>
                        <Infinite />
                        {liveState.zh ? "连续世界" : "Continuous world"}
                      </button>
                    )}
                    {liveState.picking && (
                      <button className="pick-hint" onClick={() => liveClient.cancelPick()}>
                        {liveState.zh ? "点选地面或左下角地图 · 取消 Esc" : "Pick ground or map · Cancel Esc"}
                      </button>
                    )}
                  </>
                )}
                <div className="views" role="group" aria-label="Camera view">
                  {views
                    .filter((v) => !f.field || v !== "Sensors")
                    .map((v, i) => {
                      const Icon = viewIcons[i]
                      return (
                        <button
                          key={v}
                          title={v + " (" + (i + 1) + ")"}
                          aria-label={v}
                          aria-pressed={view === v}
                          className={view === v ? "selected" : ""}
                          onClick={() => look(v)}
                        >
                          <Icon />
                          {view === v && <span>{v}</span>}
                        </button>
                      )
                    })}
                </div>
                {view === "Free" && (
                  <div className="hint">Drag to orbit · scroll to zoom · right-drag to pan</div>
                )}
                {f.field ? null : view === "Sensors" ? (
                  <Sensors
                    f={f}
                    onCapture={(cloud) => {
                      try {
                        if (cloud) {
                          const pkt = scene.current!.cloud()
                          download(
                            pkt.binary,
                            "evoterra-" + pkt.seed + "-" + pkt.cameraTime.toFixed(2) + "-world.ply",
                          )
                          return
                        }
                        const packet = scene.current!.capture()
                        download(
                          JSON.stringify(packet),
                          "evoterra-" + packet.seed + "-" + packet.cameraTime.toFixed(2) + "-rgbd.json",
                        )
                      } catch (e) {
                        notify(String(e))
                      }
                    }}
                  />
                ) : liveState.panelOpen ? (
                  <div className="target">
                    <Infinite />
                    <b>{liveState.zh ? "连续世界" : "Continuous world"}</b>
                    {liveGoal && (
                      <>
                        <i />
                        <span>{Math.hypot(liveGoal.x - f.pose.x, liveGoal.z - f.pose.z).toFixed(1)} m</span>
                      </>
                    )}
                  </div>
                ) : (
                  <Target f={f} />
                )}
                <div className="viewTools">
                  <button
                    onClick={() => show(!lines)}
                    title={lines ? "Hide route" : "Show route"}
                    className={lines ? "accent" : ""}
                  >
                    <Route />
                  </button>
                  <button onClick={() => hide(true)} title="Hide interface (H)">
                    <Maximize />
                  </button>
                </div>
                {f.config.evaluation && <div className="hint">Held-out seed · training disabled</div>}
              </>
            )}
            {hidden && (
              <button className="restore" title="Show interface (H)" onClick={() => hide(false)}>
                <Minimize />
              </button>
            )}
          </>
        )}
      </div>
      {f && !f.field && !hidden && <EventBar f={f} />}
      {f && dialog === "settings" && (
        <Settings f={f} quality={quality} onQuality={choose} send={send} close={close} notify={notify} />
      )}
      {f && dialog === "analytics" && data && <Dashboard data={data} f={f} close={close} send={send} />}
      {liveState.evalOpen && (
        <EvaluatorModal
          token={liveState.menu?.token}
          zh={liveState.zh}
          evaluators={liveState.menu?.evaluators ?? []}
          onChange={(next) => liveClient.applyEvaluators(next)}
          onClose={() => liveClient.update({ evalOpen: false })}
        />
      )}
      {(toast || error) && (
        <div role="status" className={"toast " + (error ? "danger" : "")}>
          {error || toast}
          <button
            title="Dismiss"
            onClick={() => {
              warn("")
              notify("")
            }}
          >
            <X />
          </button>
        </div>
      )}
    </main>
  )
}
const root = createRoot(document.getElementById("root")!)
if (query.has("vln")) {
  import("./vln/Lab")
    .then(({ Lab }) => root.render(<Lab />))
    .catch((err) => root.render(<p role="alert">VLN Lab · {String(err)}</p>))
} else root.render(<App />)

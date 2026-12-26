import { createContext, lazy, Suspense, useContext, useEffect, useState, useRef } from "react"
import { ArrowDownToLine, ChartNoAxesCombined, Pause, Play, RotateCcw, X } from "lucide-react"
import type { Analysis, Frame, Request } from "../workers/frames"
import { clock } from "../core/math"
import type { Replay, Trail } from "../curriculum/failures"
import { inspectIncident } from "../visualization/incident"
import { fmt, percent } from "./format"
import { ComparisonView } from "./Comparison"
import { Archive } from "./Archive"

export type Send = (r: Request) => void
const ChartCursor = createContext<{ index: number | null; move: (index: number | null) => void } | null>(null)
function Curve({
  name,
  values,
  unit = "",
  color = "#bcf56f",
}: {
  name: string
  values: (number | null)[]
  unit?: string
  color?: string
}) {
  const defined = values.filter((n): n is number => n != null)
  const max = Math.max(...defined, 0),
    min = Math.min(...defined, 0)
  const cursor = useContext(ChartCursor)
  const index = cursor?.index ?? values.length - 1
  const x = 1 + (258 * index) / Math.max(1, values.length - 1)
  const value = values[index]
  return (
    <div className="chart">
      <div>
        <span>{name}</span>
        <b>{value != null ? fmt(value, unit === "%" ? 0 : 2) + unit : "—"}</b>
      </div>
      {defined.length > 1 ? (
        <svg
          viewBox="0 0 260 78"
          preserveAspectRatio="none"
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            cursor?.move(
              Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (values.length - 1)),
            )
          }}
          onPointerLeave={() => cursor?.move(null)}
        >
          {[8, 38, 70].map((y) => (
            <path key={y} d={"M0 " + y + "H260"} stroke="#354145" strokeDasharray="3 4" />
          ))}
          <polyline
            fill="none"
            stroke={color}
            strokeWidth="2"
            points={values
              .map((v, i) =>
                v == null
                  ? ""
                  : (i * 258) / (values.length - 1) + 1 + "," + (70 - ((v - min) / (max - min || 1)) * 61),
              )
              .join(" ")}
          />
          {cursor?.index != null && (
            <path d={"M" + x + " 3V76"} stroke="#eff3f5" opacity=".6" strokeDasharray="3 3" />
          )}
          {value != null && (
            <circle
              cx={x}
              cy={70 - ((value - min) / (max - min || 1)) * 61}
              r="3"
              fill={color}
              stroke="#12191b"
            />
          )}
        </svg>
      ) : (
        <p>Collecting samples…</p>
      )}
    </div>
  )
}
function RecordedScene({ record, points, index }: { record: Replay; points: Trail[]; index: number }) {
  const element = useRef<HTMLCanvasElement>(null)
  const viewer = useRef<ReturnType<typeof inspectIncident> | undefined>(undefined)
  const [error, failed] = useState(false)
  useEffect(() => {
    try {
      viewer.current = inspectIncident(element.current!, record, points)
      return () => {
        viewer.current?.close()
        viewer.current = undefined
      }
    } catch {
      failed(true)
    }
  }, [record, points])
  useEffect(() => viewer.current?.show(index), [index])
  return error ? (
    <p role="alert">3D inspection unavailable. Use the map to review this recording.</p>
  ) : (
    <canvas className="replayPlot" aria-label="Recorded collision geometry" ref={element} />
  )
}
function ReplayPlot({ replay }: { replay: Replay }) {
  const { failure: f, objects } = replay
  // Outcome fields can change on a dashboard refresh. Geometry at the incident
  // and the path leading up to it are immutable within this keyed component.
  const [record] = useState(replay)
  const [points] = useState<Trail[]>(() => [
    ...f.trajectory.filter((p) => p.t < f.t),
    { ...f.position, t: f.t },
  ])
  const [scene, view] = useState(false)
  const [cursor, set] = useState(0),
    [play, toggle] = useState(true)
  useEffect(() => {
    if (!play) return
    if (cursor === points.length - 1) {
      toggle(false)
      return
    }
    const interval = 1000 * (points[cursor + 1].t - points[cursor].t)
    const id = setTimeout(() => set(cursor + 1), Math.max(20, interval))
    return () => clearTimeout(id)
  }, [play, cursor, points])
  const p = points[cursor] ?? f.position
  const x = (v: number) => 200 + (v - f.position.x) * 9,
    z = (v: number) => 132 + (v - f.position.z) * 9
  return (
    <div className="replay">
      <div className="sceneSwitch">
        <button aria-pressed={!scene} onClick={() => view(false)}>
          Map
        </button>
        <button
          aria-pressed={scene}
          onClick={() => {
            if (!scene) {
              toggle(false)
              set(points.length - 1)
            }
            view(true)
          }}
        >
          3D hulls
        </button>
        <span>{scene ? "Drag to orbit · scroll to zoom" : "North up · 1 m grid"}</span>
      </div>
      {scene ? (
        <RecordedScene record={record} points={points} index={cursor} />
      ) : (
        <svg viewBox="0 0 400 264" className="replayPlot">
          <defs>
            <pattern id="case-grid" patternUnits="userSpaceOnUse" width="9" height="9" x="2" y="6">
              <path stroke="#233338" strokeWidth=".6" d="M9 0H0V9" fill="none" />
            </pattern>
          </defs>
          <rect width="400" height="264" fill="url(#case-grid)" />
          {objects.map((b) => (
            <rect
              key={b.id}
              x={x(b.x - b.w / 2)}
              y={z(b.z - b.d / 2)}
              width={b.w * 9}
              height={b.d * 9}
              fill={b.motion ? "#8e7556" : "#516266"}
              rx={b.kind === "pine" ? b.w * 4.5 : 0.7}
            />
          ))}
          <polyline
            points={points
              .slice(0, cursor + 1)
              .map((v) => x(v.x) + "," + z(v.z))
              .join(" ")}
            fill="none"
            stroke="#bcf56f"
            strokeWidth={2}
          />
          <path d="M194 126l12 12m0 -12l-12 12" stroke="#ff9874" strokeWidth={2} />
          <path
            d="M0 8L-5 -5L0 -3L5 -5Z"
            transform={"translate(" + x(p.x) + "," + z(p.z) + ") rotate(" + (-p.yaw * 180) / Math.PI + ")"}
            fill="#e8ff9f"
          />
        </svg>
      )}
      <div className="playback">
        <button
          title="Replay trajectory"
          onClick={() => {
            set(0)
            toggle(true)
          }}
        >
          <RotateCcw />
        </button>
        <button
          title="Toggle playback"
          onClick={() => {
            if (!play && cursor === points.length - 1) set(0)
            toggle(!play)
          }}
        >
          {play ? <Pause /> : <Play />}
        </button>
        <input
          aria-label="Replay time"
          type="range"
          min="0"
          max={Math.max(0, points.length - 1)}
          value={cursor}
          onChange={(e) => {
            toggle(false)
            set(+e.target.value)
          }}
        />
        <time>{clock(points[cursor]?.t ?? f.t)}</time>
      </div>
      <p>Recorded trajectory · geometry frozen at failure{scene ? " · cyan static / amber mobile" : ""}</p>
      <p>
        {f.biome} / {f.weather} · seed {f.seed} · {f.planner} · μ {fmt(f.friction, 2)} · {fmt(f.speed)} m/s
        <br />
        Passage {f.width == null ? "unknown" : fmt(f.width, 2) + " m"} · LiDAR {fmt(f.visibility)} m · slope{" "}
        {fmt((f.slope * 180) / Math.PI)}°
      </p>
      <p>
        Hypothesis · {f.cause}
        <br />
        Recovery · {f.action} / {f.result}
        <br />
        {f.followUp
          ? "30 s later · " + fmt(f.followUp.displacement) + " m away · +" + f.followUp.newArea + " m²"
          : "30 s follow-up unavailable"}
      </p>
    </div>
  )
}
function Heat({ data }: { data: Analysis }) {
  const points = data.failures.map((f) => f.position),
    xs = points.map((p) => p.x),
    zs = points.map((p) => p.z)
  const left = Math.min(...xs, 0),
    top = Math.min(...zs, 0)
  const scale = 13 / Math.max(1, Math.max(...xs, 0) - left, Math.max(...zs, 0) - top)
  const bins = Array<number>(196).fill(0)
  points.forEach((p) => bins[Math.floor((p.x - left) * scale) + 14 * Math.floor((p.z - top) * scale)]++)
  const peak = Math.max(...bins, 1)
  return (
    <div className="heat">
      <h3>Failure locations</h3>
      <div>
        {bins.map((n, i) => (
          <i
            key={i}
            title={n + " failures"}
            style={{ background: n ? "rgba(255,143,99," + (0.24 + (0.76 * n) / peak) + ")" : "#293336" }}
          />
        ))}
      </div>
      <small>North up · peak {Math.max(...bins)} / bin</small>
    </div>
  )
}
const PassageStudy = lazy(() => import("./PassageStudy"))
const FrontierStudy = lazy(() => import("./FrontierStudy"))
const tabs = [
  "Overview",
  "Failures",
  "Curriculum",
  "Policy",
  "Planners",
  "Benchmark",
  "Passages",
  "Frontiers",
  "Archive",
] as const
export function Dashboard({
  data,
  f,
  send,
  close,
}: {
  data: Analysis
  f: Frame
  send: Send
  close: () => void
}) {
  const [tab, setTab] = useState<(typeof tabs)[number]>("Overview"),
    [id, select] = useState<number>()
  const m = f.metrics,
    series = data.series
  const [cursor, move] = useState<number | null>(null)
  const activeTab = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const reveal = () => activeTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" })
    reveal()
    window.addEventListener("resize", reveal)
    return () => window.removeEventListener("resize", reveal)
  }, [tab])
  const current = data.replays.find((r) => r.failure.id === id) ?? data.replays.at(-1)
  const metrics = [
    ["Observed", fmt(m.area, 0) + " m²"],
    ["Visited", fmt(m.unique, 0) + " m²"],
    ["Distance", fmt(m.distance) + " m"],
    ["Efficiency", fmt(m.efficiency) + " m²/m"],
    ["Success", percent(m.success)],
    ["Collisions / 100 m", fmt(m.collisionRate, 2)],
    ["Path efficiency", percent(m.pathEfficiency)],
    ["Replans / min", fmt(m.replanFrequency)],
    ["Maneuver success", percent(m.recoverySuccess)],
    ["Exploring at +30 s", percent(m.sustainedRecovery)],
    ["MTBF", fmt(m.mtbf) + " s"],
    ["Planning", fmt(m.latency, 2) + " ms"],
    ["Energy model", fmt(m.energy, 2) + " Wh"],
    ["Difficulty", fmt(f.difficulty, 2)],
    ["Last reward", fmt(f.reward, 2)],
    ["Failures", fmt(m.failures, 0)],
  ]
  return (
    <div
      className="veil"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section role="dialog" aria-label="Experiments" className="dialog dashboard">
        <div className="cap">
          <ChartNoAxesCombined />
          <h2>Experiments</h2>
          <span className="sub">
            Seed {f.config.seed} · {clock(f.t)}
          </span>
          <button title="Close experiments" onClick={close}>
            <X />
          </button>
        </div>
        <nav className="tabs">
          {tabs.map((t) => (
            <button
              key={t}
              ref={tab === t ? activeTab : null}
              onClick={(e) => {
                if (tab !== t) {
                  const content = e.currentTarget.closest(".dashboard")?.querySelector(".scroll")
                  if (content) content.scrollTop = 0
                  setTab(t)
                }
              }}
              className={t === tab ? "active" : ""}
            >
              {t}
            </button>
          ))}
        </nav>
        <div className="scroll">
          {tab === "Benchmark" && <ComparisonView />}
          {tab === "Frontiers" && (
            <Suspense fallback={<p>Loading recorded drives…</p>}>
              <FrontierStudy />
            </Suspense>
          )}
          {tab === "Passages" && (
            <Suspense fallback={<p>Loading recorded trials…</p>}>
              <PassageStudy />
            </Suspense>
          )}
          {tab === "Archive" && <Archive Player={ReplayPlot} />}
          {tab === "Overview" && (
            <>
              <div className="metricgrid">
                {metrics.map(([k, v]) => (
                  <div key={k}>
                    <small>{k}</small>
                    <b>{v}</b>
                  </div>
                ))}
              </div>
              <ChartCursor.Provider value={{ index: cursor, move }}>
                <div className="charts">
                  <Curve
                    name="Goal success"
                    values={series.map((s) => (s.success === null ? null : 100 * s.success))}
                    unit="%"
                  />
                  <Curve name="Collisions / 100 m" values={series.map((s) => s.collisions)} color="#ff9978" />
                  <Curve name="Observed area" values={series.map((s) => s.area)} unit=" m²" color="#6ed6d0" />
                  <Curve name="Difficulty" values={series.map((s) => s.difficulty)} />
                  <Curve name="Policy reward" values={series.map((s) => s.reward)} color="#c5a5fc" />
                  <Curve
                    name="Energy estimate"
                    values={series.map((s) => s.energy)}
                    unit=" Wh"
                    color="#f2c980"
                  />
                </div>
              </ChartCursor.Provider>
              {series.length > 1 && (
                <label className="scrub">
                  <time>{clock(series[cursor ?? series.length - 1]?.t ?? 0)}</time>
                  <input
                    type="range"
                    aria-label="Inspect sample"
                    min={0}
                    max={series.length - 1}
                    value={cursor ?? series.length - 1}
                    onChange={(e) => move(Number(e.target.value))}
                  />
                  <button onClick={() => move(null)} disabled={cursor === null}>
                    Latest
                  </button>
                </label>
              )}
              <p>
                Simulation time · {clock(series[0]?.t ?? 0)} – {clock(series.at(-1)?.t ?? 0)} ·{" "}
                {series.length} samples. Dashes mark undefined rates. Post-recovery exploration requires ≥5 m
                displacement and ≥25 m² new observations after 30 s ({m.recoveryEvaluated} evaluated).
              </p>
            </>
          )}
          {tab === "Failures" && (
            <>
              <div className="failtop">
                <Heat data={data} />
                {[
                  ["By symptom", data.distribution],
                  ["By biome", data.scenes],
                ].map(([title, record]) => (
                  <div key={String(title)} className="bars">
                    <h3>{String(title)}</h3>
                    {!Object.keys(record).length && <p>No failures yet.</p>}
                    {Object.entries(record).map(([k, v]) => (
                      <div key={k}>
                        <span>{k}</span>
                        <b>{v}</b>
                        <i style={{ width: (+v / Math.max(1, m.failures)) * 100 + "%" }} />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              {current && (
                <>
                  <h3>Failure replay</h3>
                  <div className="history">
                    <div className="cases">
                      {data.replays
                        .slice()
                        .reverse()
                        .map(({ failure: r }) => (
                          <button
                            key={r.id}
                            onClick={() => select(r.id)}
                            className={current.failure.id === r.id ? "active" : ""}
                          >
                            {clock(r.t)} · {r.symptom}
                          </button>
                        ))}
                    </div>
                    <ReplayPlot key={current.failure.id} replay={current} />
                  </div>
                </>
              )}
            </>
          )}
          {tab === "Curriculum" && (
            <>
              <h3>Targeted sampling</h3>
              <p>
                {f.config.adaptive && !f.config.evaluation
                  ? "Targeted / diverse / retest · " + f.config.weights.join(" / ")
                  : "Environment updates disabled"}
              </p>
              <table>
                <thead>
                  <tr>
                    <th>Challenge</th>
                    <th>Trials</th>
                    <th>Failures</th>
                    <th>Target share</th>
                    <th>Level</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(f.exposures).map(([k, v]) => (
                    <tr key={k}>
                      <td>{k}</td>
                      <td>{v.attempts}</td>
                      <td>{v.failures}</td>
                      <td>{percent(f.probs[k as keyof typeof f.probs])}</td>
                      <td>{fmt(v.difficulty, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h3>Evolution history</h3>
              {!data.environment.history.length && <p>No classified exposures yet.</p>}
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Scene / reason</th>
                    <th>Share</th>
                    <th>Level</th>
                    <th>Failure IDs</th>
                    <th>Later F/N</th>
                  </tr>
                </thead>
                <tbody>
                  {data.environment.history
                    .slice()
                    .reverse()
                    .map((r, i) => (
                      <tr key={i}>
                        <td>
                          {data.environment.carriedDrives ? (
                            <small>
                              Run {r.origin?.drive ?? data.environment.carriedDrives + 1} · Seed{" "}
                              {r.origin?.seed ?? f.config.seed}
                              <br />
                            </small>
                          ) : null}
                          {clock(r.t)}
                        </td>
                        <td>
                          {r.challenge} · {r.reason}
                          {r.failedWidthMedian !== undefined &&
                            " · median " + fmt(r.failedWidthMedian, 2) + " m"}
                        </td>
                        <td>
                          {percent(r.before.probability)} → {percent(r.after.probability)}
                        </td>
                        <td>
                          {fmt(r.before.difficulty, 2)} → {fmt(r.after.difficulty, 2)}
                        </td>
                        <td>{r.ids.slice(-3).join(", ") || "—"}</td>
                        <td>
                          {r.followUp.failures}/{r.followUp.attempts}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          )}
          {tab === "Policy" && (
            <>
              <h3>
                {f.config.evaluation
                  ? "Frozen policy"
                  : f.config.learning
                    ? "Contextual UCB1"
                    : "Fixed baseline"}
              </h3>
              <p>
                One decision every 12 simulated seconds. Reward includes displacement, unique coverage, goal
                arrivals, incidents and energy.
              </p>
              <div className="metricgrid">
                {Object.entries(f.profile).map(([k, v]) => (
                  <div key={k}>
                    <small>{k}</small>
                    <b>{v}</b>
                  </div>
                ))}
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Context</th>
                    <th>Profile</th>
                    <th>Reward</th>
                    <th>Pulls</th>
                    <th>Mean</th>
                  </tr>
                </thead>
                <tbody>
                  {data.policy.updates
                    .slice()
                    .reverse()
                    .map((r) => (
                      <tr key={r.t + ":" + r.count}>
                        <td>{clock(r.t)}</td>
                        <td>{r.context}</td>
                        <td>{r.policy}</td>
                        <td>{fmt(r.reward, 3)}</td>
                        <td>{r.count}</td>
                        <td>{fmt(r.mean, 3)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          )}
          {tab === "Planners" && (
            <>
              <h3>Live planner comparison</h3>
              <p>
                Switch planner in the console to collect both series. Live observations are unpaired. Use the
                fixed-seed benchmark for controlled comparisons.
              </p>
              <table>
                <thead>
                  <tr>
                    <th>Planner</th>
                    <th>Calls</th>
                    <th>Valid paths</th>
                    <th>Repairs</th>
                    <th>Expanded</th>
                    <th>Mean ms</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(m.plans).map(([k, v]) => (
                    <tr key={k}>
                      <td>{k}</td>
                      <td>{v.calls}</td>
                      <td>{v.valid}</td>
                      <td>{v.repairs}</td>
                      <td>{v.expanded}</td>
                      <td>{fmt(v.calls ? v.ms / v.calls : null, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="bars">
                <h3>Search expansions per call</h3>
                {Object.entries(m.plans).map(([k, v]) => {
                  const mean = v.calls ? v.expanded / v.calls : 0,
                    max = Math.max(1, ...Object.values(m.plans).map((p) => p.expanded / Math.max(1, p.calls)))
                  return (
                    <div key={k}>
                      <span>{k}</span>
                      <b>{v.calls ? fmt(mean, 1) : "—"}</b>
                      <i style={{ width: (100 * mean) / max + "%" }} />
                    </div>
                  )
                })}
              </div>
              <h3>Runtime</h3>
              <div className="metricgrid">
                {Object.entries(f.counters).map(([k, v]) => (
                  <div key={k}>
                    <small>{k}</small>
                    <b>{v}</b>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="exports">
          <ArrowDownToLine />
          <b>
            {["Benchmark", "Archive", "Passages", "Frontiers"].includes(tab) ? "Export live run" : "Export"}
          </b>
          {(["csv", "json", "config", "failures", "snapshot"] as const).map((file) => (
            <button key={file} onClick={() => send({ type: "inspect", file })}>
              {file === "csv"
                ? "Series CSV"
                : file === "json"
                  ? "Report JSON"
                  : file === "config"
                    ? "Config"
                    : file === "failures"
                      ? "Failures CSV"
                      : "Snapshot"}
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}

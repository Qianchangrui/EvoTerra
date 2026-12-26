import { useEffect, useRef, useState, type ReactNode } from "react"
import {
  ArrowUpRight,
  AudioLines,
  Bot,
  BrainCircuit,
  ChevronDown,
  ChevronUp,
  CircleDot,
  Crosshair,
  Milestone,
  Mountain,
  Route,
  ShieldAlert,
  Terminal,
  TriangleAlert,
  Wind,
} from "lucide-react"
import type { Frame } from "../workers/frames"
import { clock, dist } from "../core/math"
import { deg, fmt, percent } from "./format"
export function Spark({ values, color = "var(--lime)" }: { values: number[]; color?: string }) {
  const hi = Math.max(1, ...values),
    lo = Math.min(0, ...values)
  const points = values
    .map((v, i) => [(i / Math.max(1, values.length - 1)) * 100, 26 - ((v - lo) / (hi - lo)) * 23].join(","))
    .join(" ")
  return (
    <svg className="spark" viewBox="0 0 100 29" preserveAspectRatio="none">
      <path d="M0 26H100" stroke="#8597a033" strokeDasharray="2 3" />
      {values.length > 1 && (
        <>
          <polygon points={"0,28 " + points + " 100,28"} fill={color} opacity=".1" />
          <polyline points={points} fill="none" strokeWidth="1.65" stroke={color} strokeLinejoin="round" />
        </>
      )}
    </svg>
  )
}
export function Row({ label, children, icon }: { label: string; children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="row">
      {icon}
      <span>{label}</span>
      <b>{children}</b>
    </div>
  )
}
export function Robot({ f, objective }: { f: Frame; objective?: string }) {
  const o = f.obs,
    m = f.metrics,
    [fold, set] = useState(false)
  const history = useRef<number[]>([])
  useEffect(() => {
    if (!f.paused) {
      history.current.push(o.speed)
      if (history.current.length > 52) history.current.shift()
    }
  }, [f.t])
  return (
    <section className="panel robot">
      <div className="cap">
        <Bot />
        <h2>Robot status</h2>
        <button title={fold ? "Show robot status" : "Collapse robot status"} onClick={() => set(!fold)}>
          {fold ? <ChevronDown /> : <ChevronUp />}
        </button>
      </div>
      {!fold && (
        <div className="content">
          <div className="speedreading">
            <div>
              <small>Velocity</small>
              <strong>
                {fmt(o.speed, 2)} <em>m/s</em>
              </strong>
            </div>
            <Spark values={history.current} />
          </div>
          <Row icon={<Route />} label="Distance">
            {fmt(m.distance)} m
          </Row>
          <Row icon={<Mountain />} label="Terrain">
            {o.surface.biome}
          </Row>
          <Row icon={<ShieldAlert />} label="Collisions">
            {m.collisions}
          </Row>
          <div className="attitude">
            {["Roll", "Pitch", "Yaw"].map((v, i) => (
              <div key={v}>
                <small>{v}</small>
                <b>{deg([o.pose.roll, o.pose.pitch, o.pose.yaw][i])}</b>
              </div>
            ))}
          </div>
          <Row label="Navigation">
            <span className="liveText">
              <i />
              {f.mode}
            </span>
          </Row>
          <Row label="Objective">{objective ?? (f.goal ? "Explore frontier" : "Local scan")}</Row>
          <Row label="Area mapped">{fmt(m.area, 0)} m²</Row>
        </div>
      )}
    </section>
  )
}
export function Intelligence({ f, open }: { f: Frame; open: () => void }) {
  const [fold, set] = useState(false),
    m = f.metrics
  return (
    <section className="panel intelligence">
      <div className="cap">
        <BrainCircuit />
        <h2>Adaptive intelligence</h2>
        <button onClick={() => set(!fold)} title={fold ? "Show intelligence" : "Collapse intelligence"}>
          {fold ? <ChevronDown /> : <ChevronUp />}
        </button>
      </div>
      {!fold && (
        <div className="content">
          <div className="difficulty">
            <Row label="Difficulty">
              <span className="accent">{fmt(f.difficulty, 2)}</span>
            </Row>
            <div className="meter">
              {Array.from({ length: 24 }, (_, i) => (
                <i key={i} className={i < Math.round(f.difficulty * 24) ? "lit" : ""} />
              ))}
            </div>
          </div>
          <Row label="Policy">
            {f.config.learning ? (f.config.evaluation ? "Frozen" : "UCB1") : "Fixed"} · {f.profile.name}
          </Row>
          <Row label="Success rate">{percent(m.recent)}</Row>
          <Row label="Efficiency">{fmt(m.efficiency)} m²/m</Row>
          <Row label="Recoveries">{m.recoveries}</Row>
          <div className="rule" />
          <div className="signal">
            <span>
              <AudioLines />
              World event
            </span>
            <b>{f.mutation}</b>
          </div>
          <div className="signal">
            <span>
              <TriangleAlert />
              Top failure
            </span>
            <b>{f.dominant}</b>
          </div>
          <button className="wide analysisLink" onClick={open}>
            View analytics <ArrowUpRight />
          </button>
        </div>
      )}
    </section>
  )
}
export function EventBar({ f }: { f: Frame }) {
  const [size, resize] = useState(1)
  return (
    <footer className={"events size" + size}>
      <div className="eventHead">
        <Terminal />
        <b>Event log</b>
        <span className="logCount">{f.log.length}</span>
        <button
          className="tiny"
          onClick={() => resize(size === 2 ? 1 : 2)}
          title={size === 2 ? "Restore log" : "Expand log"}
        >
          {size === 2 ? <ChevronDown /> : <ChevronUp />}
        </button>
        <button
          className="tiny"
          onClick={() => resize(size === 0 ? 1 : 0)}
          title={size === 0 ? "Show log" : "Hide log"}
        >
          {size === 0 ? "+" : "−"}
        </button>
      </div>
      {size !== 0 && (
        <div className="loglines">
          {f.log
            .slice()
            .reverse()
            .slice(0, size === 2 ? 40 : 3)
            .map((e, i) => (
              <div className="logrow" key={f.log.length - i}>
                <time>{clock(e.t)}</time>
                <span data-tag={e.tag}>{e.tag}</span>
                <div>{e.text}</div>
              </div>
            ))}
        </div>
      )}
      <div className="footInfo">
        <span>
          <Wind />
          {f.weather}
        </span>
        <span>
          <CircleDot />
          {f.center.replace(",", " / ")}
        </span>
        <span>
          <Milestone />
          {f.counters.chunks} chunks
        </span>
      </div>
    </footer>
  )
}
export function Target({ f }: { f: Frame }) {
  return (
    <div className="target">
      <Crosshair />
      <b>{f.goal ? "Frontier " + String(f.metrics.goals + 1).padStart(2, "0") : f.mode}</b>
      {f.goal && (
        <>
          <i />
          <span>{fmt(dist(f.obs.pose, f.goal))} m</span>
        </>
      )}
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowUpRight, Maximize2, Minimize2, Route } from "lucide-react"
import { dist, type Point } from "../core/math"
import type { Frame } from "../workers/frames"
import type { Chunk } from "../world/generate"
import type { Sample, WorldClient } from "./client"
import { fmt } from "./summary"
import { paint, type RunSide, type Target } from "./types"
import { distanceTo, tolerance } from "./scoring"
import { targetName } from "./targets"
import type { Role } from "../vln/protocol"

type Status = ReturnType<WorldClient["snapshot"]>
const coords = (pts: Point[]) => pts.map((p) => p.x.toFixed(3) + "," + p.z.toFixed(3)).join(" ")
const track = (s?: RunSide) => s?.trip.steps.flatMap((r) => r.track.map(([x, z]) => ({ x, z }))) ?? []
function Acceptance({ goal, scale }: { goal: Target; scale: number }) {
  const radius = tolerance(goal)
  const stroke = { fill: "none", stroke: "#fff", strokeOpacity: 0.85, strokeWidth: 0.16 * scale }
  if (goal.kind === "pad" || goal.object === "pine")
    return <circle cx={goal.x} cy={goal.z} r={radius + (goal.kind === "pad" ? 0 : goal.w / 2)} {...stroke} />
  return (
    <rect
      x={goal.x - goal.w / 2 - radius}
      y={goal.z - goal.d / 2 - radius}
      width={goal.w + 2 * radius}
      height={goal.d + 2 * radius}
      rx={radius}
      {...stroke}
    />
  )
}
export function RouteMap({
  client,
  f,
  state,
  chunks,
}: {
  client: WorldClient
  f: Frame
  state: Status
  chunks: Chunk[]
}) {
  const [expanded, expand] = useState(false)
  const status = f.field!,
    { start, zh, result, historic } = state
  const [index, setIndex] = useState<number | null>(null)
  const [playing, play] = useState(false)
  const seek = (next: number | null) => {
    play(false)
    setIndex(next)
  }
  const [inspectA, inspect] = useState(false)
  const shown = result && !state.busy ? result : undefined
  const series = shown && (inspectA && shown.baseline ? shown.baseline : shown.candidate)
  const selected = index === null ? undefined : series?.trip.steps[index]
  const pose = selected?.pose ?? series?.trip.final ?? f.pose
  const origin = shown?.start ?? start?.snapshot.body.pose ?? f.pose
  const goal = shown ? shown.mission.goal : start?.targets.find((v) => v.id === state.goal)
  const via = shown ? shown.mission.via : start?.targets.find((v) => v.id === state.via)
  const collision = series?.trip.steps.find((s) => s.collisions)
  const blocked = series?.trip.steps.find((s) => s.reference?.blocked)
  const closest = useMemo(() => {
    if (!goal || !series) return undefined
    let best = { step: 0, point: series.trip.steps[0].pose as Point, distance: Infinity }
    for (const row of series.trip.steps) {
      for (const point of [row.pose, ...row.track.map(([x, z]) => ({ x, z }))]) {
        const distance = distanceTo(point, goal)
        if (distance < best.distance) best = { step: row.step, point, distance }
      }
    }
    return best
  }, [series, goal])
  const arrival = useMemo(() => {
    if (!goal || !series) return undefined
    const radius = tolerance(goal)
    return series.trip.steps.find(
      (s) =>
        distanceTo(s.pose, goal) <= radius || s.track.some(([x, z]) => distanceTo({ x, z }, goal) <= radius),
    )
  }, [goal, series])
  const reference = shown ? (selected?.reference ?? series?.trip.steps[0].reference) : status.reference
  const blockedLabel =
    reference?.blocked &&
    (zh
      ? { start: "车位受限", window: "超出范围", unreachable: "无通路" }
      : { start: "Start blocked", window: "Out of range", unreachable: "No path" })[reference.blocked]
  const actual = shown ? track(shown.candidate) : [origin, ...(f.worldTrace ?? []), pose]
  const other = track(shown?.baseline)
  const options =
    !shown && !historic && !state.busy && !state.live && status.phase === "preview"
      ? (start?.targets.filter((v) => v.kind === "pad" || expanded) ?? [])
      : []
  const points = [
    origin,
    pose,
    ...actual,
    ...other,
    ...(reference?.points ?? []),
    ...(goal ? [goal] : []),
    ...(via ? [via] : []),
    ...options,
  ]
  const xs = points.map((p) => p.x),
    zs = points.map((p) => p.z)
  const lx = Math.min(...xs),
    rx = Math.max(...xs),
    tz = Math.min(...zs),
    bz = Math.max(...zs)
  const wide = expanded || historic
  useEffect(() => {
    if (!playing || !series || !wide || !selected) {
      play(false)
      return
    }
    const timer = window.setTimeout(
      () => {
        const next = selected.step + 1
        if (next === series.trip.steps.length) seek(null)
        else setIndex(next)
      },
      (selected.ticks * 1000) / 60 / 2,
    )
    return () => window.clearTimeout(timer)
  }, [playing, series, selected, wide])
  const h = Math.max(20, (rx - lx + 9) / 1.38, bz - tz + 9),
    w = h * 1.38,
    x = (lx + rx - w) / 2,
    z = (tz + bz - h) / 2
  const scale = h / 26
  const obstacles = shown?.obstacles ?? [
    ...new Map(
      [...(start?.obstacles ?? []), ...chunks.flatMap((c) => c.obstacles)].map((o) => [o.id, o]),
    ).values(),
  ]
  const actors = selected?.actors ?? (series ? series.trip.steps[0].actors : [...f.movers, ...f.temporary])
  const markers = shown ? shown.stations : status.stations
  const title = zh
    ? historic
      ? "历史轨迹"
      : shown
        ? "行驶复盘"
        : "全局参考"
    : historic
      ? "Saved route"
      : shown
        ? "Route review"
        : "Global reference"
  const interval = h > 55 ? 10 : 5
  useEffect(() => {
    seek(null)
    inspect(false)
  }, [shown?.id])
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") expand(false)
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [])
  return (
    <div
      className={"fd-map-wrap" + (wide ? " large" : "") + (historic ? " historic" : "")}
      data-testid="world-map"
    >
      <div className={"fd-map" + (wide && selected ? " replay" : "")}>
        <div className="fd-map-title">
          <Route size={15} />
          <b>{title}</b>
          <strong className={blockedLabel ? "fd-no-path" : ""}>
            {reference?.distance != null ? fmt(reference.distance, 1) + " m" : (blockedLabel ?? "—")}
          </strong>
          {!historic && (
            <button
              title={zh ? "展开或收起地图" : "Expand or shrink map"}
              aria-label="Expand route map"
              onClick={() => expand(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </button>
          )}
        </div>
        <svg
          className="fd-plot"
          viewBox={[x, z, w, h].join(" ")}
          role={options.length ? "group" : "img"}
          aria-label="Reference and actual routes"
        >
          <defs>
            <pattern id="survey-grid" width={interval} height={interval} patternUnits="userSpaceOnUse">
              <path
                d={`M ${interval} 0 H 0 V ${interval}`}
                fill="none"
                stroke="#8ab7ae"
                strokeWidth={0.076 * scale}
                strokeOpacity=".24"
              />
            </pattern>
          </defs>
          <rect x={x} y={z} width={w} height={h} fill="url(#survey-grid)" />
          {[...obstacles.filter((o) => !o.motion && !o.until), ...actors]
            .filter(
              (o) =>
                o.kind !== "arch" &&
                o.x + o.w / 2 > x &&
                o.x - o.w / 2 < x + w &&
                o.z + o.d / 2 > z &&
                o.z - o.d / 2 < z + h,
            )
            .map((o) =>
              o.kind === "pine" ? (
                <circle key={o.id} cx={o.x} cy={o.z} r={o.w / 2} fill="#577467" />
              ) : (
                <rect
                  key={o.id}
                  x={o.x - o.w / 2}
                  y={o.z - o.d / 2}
                  width={o.w}
                  height={o.d}
                  rx={0.14}
                  fill={o.motion || o.until ? "#c97453" : "#43565a"}
                />
              ),
            )}
          {goal?.kind === "pad" &&
            markers.map((p) => (
              <circle
                key={p.id}
                cx={p.x}
                cy={p.z}
                r={1.65}
                fill={"#" + paint[p.color].toString(16).padStart(6, "0")}
                fillOpacity={p.id === goal.id || p.id === via?.id ? 0.35 : 0.11}
                stroke={"#" + paint[p.color].toString(16).padStart(6, "0")}
                strokeWidth={0.13 * scale}
              />
            ))}
          {goal && <Acceptance goal={goal} scale={scale} />}
          {via && (
            <circle
              cx={via.x}
              cy={via.z}
              r={tolerance(via)}
              fill="none"
              stroke="#ffca82"
              strokeWidth={0.2 * scale}
              strokeDasharray=".35 .25"
            />
          )}
          {other.length > 1 && (
            <polyline
              points={coords(other)}
              fill="none"
              stroke="#ffb478"
              opacity={selected ? 0.25 : 1}
              strokeWidth={0.32 * scale}
              strokeLinejoin="round"
            />
          )}
          {actual.length > 1 && (
            <polyline
              points={coords(actual)}
              fill="none"
              stroke="#52ddda"
              opacity={selected ? 0.25 : 1}
              strokeWidth={0.33 * scale}
              strokeLinejoin="round"
            />
          )}
          {selected && series && (
            <polyline
              points={coords([
                origin,
                ...series.trip.steps
                  .slice(0, selected.step)
                  .flatMap((row) => row.track.map(([x, z]) => ({ x, z }))),
              ])}
              fill="none"
              stroke={inspectA ? "#ffb478" : "#52ddda"}
              strokeWidth={0.4 * scale}
              strokeLinejoin="round"
            />
          )}
          {closest && closest.step === selected?.step && (
            <circle
              cx={closest.point.x}
              cy={closest.point.z}
              r={0.65 * scale}
              fill="none"
              stroke="#fdd576"
              strokeWidth={0.18 * scale}
            />
          )}
          {reference?.points.length ? (
            <polyline
              data-testid="global-line"
              points={coords(reference.points)}
              fill="none"
              stroke="#c4fc7a"
              strokeDasharray={0.58 * scale + " " + 0.39 * scale}
              strokeWidth={0.23 * scale}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}
          {dist(pose, origin) > 0.5 && (
            <circle
              cx={origin.x}
              cy={origin.z}
              r={0.48 * scale}
              fill="#fff"
              strokeWidth={0.14 * scale}
              stroke="#111"
            />
          )}
          <g
            transform={`translate(${pose.x} ${pose.z}) scale(${scale}) rotate(${(-pose.yaw * 180) / Math.PI})`}
          >
            <circle r="1.55" fill="#9ff4ef" fillOpacity=".14" />
            <path
              d="M 0 1.35 L -.9 -1 L 0 -.55 L .9 -1 Z"
              stroke="#132727"
              strokeWidth=".18"
              fill="#f6ffff"
            />
          </g>
          <g
            transform={`translate(${x + w - 1.8 * scale} ${z + 2.6 * scale}) scale(${scale})`}
            fill="#d1dad9"
          >
            <path d="M 0 -1.8 L -.5 -.4 L 0 -.72 L .5 -.4Z" />
            <text fontSize="1.25" y="1" textAnchor="middle">
              N
            </text>
          </g>
          <g
            transform={`translate(${x + 1.3 * scale} ${z + h - 1.3 * scale})`}
            stroke="#c3d3d1"
            strokeWidth={0.12 * scale}
          >
            <path d={`M 0 ${-0.43 * scale} V 0 H ${interval} V ${-0.43 * scale}`} />
            <text
              fill="#cfdbd9"
              stroke="none"
              x={interval / 2}
              y={-0.64 * scale}
              textAnchor="middle"
              fontSize={1.2 * scale}
            >
              {interval} m
            </text>
          </g>
          {options.map((v) => {
            const label = targetName(v, zh)
            const select = () => client.plan(v.id)
            const color = v.kind === "pad" ? "#" + paint[v.color].toString(16).padStart(6, "0") : "#d4b484"
            return (
              <g
                role="button"
                key={v.id}
                tabIndex={0}
                className="fd-goal-pick"
                data-testid={"pick-" + v.id}
                aria-pressed={goal?.id === v.id}
                aria-label={(zh ? "选作目标 · " : "Set goal · ") + label}
                onClick={select}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault()
                    ev.stopPropagation()
                    select()
                  }
                }}
              >
                <title>{label}</title>
                <circle cx={v.x} cy={v.z} r={1.16 * scale} fill="transparent" />
                <circle
                  cx={v.x}
                  cy={v.z}
                  r={(v.kind === "pad" ? 0.76 : 0.48) * scale}
                  fill={color}
                  stroke={goal?.id === v.id ? "#dbff9f" : "#ffffffab"}
                  strokeWidth={(goal?.id === v.id ? 0.25 : 0.1) * scale}
                />
              </g>
            )
          })}
        </svg>
        <div className="fd-key">
          <i />
          {zh ? "参考" : "Reference"}
          <i />
          {zh ? "实走" : "Actual"}
          {shown?.baseline && (
            <>
              <i />A
            </>
          )}
          <span>
            {options.length
              ? zh
                ? "点彩色标记选目标"
                : "Pick a marker"
              : zh
                ? "仅评测端"
                : "Evaluator only"}
          </span>
        </div>
        {wide && series && (
          <div className="fd-scrub">
            <div className="fd-row">
              <b>
                {inspectA ? "A" : "B"} · {series.controller.name}
              </b>
              {shown?.baseline && (
                <button
                  onClick={() => {
                    inspect(!inspectA)
                    seek(null)
                  }}
                >
                  {inspectA ? "B" : "A"} <ArrowUpRight />
                </button>
              )}
              <span>
                {index === null ? (zh ? "全程" : "Full route") : `${index + 1} / ${series.trip.steps.length}`}
              </span>
            </div>
            <input
              type="range"
              aria-label="Review decision"
              min={0}
              max={series.trip.steps.length}
              value={index === null ? 0 : index + 1}
              onChange={(e) => seek(+e.target.value ? +e.target.value - 1 : null)}
            />
            <div className="fd-jump">
              <button
                data-testid="play-trial"
                aria-pressed={playing}
                onClick={() => {
                  if (!playing && (index === null || index === series.trip.steps.length - 1)) setIndex(0)
                  play(!playing)
                }}
              >
                {playing ? (zh ? "暂停" : "Pause") : zh ? "播放 2×" : "Play 2×"}
              </button>
              <button onClick={() => seek(0)}>{zh ? "起步" : "Start"}</button>
              {collision && (
                <button onClick={() => seek(collision.step)}>{zh ? "首次接触" : "First contact"}</button>
              )}
              {blocked && (
                <button data-testid="world-first-blocked" onClick={() => seek(blocked.step)}>
                  {zh ? "首次无路线" : "First blocked plan"}
                </button>
              )}
              {arrival && (
                <button data-testid="world-first-arrival" onClick={() => seek(arrival.step)}>
                  {zh ? "首次到达" : "First entry"}
                </button>
              )}
              {closest && (
                <button data-testid="world-closest" onClick={() => seek(closest.step)}>
                  {zh ? "最接近" : "Closest"} {fmt(closest.distance)} m
                </button>
              )}
              <button onClick={() => seek(series.trip.steps.length - 1)}>
                {zh ? "最后一步" : "Final action"}
              </button>
              <button onClick={() => seek(null)}>{zh ? "全程" : "Overview"}</button>
            </div>
            <p>
              {selected
                ? `${selected.weather} · ${selected.event} · ${selected.action.stop ? "STOP" : fmt(selected.action.speed) + " m/s · " + fmt(selected.action.turn) + " rad/s"} · ${fmt(series.predictions[selected.step].ms, 1)} ms`
                : zh
                  ? "拖动查看每步决策前的路线与车位。"
                  : "Drag to inspect each pre-action route and pose."}
            </p>
            {shown && selected && (
              <SavedInputs
                key={shown.id}
                client={client}
                id={shown.id}
                step={selected.step}
                side={series}
                role={series === shown.baseline ? "baseline" : "candidate"}
                zh={zh}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}
function SavedInputs({
  client,
  id,
  step,
  role,
  side,
  zh,
}: {
  client: WorldClient
  id: string
  step: number
  role: Role
  side: RunSide
  zh: boolean
}) {
  const request = useRef<Promise<Record<string, Uint8Array>> | null>(null)
  const [sample, setSample] = useState<Sample>()
  const [error, fail] = useState("")
  const camera = !!(side.predictions[step]?.rgbHash || side.predictions[step]?.depthHash)
  useEffect(() => {
    let live = true
    setSample(undefined)
    fail("")
    if (!camera) return
    const data = (request.current ??= client.file(id, "frames.zip").then(async (b) => {
      const { readCapturedFiles } = await import("./recording")
      return readCapturedFiles(new Uint8Array(await b.arrayBuffer()))
    }))
    void data
      .then(async (files) => (await import("./pixels")).recordedSample(files, role, side, step))
      .then((next) => {
        if (live) setSample(next)
      })
      .catch((e) => {
        if (live) fail(String(e))
      })
    return () => {
      live = false
    }
  }, [id, role, side, step, client, camera])
  if (error) return <p role="alert">{error}</p>
  if (!camera && !side.predictions[step].laser)
    return <p>{zh ? "本步仅使用指令和基础运动信息。" : "Only the instruction and motion were used."}</p>
  if (camera && !sample) return <p>{zh ? "正在核对原始帧…" : "Checking recorded pixels…"}</p>
  return <Inputs sample={camera ? sample : { step, laser: side.predictions[step].laser }} />
}

function PreviewImage({ data, label }: { data: Uint8Array | Uint16Array; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext("2d")
    if (!ctx) return
    const image = ctx.createImageData(160, 96),
      c = image.data
    for (let i = 0; i < 160 * 96; i++) {
      if (data instanceof Uint16Array) {
        const t = data[i] ? Math.pow(1 - Math.min(data[i] / 40000, 1), 2) : 0
        c[i * 4] = t * 160
        c[i * 4 + 1] = t * 245
        c[i * 4 + 2] = t * 205
      } else for (let n = 0; n < 3; n++) c[i * 4 + n] = data[i * 3 + n]
      c[i * 4 + 3] = 255
    }
    ctx.putImageData(image, 0, 0)
  }, [data])
  return (
    <div>
      <canvas ref={ref} width="160" height="96" aria-label={label} />
      <small>{label}</small>
    </div>
  )
}
export function Inputs({ sample }: { sample?: Sample }) {
  if (!sample) return null
  const { rgb, depth, laser } = sample
  return (
    <div className="fd-inputs" data-testid="policy-frames">
      {rgb && <PreviewImage data={rgb} label="RGB" />}
      {depth && <PreviewImage data={depth} label="Depth · 16 bit" />}
      {laser && (
        <div>
          <svg viewBox="-80 -48 160 96" aria-label="LiDAR">
            {[22, 43].map((r) => (
              <circle r={r} stroke="#314b4b" strokeWidth=".7" key={r} fill="none" />
            ))}
            {laser.lidar.map((v, i) => (
              <circle
                key={i}
                r="1.25"
                cx={((-Math.sin(laser.lidar_angles[i]) * v) / laser.lidar_max_m) * 43}
                cy={((-Math.cos(laser.lidar_angles[i]) * v) / laser.lidar_max_m) * 43}
                fill="#c2fa7a"
              />
            ))}
            <path d="M 0 -5 L 3 3 L -3 3 Z" fill="#fff" />
          </svg>
          <small>LiDAR · {laser.lidar.length}</small>
        </div>
      )}
    </div>
  )
}

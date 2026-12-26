import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Download, Pause, Play, RotateCcw } from "lucide-react"
import { buildDepot, palette, type Depot } from "./depot"
import {
  CAMERA,
  STEP,
  RADIUS,
  type Bundle,
  type Episode,
  type Pair,
  type Role,
  type Position,
} from "./protocol"
import { render } from "./camera"
import { actionText, downloadBlob, names, saveInput, wording } from "./view"
import { dist, type Point } from "../core/math"
import { resample, routePoints } from "./score"

const color = { candidate: "#bef36d", baseline: "#69cdf9" }
const coords = (a: Point[]) => a.map((p) => p.x + "," + p.z).join(" ")
const position = (e: Episode, i: number) => e.decisions[i]?.pose ?? e.final
function Arrow({ p, fill }: { p: Position; fill: string }) {
  return (
    <g transform={`translate(${p.x} ${p.z}) rotate(${(-p.yaw * 180) / Math.PI})`}>
      <circle r=".96" fill={fill} opacity=".16" />
      <path d="M0 1.0 L-.68 -.77 0 -.49 .68 -.77Z" fill={fill} stroke="#0e171a" strokeWidth=".13" />
    </g>
  )
}
function RouteMap({ depot, pair, step }: { depot: Depot; pair: Pair; step: number }) {
  const { task: t } = pair
  const lines = useMemo(
    () => [pair.baseline, pair.candidate].map((e) => coords(resample(routePoints(e), 0.22))),
    [pair],
  )
  return (
    <svg viewBox="-15 -15 30 30" className="v-route" role="img" aria-label="Recorded paths and target">
      <defs>
        <pattern id="v-mesh" width="2" height="2" patternUnits="userSpaceOnUse">
          <path d="M 2 0 H0 V2" stroke="#29363c" strokeWidth=".055" fill="none" />
        </pattern>
        <pattern
          id="v-shelf"
          width=".55"
          height=".55"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width=".55" height=".55" fill="#44525b" />
          <path d="M0 0 V.55" strokeWidth=".11" stroke="#7e8b8e" />
        </pattern>
      </defs>
      <rect x="-14" y="-14" width="28" height="28" fill="url(#v-mesh)" />
      {depot.solids.map((s, i) => (
        <rect
          key={i}
          x={s.x - s.w / 2}
          y={s.z - s.d / 2}
          width={s.w}
          height={s.d}
          rx={0.1}
          fill={
            s.color ? `rgb(${palette[s.color].join(",")})` : s.kind === "rack" ? "url(#v-shelf)" : "#415058"
          }
          opacity={s.kind === "gate" ? 0.46 : 1}
        />
      ))}
      {t.gate !== null && (
        <rect
          x={t.gate - 3.1}
          y={-0.8}
          width="6.2"
          height="1.6"
          rx=".16"
          stroke="#e6f3ff"
          strokeDasharray=".33 .18"
          strokeWidth=".1"
          fill="none"
        />
      )}
      <circle cx={t.goal.x} cy={t.goal.z} r={RADIUS} fill="#eaf7ff12" stroke="white" strokeWidth=".12" />
      <circle cx={t.goal.x} cy={t.goal.z} r={0.27} fill="white" />
      <polyline
        points={coords(t.reference)}
        fill="none"
        stroke="#d9e3ea"
        strokeWidth=".11"
        strokeDasharray=".46 .37"
        opacity=".7"
      />
      {(["baseline", "candidate"] as const).map((r, i) => {
        const e = pair[r],
          p = position(e, step)
        const shown = e.decisions
          .slice(0, step)
          .map((d) => d.pose)
          .concat(p)
        return (
          <g key={r}>
            <polyline points={lines[i]} stroke={color[r]} fill="none" strokeWidth=".19" opacity=".38" />
            <polyline
              points={coords(shown)}
              stroke={color[r]}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={r === "baseline" ? 0.3 : 0.19}
              fill="none"
            />
            {e.decisions
              .filter((d) => d.collisions > 0 && d.step < step)
              .map((d) => (
                <circle key={d.step} cx={d.pose.x} cy={d.pose.z} r=".38" fill="#ff826c" />
              ))}
          </g>
        )
      })}
      <circle cx={t.start.x} cy={t.start.z} r=".36" stroke="#c7d4d7" fill="#132126" strokeWidth=".11" />
      <Arrow p={position(pair.baseline, step)} fill={color.baseline} />
      <Arrow p={position(pair.candidate, step)} fill={color.candidate} />
      <path d="M-11.5 11.4v.4h4v-.4" stroke="#9aabb3" strokeWidth=".09" fill="none" />
      <text x="-9.5" y="11.05" fill="#9aabb3" fontSize=".94" textAnchor="middle">
        4 m
      </text>
    </svg>
  )
}

function Feed({
  depot,
  pair,
  role,
  step,
  zh,
  tag,
  first,
}: {
  depot: Depot
  pair: Pair
  role: Role
  step: number
  zh: boolean
  tag: string
  first?: Pair
}) {
  const e = pair[role],
    d = e.decisions[step],
    p = position(e, step),
    ref = useRef<HTMLCanvasElement>(null)
  const t = wording(zh)
  const [depth, showDepth] = useState(false)
  const [error, fail] = useState("")
  useEffect(() => {
    const ctx = ref.current?.getContext("2d")
    if (!ctx) return
    const f = render(depot, p)
    const img = ctx.createImageData(CAMERA.width, CAMERA.height)
    for (let i = 0; i < f.depth.length; i++) {
      if (depth) {
        const n = Math.min(1, f.depth[i] / 24000)
        img.data[4 * i] = Math.max(0, 240 - 380 * n)
        img.data[4 * i + 1] = Math.max(0, 214 - 220 * n)
        img.data[4 * i + 2] = 80 + 120 * n
      } else {
        img.data[4 * i] = f.rgb[3 * i]
        img.data[4 * i + 1] = f.rgb[3 * i + 1]
        img.data[4 * i + 2] = f.rgb[3 * i + 2]
      }
      img.data[4 * i + 3] = 255
    }
    ctx.putImageData(img, 0, 0)
  }, [depot, p, depth])
  return (
    <figure className="v-feed">
      <div className="v-feed-header">
        <b style={{ color: color[role] }}>{tag}</b>
        <span>{zh ? names[e.score.outcome] : e.score.outcome}</span>
        <button
          onClick={() => showDepth(!depth)}
          aria-pressed={depth}
          title={t("Switch RGB / axial depth", "切换彩色图 / 深度图")}
        >
          {depth ? "Depth" : "RGB"}
        </button>
        <button
          disabled={!d}
          title={t("Save this observation", "下载此步输入")}
          aria-label={role + " observation"}
          onClick={() => {
            fail("")
            void saveInput(depot, first ?? pair, e, step, first ? "candidate" : role).catch((e) =>
              fail(e.message),
            )
          }}
        >
          <Download />
        </button>
      </div>
      <canvas width={CAMERA.width} height={CAMERA.height} ref={ref} aria-label={role + " first person"} />
      <figcaption>
        {actionText(d?.action, zh)}
        {d?.sensors && (
          <>
            {" "}
            ·{" "}
            {d.sensors
              .map((k) => (k === "depth_mm" ? "Depth" : k === "lidar" ? "LiDAR" : "RGB"))
              .join(" + ") || t("Motion only", "仅运动信息")}
          </>
        )}
      </figcaption>
      {d?.sensors && !d.sensors.includes(depth ? "depth_mm" : "rgb") && (
        <small>{t("Observer preview only. This channel was off.", "仅供观察，算法未使用此通道。")}</small>
      )}
      {error && <small role="alert">{error}</small>}
    </figure>
  )
}

export function Replay({
  bundle,
  index,
  select,
  zh,
  phrases,
  setPhrases,
}: {
  bundle: Bundle
  index: number
  select: (i: number) => void
  zh: boolean
  phrases: boolean
  setPhrases: (v: boolean) => void
}) {
  const current = bundle.pairs[index],
    t = wording(zh)
  const named = bundle.pairs.find((p) => p.task.seed === current.task.seed && p.task.phrase === "named")
  const relative = bundle.pairs.find((p) => p.task.seed === current.task.seed && p.task.phrase === "relative")
  const pair = useMemo(
    () => (phrases && named && relative ? { ...relative, baseline: named.candidate } : current),
    [current, phrases, named, relative],
  )
  const options = bundle.pairs
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => !phrases || p.task.phrase === "relative")
  const active = options.findIndex(({ p }) => p.task.id === pair.task.id)
  const tag1 = phrases ? t("Named", "点名") : "A",
    tag2 = phrases ? t("Spatial", "空间") : "B"
  const [running, play] = useState(false)
  const [exporting, prepare] = useState(false)
  const [failure, fail] = useState("")
  async function downloadTraces() {
    prepare(true)
    fail("")
    play(false)
    try {
      const { traceZip } = await import("./frames")
      const { data, name } = await traceZip(bundle, index, phrases)
      downloadBlob(new Blob([new Uint8Array(data)], { type: "application/zip" }), name)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      prepare(false)
    }
  }
  const count = Math.max(pair.baseline.decisions.length, pair.candidate.decisions.length)
  const [step, setStep] = useState(0)
  const depot = useMemo(() => buildDepot(pair.task.layout, pair.task.seed), [pair])
  useEffect(() => {
    if (!running) return
    if (step >= count) {
      play(false)
      return
    }
    const id = setTimeout(() => setStep((i) => Math.min(count, i + 1)), 260)
    return () => clearTimeout(id)
  }, [step, count, running])
  function seek(i: number) {
    play(false)
    setStep(i)
  }
  return (
    <article className="v-panel v-replay">
      <div className="v-row">
        <strong>
          {phrases ? t("Wording replay · B", "表达变化回放 · B") : t("Paired replay", "双轨迹回放")}
        </strong>
        <div className="v-control">
          <button
            aria-label="Previous command"
            onClick={() => select(options[(active + options.length - 1) % options.length].i)}
          >
            <ChevronLeft />
          </button>
          <select
            aria-label="Replay command"
            value={options[active].i}
            onChange={(e) => select(+e.target.value)}
          >
            {options.map(({ p, i }, n) => (
              <option key={i} value={i}>
                {n + 1} / {options.length} · {phrases ? p.task.seed : p.task.id} ·{" "}
                {zh ? names[p.task.layout] : p.task.layout}
              </option>
            ))}
          </select>
          <button aria-label="Next command" onClick={() => select(options[(active + 1) % options.length].i)}>
            <ChevronRight />
          </button>
        </div>
      </div>
      {bundle.suite === "wording" && (
        <div className="v-tabs">
          <button
            aria-pressed={!phrases}
            onClick={() => {
              seek(0)
              setPhrases(false)
            }}
          >
            {t("Compare A and B", "对比 A 和 B")}
          </button>
          <button
            aria-pressed={phrases}
            onClick={() => {
              seek(0)
              setPhrases(true)
            }}
          >
            {t("Same B, different wording", "同一算法 B，换种说法")}
          </button>
        </div>
      )}
      {phrases && (
        <div className="v-quote">
          <b className="v-a">{tag1}</b> “{named?.task.instruction}”
        </div>
      )}
      <div className="v-quote">
        {phrases && <b className="v-b">{tag2}</b>} “{pair.task.instruction}”
      </div>
      <div className="v-tracks">
        <div className="v-map">
          <RouteMap depot={depot} pair={pair} step={step} />
          <div className="v-key">
            <span className="v-a">{tag1}</span>
            <span className="v-b">{tag2}</span>
            <span>┄ {t("Reference", "参考路线")}</span>
            <span>◎ {t("Goal", "目标区")}</span>
          </div>
        </div>
        <div className="v-feeds">
          <Feed
            depot={depot}
            pair={pair}
            role="baseline"
            step={step}
            zh={zh}
            tag={tag1}
            first={phrases ? named : undefined}
          />
          <Feed depot={depot} pair={pair} role="candidate" step={step} zh={zh} tag={tag2} />
        </div>
      </div>
      <div className="v-scrub">
        <button
          aria-label={running ? "Pause replay" : "Play replay"}
          className="v-play"
          onClick={() => {
            if (step === count) setStep(0)
            play(!running)
          }}
        >
          {running ? <Pause /> : <Play />}
        </button>
        <button aria-label="Rewind" onClick={() => seek(0)}>
          <RotateCcw />
        </button>
        <input
          type="range"
          aria-label="Replay decision"
          min={0}
          max={count}
          value={step}
          onChange={(e) => seek(+e.target.value)}
        />
        <span>
          {step} / {count}
        </span>
      </div>
      <small>
        {pair.task.shortest > dist(pair.task.start, pair.task.goal) + 1e-6
          ? t("Detour required", "需要绕行")
          : t("Direct path clear", "可直达")}{" "}
        · {t("Shortest path", "最短路")} {pair.task.shortest.toFixed(2)} m ·{" "}
        {t("Moves last " + STEP + " s. Final frames include braking.", "每步移动 0.5 秒，结束帧含制动。")}{" "}
        {t("Select RGB for depth.", "点 RGB 切换深度。")}
      </small>
      <div className="v-trace-stats">
        <div>
          <span>{t("Final error", "终点误差")}</span>
          <span>{t("Closest", "最近距离")}</span>
          <span>{t("Travel", "路程")}</span>
          <span>{t("Contacts", "碰撞")}</span>
        </div>
        {[pair.baseline, pair.candidate].map(({ score: s }, i) => (
          <div key={i}>
            <b className={i ? "v-b" : "v-a"}>{i ? tag2 : tag1}</b>
            <span>{s.error.toFixed(2)} m</span>
            <span>{s.closest.toFixed(2)} m</span>
            <span>{s.path.toFixed(2)} m</span>
            <span>{s.contacts}</span>
          </div>
        ))}
      </div>
      <div className="v-trace-save">
        <small>
          {t(
            "Each decision includes the requested inputs and the resulting action.",
            "每步记录算法所需的输入和对应动作。",
          )}
        </small>
        <button
          className="v-outline"
          disabled={exporting}
          aria-label="Download paired RGB-D"
          onClick={downloadTraces}
        >
          <Download />
          {exporting
            ? t("Checking frames…", "正在核对图像…")
            : bundle.agents.candidate.sensors
              ? t("Policy inputs · ZIP", "导出算法输入 · ZIP")
              : t("RGB-D pair · ZIP", "导出本组数据 · ZIP")}
        </button>
      </div>
      {failure && <small role="alert">{failure}</small>}
    </article>
  )
}

import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronDown, ChevronUp, Map as MapIcon, Maximize2, Minimize2, Minus, Plus } from "lucide-react"
import type { Frame, MapFrame, Request } from "../workers/frames"
import type { Chunk } from "../world/generate"
import { type Point } from "../core/math"
import { fmt } from "./format"
import type { LivePlan } from "../field/live-plan"

// Rasterize only when a new crop arrives, then pan the small bitmap at
// display rate. Never paint an observation bit as a traversable route.
function renderHistory(history: NonNullable<MapFrame["history"]>) {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 13 * 32
  const ctx = canvas.getContext("2d")!
  const image = ctx.createImageData(canvas.width, canvas.height)
  for (const { x, z, bits } of history.tiles) {
    for (let j = 0; j < 32; j++) {
      const row = bits[j]
      if (!row) continue
      for (let i = 0; i < 32; i++) {
        if (!(row & (1 << i))) continue
        const seen = !!(bits[j + 32] & (1 << i))
        const offset = ((z + j) * canvas.width + x + i) * 4
        image.data[offset] = seen ? 116 : 52
        image.data[offset + 1] = seen ? 207 : 94
        image.data[offset + 2] = seen ? 186 : 102
        image.data[offset + 3] = 255
      }
    }
  }
  ctx.putImageData(image, 0, 0)
  return canvas
}

function mapDraw(
  canvas: HTMLCanvasElement,
  f: Frame,
  m: MapFrame,
  chunks: Chunk[],
  truth: boolean,
  scale: number,
  archive: HTMLCanvasElement | null,
) {
  const ctx = canvas.getContext("2d")!
  const box = canvas.getBoundingClientRect(),
    w = box.width,
    h = box.height,
    dpr = Math.min(2, devicePixelRatio || 1)
  canvas.width = w * dpr
  canvas.height = h * dpr
  ctx.scale(dpr, dpr)
  ctx.fillStyle = "#11191d"
  ctx.fillRect(0, 0, w, h)
  const focus = truth ? f.pose : f.obs.pose
  const from = (p: Point) => [(p.x - focus.x) * scale + w / 2, (p.z - focus.z) * scale + h / 2] as const
  const colors = ["", "#354447", "#c4d4d3", "#e3b158", "#ff7261", "#71dbc0", "#536553"]
  if (archive && m.history) {
    const { x, z, disk } = m.history
    const origin = from({ x: x - 0.5, z: z - 0.5 })
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(archive, ...origin, archive.width * scale, archive.height * scale)
    if (disk) {
      ctx.beginPath()
      ctx.arc(...from(disk), 4 * scale, 0, 2 * Math.PI)
      ctx.fillStyle = "#ffc26922"
      ctx.fill()
      ctx.strokeStyle = "#ffc269"
      ctx.lineWidth = 1.4
      ctx.stroke()
    }
  } else if (!truth) {
    const a = m.values
    for (let i = 0; i < a.length; i += 3) {
      const [x, y] = from({ x: a[i], z: a[i + 1] })
      ctx.fillStyle = colors[a[i + 2]]
      ctx.fillRect(x - scale * 0.5, y - scale * 0.5, scale + 0.35, scale + 0.35)
    }
  } else {
    ctx.fillStyle = "#29383b"
    for (const c of chunks) {
      const [x, y] = from({ x: c.i * 32 - 16, z: c.j * 32 - 16 })
      ctx.fillRect(x, y, scale * 32, scale * 32)
    }
    for (const b of [
      ...chunks.flatMap((c) => c.obstacles.filter((o) => !o.motion)),
      ...f.movers,
      ...f.temporary.filter((o) => !o.motion),
    ]) {
      const [x, y] = from(b)
      ctx.fillStyle = b.motion ? "#f6b957" : "#e2d9c9"
      ctx.fillRect(
        x - (b.w * scale) / 2,
        y - (b.d * scale) / 2,
        Math.max(3, b.w * scale),
        Math.max(3, b.d * scale),
      )
    }
  }
  ctx.strokeStyle = "#08111455"
  ctx.lineWidth = 0.8
  for (
    let x = w / 2 - ((focus.x * scale) % (scale * 5)) - Math.ceil(w / (10 * scale)) * 5 * scale;
    x < w;
    x += scale * 5
  ) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()
  }
  for (
    let y = h / 2 - ((focus.z * scale) % (scale * 5)) - Math.ceil(h / (10 * scale)) * 5 * scale;
    y < h;
    y += scale * 5
  ) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }
  const line = (path: Point[], color: string, width: number) => {
    ctx.beginPath()
    ctx.strokeStyle = color
    ctx.lineWidth = width
    path.forEach((p, i) => (i ? ctx.lineTo(...from(p)) : ctx.moveTo(...from(p))))
    ctx.stroke()
  }
  line(truth ? m.trace : m.belief, "#8fa7ff", 1.9)
  ctx.setLineDash([4, 3])
  line([focus, ...f.path], "#c3fc75", 2.2)
  ctx.setLineDash([])
  for (const p of truth ? m.failures : m.estimates) {
    const [x, y] = from(p)
    ctx.strokeStyle = "#ff8c6d"
    ctx.lineWidth = 1.9
    ctx.beginPath()
    ctx.moveTo(x - 2, y - 2)
    ctx.lineTo(x + 2, y + 2)
    ctx.moveTo(x + 2, y - 2)
    ctx.lineTo(x - 2, y + 2)
    ctx.stroke()
  }
  if (f.goal) {
    const [x, y] = from(f.goal)
    ctx.fillStyle = "#c4f96f"
    ctx.strokeStyle = "#c4f96f"
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(x, y, 5, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x, y, 2, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.save()
  ctx.translate(w / 2, h / 2)
  ctx.rotate(-focus.yaw)
  ctx.fillStyle = "#c4ff6533"
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.arc(0, 0, scale * 5, 0.98, 2.16)
  ctx.fill()
  ctx.fillStyle = "#c1ff6c"
  ctx.strokeStyle = "#111a1b"
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.moveTo(0, 9)
  ctx.lineTo(-6, -6)
  ctx.lineTo(0, -3)
  ctx.lineTo(6, -6)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()
  ctx.fillStyle = "#dae2df"
  ctx.font = "10px monospace"
  ctx.fillText("N", 13, 16)
  ctx.fillRect(15, 20, 1, 9)
  const bar = archive ? 10 : 5
  ctx.fillRect(12, h - 10, scale * bar, 1.5)
  ctx.fillText(bar + " m", 12, h - 14)
}
export function MapPanel({
  f,
  map,
  chunks,
  send,
  pick,
  draft,
}: {
  f: Frame
  map?: MapFrame
  chunks: Chunk[]
  send: (r: Request) => void
  pick?: (p: Point) => void
  draft?: LivePlan
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [startWithHistory] = useState(() => new URLSearchParams(location.search).get("map") === "history")
  const [layer, setLayer] = useState<"belief" | "history" | "truth">(startWithHistory ? "history" : "belief"),
    [fold, setFold] = useState(false),
    [large, setLarge] = useState(startWithHistory)
  const [zoom, setZoom] = useState(1)
  const selecting = !!pick
  const truth = selecting || layer === "truth",
    history = !selecting && large && layer === "history"
  useEffect(() => {
    if (selecting) {
      setFold(false)
      setLayer("truth")
    }
  }, [selecting])
  const scale = (history ? 4 : large ? 9 : 5.45) * zoom
  const archive = useMemo(() => (history && map?.history ? renderHistory(map.history) : null), [map, history])
  const disk = map?.history?.disk
  useEffect(() => {
    if (!history) return
    send({ type: "showHistory", enabled: true })
    return () => send({ type: "showHistory", enabled: false })
  }, [history, send])
  useEffect(() => {
    if (!ref.current || !map) return
    const preview = f.paused && draft?.at === Math.round(f.t * 60) ? draft : undefined
    mapDraw(
      ref.current,
      preview ? { ...f, goal: preview.goal, path: preview.reference?.points ?? [] } : f,
      map,
      chunks,
      truth,
      scale,
      archive,
    )
  }, [f, map, chunks, truth, fold, large, scale, archive, history, draft])
  return (
    <section className={"map panel " + (large ? "enlarged " : "") + (fold ? "folded" : "")}>
      <div className="cap">
        <MapIcon />
        <h2>{history ? "Coverage history" : "Local map"}</h2>
        {!fold && (
          <button title={large ? "Shrink map" : "Expand map"} onClick={() => setLarge(!large)}>
            {large ? <Minimize2 /> : <Maximize2 />}
          </button>
        )}
        <button
          title={fold ? "Show map" : "Collapse map"}
          onClick={() => {
            setFold(!fold)
            setLarge(false)
          }}
        >
          {fold ? <ChevronUp /> : <ChevronDown />}
        </button>
      </div>
      {!fold && (
        <>
          <div className="mapbox">
            <canvas
              ref={ref}
              aria-busy={history && !archive}
              className={pick ? "pick-floor" : ""}
              onClick={(e) => {
                if (!pick) return
                const r = e.currentTarget.getBoundingClientRect()
                pick({
                  x: f.pose.x + (e.clientX - r.left - r.width / 2) / scale,
                  z: f.pose.z + (e.clientY - r.top - r.height / 2) / scale,
                })
                setLarge(false)
              }}
              aria-label={truth ? "Ground truth map" : history ? "Coverage history map" : "Robot belief map"}
            />
            <div className="zoom">
              <button title="Zoom in" disabled={zoom >= 2} onClick={() => setZoom((v) => v + 0.25)}>
                <Plus />
              </button>
              <button title="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom((v) => v - 0.25)}>
                <Minus />
              </button>
            </div>
          </div>
          <div className="switch">
            <button
              className={!truth && !history ? "active" : ""}
              title="Robot belief map"
              onClick={() => setLayer("belief")}
            >
              Robot belief
            </button>
            {large && (
              <button
                className={history ? "active" : ""}
                title="Retained observations and wheel visits"
                onClick={() => setLayer("history")}
              >
                History
              </button>
            )}
            <button
              className={truth ? "active" : ""}
              title="Ground truth map"
              onClick={() => setLayer("truth")}
            >
              Ground truth
            </button>
          </div>
          {history && (
            <div className="legend" aria-label="Coverage key">
              {["Observed", "Visited", "Track", "4 m goal radius", "Route", "Failure"].map((v, i) => (
                <span key={v}>
                  <i
                    style={{
                      background: ["#345e66", "#74cfba", "#8fa7ff", "#ffc269", "#c3fc75", "#ff8c6d"][i],
                    }}
                  />
                  {v}
                </span>
              ))}
              <small>
                {disk ? disk.unseen + " unseen of " + disk.local + " local gaps near goal" : "No active goal"}{" "}
                · {f.config.archiveGain ? "History used for scoring" : "Local scoring"}
              </small>
            </div>
          )}
          {large && !history && (
            <div className="legend">
              {["Route", "Track", "Frontier", "Occupied", "Risk", "Failure"].map((v, i) => (
                <span key={v}>
                  <i
                    style={{
                      background: ["#c3fc75", "#8fa7ff", "#71dbc0", "#c4d4d3", "#e3b158", "#ff8c6d"][i],
                    }}
                  />
                  {v}
                </span>
              ))}
              <small>
                {truth ? "Simulator geometry · debug only" : "Sensor-derived occupancy"} · x{" "}
                {fmt(focusX(f, truth))} / z {fmt(truth ? f.pose.z : f.obs.pose.z)} m
              </small>
            </div>
          )}
        </>
      )}
    </section>
  )
}
const focusX = (f: Frame, truth: boolean) => (truth ? f.pose.x : f.obs.pose.x)

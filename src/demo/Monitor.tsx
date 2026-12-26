import { useEffect, useRef, useState } from "react"
import { Camera, Clock3, Crosshair, Gauge, Route, ShieldAlert } from "lucide-react"
import { CAMERA } from "../vln/protocol"
import { PAD_RADIUS } from "../field/types"
import type { ImagePair, ViewState } from "./session"

export function Monitor({ image, zh }: { image: ImagePair; zh: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [depth, setDepth] = useState(false)
  useEffect(() => {
    const ctx = canvas.current!.getContext("2d")
    if (!ctx) return
    const pixels = ctx.createImageData(image.width, image.height)
    const dst = pixels.data
    for (let i = 0; i < image.depth.length; i++) {
      if (depth) {
        // A brighter pixel is closer. Zero is an invalid reading.
        const d = image.depth[i]
        const v = d ? Math.max(0, 1 - d / 1000 / CAMERA.max_depth_m) : 0
        dst[4 * i] = v ** 3 * 255
        dst[4 * i + 1] = v * 238
        dst[4 * i + 2] = Math.sqrt(v) * 255
      } else {
        for (let c = 0; c < 3; c++) dst[4 * i + c] = image.rgb[3 * i + c]
      }
      dst[4 * i + 3] = 255
    }
    ctx.putImageData(pixels, 0, 0)
  }, [image, depth])
  return (
    <div className="monitor glass">
      <div>
        <Camera size={15} />
        <span>{zh ? "车载相机" : "Rover camera"}</span>
      </div>
      <canvas
        ref={canvas}
        width={image.width}
        height={image.height}
        aria-label={
          depth
            ? zh
              ? "深度图，越亮越近"
              : "Depth frame, brighter is closer"
            : zh
              ? "算法收到的彩色图像"
              : "Policy RGB frame"
        }
      />
      <div className="sensor-tabs">
        <button aria-pressed={!depth} onClick={() => setDepth(false)}>
          RGB
        </button>
        <button
          aria-pressed={depth}
          onClick={() => setDepth(true)}
          title={zh ? "越亮越近" : "Brighter is closer"}
        >
          {zh ? "深度" : "Depth"}
        </button>
      </div>
    </div>
  )
}

export function Telemetry({ view, zh, spl }: { view: ViewState; zh: boolean; spl?: number | null }) {
  const { status: s, mode, speed } = view
  const running = mode === "running" || mode === "paused"
  const autonomous = running || mode === "finished" || mode === "limit" || (mode === "rollover" && s.ended)
  const rows = [
    spl != null
      ? { Icon: Gauge, label: "SPL", num: spl.toFixed(2), unit: "" }
      : { Icon: Gauge, label: zh ? "车速" : "Speed", num: speed.toFixed(2), unit: "m/s" },
    { Icon: Route, label: zh ? "行驶" : "Travel", num: s.travel.toFixed(1), unit: "m" },
    ...(autonomous
      ? [
          {
            Icon: Crosshair,
            label: running ? (zh ? "距目标" : "To goal") : zh ? "停车误差" : "Goal error",
            num: s.error?.toFixed(2) ?? "—",
            unit: "m",
          },
        ]
      : []),
    { Icon: ShieldAlert, label: zh ? "碰撞" : "Contacts", num: String(s.collisions), unit: "" },
    ...(autonomous
      ? [{ Icon: Clock3, label: zh ? "仿真用时" : "Sim time", num: s.elapsed.toFixed(1), unit: "s" }]
      : []),
  ]
  return (
    <div
      className="telemetry glass"
      aria-label={zh ? "行驶数据" : "Telemetry"}
      data-distance={s.travel.toFixed(3)}
      data-contacts={s.collisions}
      data-time={s.elapsed}
      data-error={s.error?.toFixed(3)}
    >
      {rows.map(({ Icon, label, num, unit }) => (
        <div
          key={label}
          title={
            Icon === Crosshair
              ? (zh ? "车身中心到目标中心的距离，停车半径为 " : "Rover center to goal center. Stop within ") +
                PAD_RADIUS +
                " m"
              : label === "SPL"
                ? zh
                  ? "路径效率。到达时为参考距离与实际里程之比，最高为 1，失败为 0。"
                  : "Success weighted by path length. Up to 1 on success, 0 on a miss."
                : undefined
          }
        >
          <span>
            <Icon size={14} />
            {label}
          </span>
          <b>
            {num}
            <small>{unit}</small>
          </b>
        </div>
      ))}
    </div>
  )
}

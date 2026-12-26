import type { Frame } from "../workers/frames"
import { deg, fmt } from "./format"
export function Sensors({ f, onCapture }: { f: Frame; onCapture: (cloud: boolean) => void }) {
  const o = f.obs
  return (
    <div className="sensor">
      <div className="feed">
        <div id="feed-rgb" />
        <span>RGB · visual only</span>
      </div>
      <div className="feed">
        <div id="feed-depth" />
        <span>Depth · 0–30 m · visual only</span>
      </div>
      <div className="scan">
        <svg viewBox="-64 -64 128 128">
          {[20, 40, 58].map((r) => (
            <circle cx={0} cy={0} r={r} stroke="#7bb69755" key={r} fill="none" />
          ))}
          {o.scan.map((b) => (
            <line
              key={b.bearing}
              x1="0"
              y1="0"
              x2={((-Math.sin(b.bearing) * b.range) / o.range) * 58}
              y2={((-Math.cos(b.bearing) * b.range) / o.range) * 58}
              stroke={b.hit ? "#c4fb7d" : "#74c6a755"}
              strokeWidth=".8"
            />
          ))}
          <path d="M0-6L4 3L-4 3Z" fill="#f5ffef" />
        </svg>
        <div>
          <b>LiDAR · {o.scan.length} rays</b>
          <span>Range {fmt(o.range)} m</span>
          <span>
            {f.config.localization} pose · steer {deg(f.wheels[0].steering ?? 0)}
          </span>
          <span>Encoder Δ {fmt(o.travel, 3)} m</span>
          <span>IMU {fmt(o.omega.y, 2)} rad/s</span>
          <span>
            Grade {deg(o.surface.slope)} · μ {fmt(o.surface.mu, 2)}
          </span>
          <span className="captureGroup">
            <button onClick={() => onCapture(false)} className="capture">
              Save RGB-D
            </button>
            <button
              onClick={() => onCapture(true)}
              className="capture"
              title="Export a colored point cloud in simulator coordinates"
              aria-label="Save PLY"
            >
              PLY
            </button>
          </span>
        </div>
      </div>
    </div>
  )
}

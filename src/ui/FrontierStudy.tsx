import { useState } from "react"
import { Download } from "lucide-react"
import { csv } from "../experiments/export"
import { fmt, download } from "./format"
import records from "../../experiments/evidence/frontiers.json"
import desert from "../../experiments/evidence/desert-pair.json"
import "./frontiers.css"

const metrics = [
  { name: "Observed area", unit: " m²", digits: 0 },
  { name: "Travel", unit: " m", digits: 1 },
  { name: "Contacts", unit: "", digits: 0 },
  { name: "Arrivals", unit: "", digits: 0 },
]
const colors = ["#78cedd", "#bef677"]
const labels = ["Local", "History"]
const runs = [...records.episodes, ...desert.episodes]
const pairs = runs
  .filter((e) => !e.row.archiveGain)
  .map((e) => [e, runs.find((other) => other.row.archiveGain && other.row.seed === e.row.seed)!])
const wins = pairs.filter(([a, b]) => !a.row.base && b.row.area > a.row.area).length
const fieldPairs = pairs.filter(([a]) => !a.row.base).length

// Both branches use a common, zero-based time and value scale. Each trace
// stores differences from its own initial state. No extrapolated points.
export default function FrontierStudy() {
  const [index, select] = useState(0),
    [metric, choose] = useState(0),
    [at, seek] = useState<number | null>(null)
  const pair = pairs[index],
    r = pair[0].row,
    recorded = r.base > 0
  const lines = pair.map((e) => [[0, 0, 0, 0, 0], ...e.trace])
  const last = lines[0].length - 1,
    t = at ?? last
  const active = metrics[metric]
  const values = lines.map((line) => line.map((row) => row[metric + 1]))
  const peak = Math.max(...values[0], ...values[1], 1)
  const x = (i: number) => 10 + (740 * i) / last
  const y = (v: number) => 146 - (130 * v) / peak
  const exportTraces = () =>
    download(
      csv(
        pair.flatMap(({ row, trace }) =>
          trace.map(([seconds, area, distance, contacts, goals]) => ({
            seed: row.seed,
            biome: row.biome,
            initialSeconds: row.base,
            archiveGain: row.archiveGain,
            seconds,
            area,
            distance,
            contacts,
            goals,
          })),
        ),
      ),
      "evoterra-" + r.seed + "-frontiers.csv",
    )
  return (
    <section className="frontierStudy" aria-label="Recorded frontier comparison">
      <div className="frontierTop">
        <div>
          <span>Recorded comparison · D* Lite</span>
          <h3>Does checking past observations help?</h3>
        </div>
        <select
          aria-label="Frontier comparison scene"
          value={index}
          onChange={(e) => {
            select(+e.target.value)
            seek(null)
          }}
        >
          {pairs.map(([a], i) => (
            <option key={a.row.seed} value={i}>
              {a.row.base ? "Recorded stall" : a.row.biome} · {a.row.seed}
            </option>
          ))}
        </select>
      </div>
      <p>
        {recorded
          ? "Two continuations from one desert snapshot at 23:25:00. Learning and events stay on. This case informed the change. Rebuilding caches can alter the original drive."
          : "Two 30-minute drives start from the same scene with a fixed driver and no scheduled events. Only the frontier score changes."}
      </p>
      <div className="frontierPlot">
        <div className="frontierControls">
          {metrics.map((m, i) => (
            <button key={m.name} aria-pressed={i === metric} onClick={() => choose(i)}>
              {m.name}
            </button>
          ))}
        </div>
        <div className="frontierNumbers">
          {values.map((v, i) => (
            <div key={i} style={{ color: colors[i] }}>
              <i />
              {labels[i]}{" "}
              <b>
                {fmt(v[t], active.digits)}
                {active.unit}
              </b>
            </div>
          ))}
          <span>
            Scale 0–{fmt(peak, active.digits)}
            {active.unit}
          </span>
        </div>
        <svg
          viewBox="0 0 760 158"
          preserveAspectRatio="none"
          role="img"
          aria-label={active.name + " at 10 second intervals, local compared with history"}
          onPointerMove={(e) => {
            const b = e.currentTarget.getBoundingClientRect()
            const v = (((e.clientX - b.left) / b.width) * 760 - 10) / 740
            seek(Math.min(last, Math.max(0, Math.round(v * last))))
          }}
        >
          {[16, 48.5, 81, 113.5, 146].map((h) => (
            <path key={h} d={"M10 " + h + "h740"} stroke="#344346" strokeDasharray="4 5" />
          ))}
          {values.map((v, i) => (
            <polyline
              key={i}
              fill="none"
              strokeWidth={i ? 2.4 : 3}
              stroke={colors[i]}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              strokeDasharray={i ? undefined : "6 3"}
              points={v.map((a, j) => x(j) + "," + y(a)).join(" ")}
            />
          ))}
          <path d={"M" + x(t) + " 6V149"} stroke="#cedadb" strokeDasharray="3 3" />
          {values.map((v, i) => (
            <circle
              key={i}
              cx={x(t)}
              cy={y(v[t])}
              r={i ? 3.8 : 5.4}
              stroke="#11181b"
              strokeWidth="1.5"
              fill={colors[i]}
            />
          ))}
        </svg>
        <div className="frontierTime">
          <time>0 s</time>
          <input
            type="range"
            min={0}
            max={last}
            step={1}
            value={t}
            aria-label="Frontier elapsed time"
            aria-valuetext={lines[0][t][0] + " seconds"}
            onChange={(e) => seek(+e.target.value)}
          />
          <button onClick={() => seek(null)} title="Jump to final reading">
            {fmt(lines[0][t][0], 0)} / {fmt(r.duration, 0)} s
          </button>
        </div>
      </div>
      <div className="frontierSummary">
        <table>
          <thead>
            <tr>
              <th>Full run</th>
              <th>Area (m²)</th>
              <th>Contacts / 100 m</th>
              <th>Longest stall</th>
              <th>Empty targets</th>
            </tr>
          </thead>
          <tbody>
            {pair.map(({ row: a }, i) => (
              <tr key={i}>
                <td style={{ color: colors[i] }}>{labels[i]}</td>
                <td>{fmt(a.area, 0)}</td>
                <td>{fmt(a.per100m, 2)}</td>
                <td>{fmt(a.longestFlatSeconds, 1)} s</td>
                <td>
                  {a.empty} / {a.selected}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Local credits gaps in the working map. History excludes previously observed cells. Empty targets have
        no unseen cells within 4 m at selection. The longest stall is the longest interval without new area.
      </p>
      <div className="frontierFoot">
        {recorded ? (
          <div>
            <a href="?case=desert&gain=local&pause&map=history" target="_blank" rel="noopener">
              Drive local ↗
            </a>
            <a href="?case=desert&gain=archive&pause&map=history" target="_blank" rel="noopener">
              Drive with history ↗
            </a>
          </div>
        ) : (
          <span>
            History mapped more area in{" "}
            <b>
              {wins} of {fieldPairs}
            </b>{" "}
            worlds. Contacts per 100 m rose from {fmt(records.groups[0].per100m, 2)} to{" "}
            {fmt(records.groups[1].per100m, 2)} overall.
          </span>
        )}
        <button onClick={exportTraces}>
          <Download />
          Paired CSV
        </button>
      </div>
    </section>
  )
}

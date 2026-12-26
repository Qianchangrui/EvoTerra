import { useRef, useState } from "react"
import { Upload, RotateCcw } from "lucide-react"
import {
  aggregate,
  algorithms,
  measures,
  modeLabels,
  readComparison,
  type Measure,
} from "../experiments/comparison"
import { heldOut, modes, type Mode } from "../experiments/protocol"
import recorded from "../../experiments/evidence/paired.json"
import { fmt } from "./format"

const reference = readComparison(recorded)
export function ComparisonView() {
  const file = useRef<HTMLInputElement>(null)
  const [report, setReport] = useState(reference)
  const [name, label] = useState("Bundled benchmark")
  const [error, warn] = useState("")
  const [measure, select] = useState<Measure>("area")
  const [mode, choose] = useState<Mode>("A")
  const summary = modes.map((m) =>
    algorithms.map((p) =>
      aggregate(
        report.rows.filter((r) => r.planner === p && r.mode === m),
        measure,
      ),
    ),
  )
  const max = Math.max(0.001, ...summary.flat().map((n) => n ?? 0))
  return (
    <section className="paired" aria-label="Recorded benchmark">
      <div className="actions">
        <h3>{name}</h3>
        <button onClick={() => file.current?.click()}>
          <Upload /> Load results
        </button>
        {report !== reference && (
          <button
            onClick={() => {
              setReport(reference)
              label("Bundled benchmark")
              warn("")
            }}
          >
            <RotateCcw /> Use bundled data
          </button>
        )}
        <input
          type="file"
          accept=".json,application/json"
          hidden
          ref={file}
          aria-label="Benchmark results file"
          onChange={async (e) => {
            const data = e.target.files?.[0]
            e.target.value = ""
            if (!data) return
            try {
              if (data.size > 5_000_000) throw Error("Expected a benchmark under 5 MB.")
              const result = readComparison(JSON.parse(await data.text()))
              setReport(result)
              label(data.name)
              warn("")
            } catch (err) {
              warn(err instanceof Error ? err.message : "Invalid benchmark file.")
            }
          }}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      <p>
        Recorded runs · {report.rows.length} frozen evaluations across {heldOut.length} held-out seeds ·{" "}
        {report.trainSeconds} s per training scene · {report.testSeconds} s per test. The live drive is
        excluded.
      </p>
      <div className="pairToolbar">
        <select
          aria-label="Benchmark metric"
          value={measure}
          onChange={(e) => select(e.target.value as Measure)}
        >
          {Object.entries(measures).map(([k, v]) => (
            <option value={k} key={k}>
              {v}
            </option>
          ))}
        </select>
        <span>
          <i />
          A*
        </span>
        <span>
          <i />
          D* Lite
        </span>
      </div>
      <div className="pairPlot">
        {modes.map((m, i) => (
          <button key={m} aria-pressed={mode === m} onClick={() => choose(m)}>
            <strong>
              {m} · {modeLabels[m]}
            </strong>
            {algorithms.map((p, j) => (
              <span key={p}>
                <span className="bar">
                  <i style={{ width: (100 * (summary[i][j] ?? 0)) / max + "%" }} />
                </span>
                <b>{fmt(summary[i][j], 2)}</b>
              </span>
            ))}
          </button>
        ))}
      </div>
      <h3>
        Mode {mode} by seed · {measures[measure]}
      </h3>
      <table>
        <thead>
          <tr>
            <th>Seed</th>
            <th>World</th>
            <th>A*</th>
            <th>D* Lite</th>
            <th>D* Lite − A*</th>
          </tr>
        </thead>
        <tbody>
          {heldOut.map((scene) => {
            const [a, b] = algorithms.map((p) =>
              aggregate(
                report.rows.filter((r) => r.planner === p && r.mode === mode && r.seed === scene.seed),
                measure,
              ),
            )
            return (
              <tr key={scene.seed}>
                <td>{scene.seed}</td>
                <td>{scene.biome}</td>
                <td>{fmt(a, 2)}</td>
                <td>{fmt(b, 2)}</td>
                <td>{fmt(a == null || b == null ? null : b - a, 2)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p>
        Choose a mode to inspect its four paired results. Area and distance use scene means. Rates pool their
        denominators. Latency is weighted by calls. A dash means no eligible observations. Use{" "}
        <code>npm run benchmark</code> to generate a new results.json.
      </p>
    </section>
  )
}

import { useState } from "react"
import { ArrowUpRight, Download } from "lucide-react"
import evidence from "../../experiments/evidence/probes.json"
import { download, fmt } from "./format"
import "./passages.css"

const branches = evidence.narrow
type Sweep = (typeof branches)[number]["generated"]["trapped"]
type Cell = Sweep["cells"][number]

function category(cell: Cell) {
  if (cell.gaps.length < 2) return "absent"
  return cell.gaps.filter((g) => g < 3.9).length >= 2 ? "tight" : "wide"
}
function describe(cell: Cell) {
  if (cell.gaps.length < 2) return cell.challenge === "Narrow" ? "Incomplete walls" : cell.challenge
  return fmt(cell.gaps[0], 2) + " m · " + cell.gaps.length + " pairs"
}

// Orthographic cross-check from the fixture dimensions. The reverse distance
// is reported separately because the probe records Δz, not the full end pose.
function Enclosure({ width }: { width: number }) {
  return (
    <svg
      className="enclosure"
      viewBox="-2.9 -2 5.8 5.85"
      role="img"
      aria-label={"Initial passage width " + fmt(width, 3) + " metres"}
    >
      <rect x="-1.95" y="-1.7" width="3.9" height=".54" fill="#647880" />
      {[-1, 1].map((s) => (
        <rect key={s} x={s * (width / 2 + 0.21) - 0.21} y="-1.16" width=".42" height="4.66" fill="#8ca2a7" />
      ))}
      <path d={"M" + -width / 2 + " -.61h" + width} stroke="#bcf56f" strokeWidth=".039" />
      {[-1, 1].map((s) => (
        <path key={s} d={"M" + (width * s) / 2 + " -.61l" + -s * 0.17 + " -.115v.23Z"} fill="#bcf56f" />
      ))}
      <rect x="-1.01" y="-.87" width="2.02" height=".49" fill="#121b1f" />
      <text x="0" y="-.48" textAnchor="middle" fontSize=".36" fill="#bcf56f">
        {fmt(width, 3)} m
      </text>
      <rect x="-.64" y="-.08" width="1.28" height="2.16" rx=".12" fill="#d67c45" />
      <rect x="-.47" y=".18" width=".94" height="1.23" rx=".08" fill="#4c5054" />
      <circle cx="0" cy=".65" r=".25" stroke="#a6c8ca" strokeWidth=".055" fill="#121b1f" />
      {[-1, 1].flatMap((s) =>
        [0.17, 1, 1.83].map((z) => (
          <rect
            key={s * z}
            x={0.71 * s - 0.15}
            y={z - 0.26}
            width=".3"
            height=".52"
            rx=".055"
            fill="#192226"
            stroke="#93a3a9"
            strokeWidth=".035"
          />
        )),
      )}
      <path d="M0 2.32v.91m-.27-.29.27.29.27-.29" stroke="#93e7cd" strokeWidth=".07" fill="none" />
    </svg>
  )
}

function CellStrip({
  label,
  sweep,
  at,
  select,
}: {
  label: string
  sweep: Sweep
  at: number
  select: (i: number) => void
}) {
  return (
    <div className="passageRow">
      <div>
        <strong>{label}</strong>
        <small>
          {sweep.narrow} recipes · {sweep.passages} built
        </small>
      </div>
      <div className="chunkStrip" aria-hidden="true">
        {sweep.cells.map((c, i) => (
          <span
            key={c.id}
            className={category(c) + (i === at ? " picked" : "")}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") select(i)
            }}
            onClick={() => select(i)}
          />
        ))}
      </div>
      <div>
        <b>{sweep.belowThreshold}</b>
        <small>under 3.9 m</small>
      </div>
    </div>
  )
}

export default function PassageStudy() {
  const [trial, setTrial] = useState(4)
  const [adaptive, toggle] = useState(true)
  const [at, select] = useState(() =>
    Math.max(
      0,
      branches[1].generated.trapped.cells.findIndex(
        (c, i) => category(c) === "tight" && category(branches[1].generated.open.cells[i]) === "absent",
      ),
    ),
  )
  const branch = branches[Number(adaptive)],
    sample = branch.cases[trial],
    { open, trapped } = branch.generated
  const a = open.cells[at],
    b = trapped.cells[at]
  return (
    <section className="passages" aria-label="Recorded passage study">
      <div className="passageHead">
        <div>
          <span>RECORDED STUDY</span>
          <h3>How failures change future passages</h3>
        </div>
        <div className="branchSwitch">
          <button aria-pressed={!adaptive} onClick={() => toggle(false)}>
            Fixed
          </button>
          <button aria-pressed={adaptive} onClick={() => toggle(true)}>
            Adaptive
          </button>
        </div>
      </div>
      <div className="passageTrials">
        <Enclosure width={sample.gap} />
        <div className="passageTrialDetail">
          <small>Selected drive · Seed {sample.seed}</small>
          <b>Dead end → reverse</b>
          <div>
            LiDAR width <strong>{fmt(sample.measured, 3)} m</strong>
          </div>
          <div>
            Reverse Δz <strong>+{fmt(sample.displacementZ, 2)} m</strong>
          </div>
          <a href="?case=passage&pause" target="_blank" rel="noopener">
            Drive adaptive trial 5 <ArrowUpRight size={14} />
          </a>
        </div>
        <div className="passageBars">
          <small>{adaptive ? "Targeted share" : "Fixed reference share"} · select a trial</small>
          <div>
            {branch.cases.map((c, i) => (
              <button
                key={c.seed}
                aria-label={"Trial " + (i + 1) + " seed " + c.seed}
                aria-pressed={i === trial}
                onClick={() => setTrial(i)}
              >
                <strong>{fmt(c.targetShare * 100, 1)}%</strong>
                <i style={{ height: c.targetShare * 140 }} />
                <small>{c.seed}</small>
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="passageHead line">
        <h3>Same {open.cells.length} locations · seed 42</h3>
        <div className="passageKey">
          <span>Other</span>
          <span>Wider</span>
          <span>Under 3.9 m</span>
        </div>
      </div>
      <p>
        Each square is a generated chunk. A built passage needs at least two opposing pairs of colliders. Both
        rows use the same locations after five physical starts per group.
      </p>
      <CellStrip label="Unmodified starts" sweep={open} at={at} select={select} />
      <CellStrip label="Five dead ends" sweep={trapped} at={at} select={select} />
      <input
        type="range"
        aria-label="Inspect generated chunk"
        min={0}
        max={open.cells.length - 1}
        value={at}
        onChange={(e) => select(Number(e.currentTarget.value))}
      />
      <div className="passagePair">
        <span>
          {a.biome} · ({a.id})
        </span>
        <span>
          Unmodified <strong>{describe(a)}</strong>
        </span>
        <span>
          Dead ends <strong>{describe(b)}</strong>
        </span>
      </div>
      <div className="passageFoot">
        <small>Geometry only. Actual encounters depend on the route and sensor view.</small>
        <button onClick={() => download(JSON.stringify(branches), "passage-study.json")}>
          <Download size={14} />
          Trial data
        </button>
      </div>
    </section>
  )
}

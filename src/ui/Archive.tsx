import { useEffect, useRef, useState, type ComponentType } from "react"
import { ChevronLeft, ChevronRight, Upload } from "lucide-react"
import { indexJournal, journalEntry, type Journal, type JournalEntry } from "../experiments/journal"
import { clock } from "../core/math"
import type { Replay } from "../curriculum/failures"
import { fmt, percent } from "./format"

function Readings({ pairs }: { pairs: [string, string | number][] }) {
  return (
    <div className="metricgrid">
      {pairs.map(([k, v]) => (
        <div key={k}>
          <small>{k}</small>
          <b>{v}</b>
        </div>
      ))}
    </div>
  )
}

export function Archive({ Player }: { Player: ComponentType<{ replay: Replay }> }) {
  const file = useRef<HTMLInputElement>(null)
  const [journal, set] = useState<Journal>()
  const [row, show] = useState<JournalEntry>()
  const [index, select] = useState(0)
  const [error, warn] = useState("")
  const [busy, loading] = useState(false)
  const controller = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    if (!journal) return
    let stale = false
    warn("")
    show(undefined)
    journalEntry(journal, index)
      .then((r) => {
        if (!stale) show(r)
      })
      .catch((e) => {
        if (!stale) warn(String(e.message))
      })
    return () => {
      stale = true
    }
  }, [journal, index])
  const count = (journal?.offsets.length ?? 1) - 1
  const entry = row?.value
  return (
    <section aria-label="Run archive" className="archive">
      <div className="actions">
        <h3>{journal ? (journal.file as File).name : "Review a headless run"}</h3>
        <button disabled={busy} onClick={() => file.current?.click()}>
          <Upload />
          {busy ? "Indexing…" : "Open journal"}
        </button>
        <input
          hidden
          type="file"
          ref={file}
          aria-label="Run journal"
          accept=".jsonl,application/x-ndjson"
          onChange={async (e) => {
            const data = e.target.files?.[0]
            e.target.value = ""
            if (!data) return
            controller.current?.abort()
            const current = (controller.current = new AbortController())
            loading(true)
            warn("")
            set(undefined)
            show(undefined)
            try {
              const found = await indexJournal(data, current.signal)
              if (!current.signal.aborted) {
                select(found.offsets.length - 2)
                set(found)
              }
            } catch (e) {
              if (!current.signal.aborted) warn(e instanceof Error ? e.message : "Unable to read the file.")
            } finally {
              if (!current.signal.aborted) loading(false)
            }
          }}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      {!journal && (
        <>
          <p>
            Open a journal from a completed <code>npm run simulate</code> folder. The viewer reads files
            locally and keeps the live session separate.
          </p>
          <table>
            <thead>
              <tr>
                <th>File</th>
                <th>Use</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>evolution.jsonl</td>
                <td>All scored curriculum changes with later outcomes</td>
              </tr>
              <tr>
                <td>failures.jsonl</td>
                <td>Recorded paths, obstacles and recovery follow-ups</td>
              </tr>
              <tr>
                <td>policy.jsonl</td>
                <td>All profile choices, rewards and measured experience</td>
              </tr>
            </tbody>
          </table>
          <p>Large journals are indexed by byte position. Only one row is decoded at a time.</p>
        </>
      )}
      {journal && (
        <div className="archiveNav">
          <button aria-label="Previous record" disabled={!index} onClick={() => select(index - 1)}>
            <ChevronLeft />
          </button>
          <input
            aria-label="Journal record"
            type="range"
            min={1}
            max={count}
            value={index + 1}
            onChange={(e) => select(Number(e.target.value) - 1)}
          />
          <button aria-label="Next record" disabled={index >= count - 1} onClick={() => select(index + 1)}>
            <ChevronRight />
          </button>
          <span>
            {index + 1} / {count}
          </span>
        </div>
      )}
      {row && entry && (
        <h3>
          {row.kind} · {clock("t" in entry ? entry.t : entry.failure.t)}
        </h3>
      )}
      {row?.kind === "Recovery" && (
        <>
          <p>
            Incident #{row.value.failure.id} · {row.value.failure.symptom} · recorded trajectory
          </p>
          <Player key={index} replay={row.value} />
        </>
      )}
      {row?.kind === "Curriculum" && (
        <>
          <p>
            {row.value.challenge} · {row.value.reason}
            {row.value.origin && " · run " + row.value.origin.drive + " · seed " + row.value.origin.seed}
            {row.value.failedWidthMedian !== undefined &&
              " · median failure width " + fmt(row.value.failedWidthMedian, 2) + " m"}
          </p>
          <Readings
            pairs={[
              ["Share before", percent(row.value.before.probability)],
              ["Share after", percent(row.value.after.probability)],
              ["Level before", fmt(row.value.before.difficulty, 3)],
              ["Level after", fmt(row.value.after.difficulty, 3)],
              ["Later failures / trials", row.value.followUp.failures + " / " + row.value.followUp.attempts],
            ]}
          />
          <p>Associated failure IDs · {row.value.ids.join(", ") || "None"}</p>
        </>
      )}
      {row?.kind === "Policy" && (
        <>
          <p>
            {row.value.context} · {row.value.policy}
          </p>
          <Readings
            pairs={[
              ["Reward", fmt(row.value.reward, 3)],
              ["Mean", fmt(row.value.mean, 3)],
              ["Pulls", row.value.count],
              ["Observed", row.value.experience.area + " m²"],
              ["Travel", fmt(row.value.experience.distance) + " m"],
              ["Goals", row.value.experience.goals],
              ["Contacts", row.value.experience.collisions],
              ["Energy", fmt(row.value.experience.energy, 2) + " Wh"],
              ["Failures", row.value.experience.failures],
            ]}
          />
        </>
      )}
    </section>
  )
}

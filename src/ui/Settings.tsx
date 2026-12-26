import { useRef, useState } from "react"
import { FolderOpen, RefreshCw, Save, Settings2, Upload, X } from "lucide-react"
import { BIOMES, defaults, type Config, type PlannerName, type Weather } from "../core/config"
import type { Frame } from "../workers/frames"
import { eventNames, type EventName } from "../world/events"
import type { Send } from "./Analysis"
import type { Quality } from "../visualization/batches"
import { heldOut, reserved } from "../experiments/protocol"

export function Settings({
  f,
  send,
  close,
  quality,
  onQuality,
  notify,
}: {
  f: Frame
  send: Send
  close: () => void
  quality: Quality
  onQuality: (v: Quality) => void
  notify: (v: string) => void
}) {
  const [config, set] = useState({ ...f.config }),
    [seed, setSeed] = useState(String(f.config.seed))
  const [keep, retain] = useState(false),
    [forget, confirm] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const change = (p: Partial<Config>) => set({ ...config, ...p })
  const [incident, setIncident] = useState<EventName>("Road closure")
  const valid = seed.trim() !== "" && Number.isInteger(Number(seed)) && Math.abs(+seed) <= 2147483647
  const test = heldOut.find((s) => s.seed === +seed)
  return (
    <div
      className="veil"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className="dialog settings" role="dialog" aria-label="Simulation settings">
        <div className="cap">
          <Settings2 />
          <h2>Simulation settings</h2>
          <button title="Close settings" onClick={close}>
            <X />
          </button>
        </div>
        <div className="scroll">
          <h3>Live controls</h3>
          <div className="fields">
            <label>
              Graphics
              <select
                aria-label="Graphics"
                value={quality}
                onChange={(e) => onQuality(e.target.value as Quality)}
              >
                {["Low", "Medium", "High", "Research"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Planner
              <select
                aria-label="Live planner"
                value={f.config.planner}
                onChange={(e) => {
                  send({ type: "planner", planner: e.target.value as PlannerName })
                  change({ planner: e.target.value as PlannerName })
                }}
              >
                <option>D* Lite</option>
                <option>A*</option>
              </select>
            </label>
            <label>
              Weather
              <select
                aria-label="Weather"
                value={f.weather}
                onChange={(e) => send({ type: "weather", name: e.target.value as Weather })}
              >
                {["Clear", "Fog", "Rain", "Night", "Dust"].map((w) => (
                  <option key={w}>{w}</option>
                ))}
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={config.dropout}
                onChange={(e) => {
                  send({ type: "fault", enabled: e.target.checked })
                  change({ dropout: e.target.checked })
                }}
              />
              LiDAR dropout
            </label>
          </div>
          <label className="check archiveOption">
            <input
              type="checkbox"
              checked={!!config.archiveGain}
              onChange={(e) => {
                send({ type: "archiveGain", enabled: e.target.checked })
                change({ archiveGain: e.target.checked })
              }}
            />
            Check map history when choosing frontiers
          </label>
          <p>
            Experimental. Previously sensed cells earn no new area in the next goal score. The current route
            stays active.
          </p>
          <div className="actions">
            <select
              aria-label="World event"
              value={incident}
              onChange={(e) => setIncident(e.target.value as EventName)}
            >
              {eventNames.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <button
              onClick={() => {
                send({ type: "event", name: incident })
                close()
              }}
            >
              Apply event
            </button>
            <button
              onClick={() => {
                send({ type: "block" })
                close()
              }}
            >
              Block route
            </button>
          </div>
          <h3>Local checkpoints</h3>
          <div className="actions">
            <button onClick={() => send({ type: "save", slot: "manual" })}>
              <Save />
              Save
            </button>
            <button
              onClick={() => {
                send({ type: "load", slot: "manual" })
                close()
              }}
            >
              <FolderOpen />
              Load
            </button>
            <button onClick={() => file.current?.click()}>
              <Upload />
              Import JSON
            </button>
            <input
              hidden
              ref={file}
              type="file"
              accept=".json,application/json"
              onChange={async (e) => {
                const raw = e.target.files?.[0]
                if (!raw) return
                try {
                  const value = JSON.parse(await raw.text())
                  if (value?.version === 1 && value.body && value.stream && value.stats && value.config) {
                    send({ type: "import", state: value })
                    close()
                  } else {
                    const cfg = value.config ?? value
                    if (
                      !Number.isInteger(cfg.seed) ||
                      !BIOMES.includes(cfg.biome) ||
                      !["A*", "D* Lite"].includes(cfg.planner) ||
                      !(cfg.range >= 6 && cfg.range <= 20) ||
                      !(cfg.noise >= 0 && cfg.noise <= 0.3) ||
                      !Array.isArray(cfg.weights) ||
                      cfg.weights.length !== 3
                    )
                      throw Error()
                    set({ ...defaults, ...cfg })
                    setSeed(String(cfg.seed))
                    notify("Configuration staged · reset to apply")
                  }
                } catch {
                  notify("Invalid EvoTerra file")
                }
                e.target.value = ""
              }}
            />
          </div>
          <button
            className="warningLink"
            onClick={() => {
              if (forget) send({ type: "forget" })
              confirm(!forget)
            }}
          >
            {forget ? "Confirm memory reset" : "Reset learning memory"}
          </button>
          <h3>Recorded stalls</h3>
          <p>Continue a real checkpoint in a separate tab. Autosave is off in these sessions.</p>
          <div className="caseLinks">
            <a href="?case=forest&pause" target="_blank" rel="noopener">
              Between fallen logs ↗
            </a>
            <a href="?case=rocks&pause" target="_blank" rel="noopener">
              Between boulders ↗
            </a>
            <a href="?case=passage&pause" target="_blank" rel="noopener">
              Controlled passage ↗
            </a>
            <a href="?case=desert&pause&map=history" target="_blank" rel="noopener">
              Desert revisit ↗
            </a>
          </div>
          <h3>New environment</h3>
          <p>Changes below start a fresh run. Save a manual checkpoint to keep the current run.</p>
          <div className="fields">
            <label>
              Seed
              <input
                aria-label="Seed"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                inputMode="numeric"
                aria-invalid={!valid}
              />
            </label>
            <label>
              Starting biome
              <select
                aria-label="Starting biome"
                value={test?.biome ?? config.biome}
                disabled={!!test}
                onChange={(e) => change({ biome: e.target.value as Config["biome"] })}
              >
                {BIOMES.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </label>
            <label>
              Localization
              <select
                value={config.localization}
                onChange={(e) => change({ localization: e.target.value as Config["localization"] })}
              >
                <option>Ideal</option>
                <option>Encoders</option>
              </select>
            </label>
            <label>
              Experiment mode
              <select
                aria-label="Experiment mode"
                value={(config.learning ? 2 : 0) + (config.adaptive ? 1 : 0)}
                onChange={(e) =>
                  change({ adaptive: !!(+e.target.value & 1), learning: !!(+e.target.value & 2) })
                }
              >
                <option value="0">A · Fixed baseline</option>
                <option value="1">B · Adaptive world</option>
                <option value="2">C · Online policy</option>
                <option value="3">D · Both adaptive</option>
              </select>
            </label>
            <label>
              LiDAR range · {config.range} m
              <input
                type="range"
                min="6"
                max="20"
                step="1"
                value={config.range}
                onChange={(e) => change({ range: +e.target.value })}
              />
            </label>
            <label>
              Noise scale · {config.noise} m
              <input
                type="range"
                min="0"
                max=".2"
                step=".005"
                value={config.noise}
                onChange={(e) => change({ noise: +e.target.value })}
              />
            </label>
            <label>
              Initial difficulty · {config.difficulty}
              <input
                type="range"
                min=".12"
                max=".86"
                step=".02"
                value={config.difficulty}
                onChange={(e) => change({ difficulty: +e.target.value })}
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                disabled={!!test}
                checked={!test && config.events}
                onChange={(e) => change({ events: e.target.checked })}
              />
              Scheduled events
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={config.exitSearch}
                onChange={(e) => change({ exitSearch: e.target.checked })}
              />
              Search for exits after repeated failures
            </label>
          </div>
          <p>Curriculum weights · normalized per draw</p>
          <div className="weights">
            {["Targeted", "Diverse", "Retest"].map((label, i) => (
              <label key={label}>
                {label}
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={config.weights[i]}
                  onChange={(e) => {
                    const weights: [number, number, number] = [...config.weights]
                    weights[i] = Math.min(100, Math.max(0, +e.target.value))
                    change({ weights })
                  }}
                />
              </label>
            ))}
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={keep}
              disabled={f.config.evaluation}
              onChange={(e) => retain(e.target.checked)}
            />
            Carry learned policy and course into new run
          </label>
          {test && <p>Reserved evaluation seed · training and curriculum frozen.</p>}
        </div>
        <div className="exports">
          <button onClick={close}>Cancel</button>
          <button
            className="primary"
            disabled={!valid || !config.weights.some(Boolean)}
            onClick={() => {
              send({
                type: "reset",
                config: {
                  ...config,
                  biome: test?.biome ?? config.biome,
                  seed: Number(seed),
                  evaluation: reserved(+seed),
                },
                keep,
              })
              close()
            }}
          >
            <RefreshCw />
            Reset environment
          </button>
        </div>
      </section>
    </div>
  )
}

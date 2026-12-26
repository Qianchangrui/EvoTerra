import { createReadStream, existsSync, appendFileSync, renameSync } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import type { Simulation } from "../src/simulation/simulation"
import type { Replay } from "../src/curriculum/failures"
import type { Adjustment } from "../src/curriculum/engine"

type Totals = { attempts: number; failures: number }
type Encounter = Omit<Adjustment, "followUp"> & { through: Totals }
// A zero-second checkpoint can carry counters from previous drives. Record
// their values once, before the first tick can mutate a restored snapshot.
export type ResumeCounters = {
  failures: number
  recoveries: number
  evaluated: number
  resumed: number
  trials: number
  exposures: number
  reopened: number
  alreadyCompleted: number
}

// Keep only failures whose outcome is still being observed in RAM. Flush
// partial observations on shutdown and finish them in the next resume segment.
export class RunHistory {
  private lastFailure: number
  private lastUpdate: number
  private latest?: Adjustment
  private pending: Replay[]
  readonly initial: ResumeCounters
  constructor(
    readonly sim: Simulation,
    readonly dir: string,
  ) {
    this.lastFailure = sim.stats.failures
    this.lastUpdate = sim.learner.state.trials
    this.latest = sim.curriculum.state.history.at(-1)
    this.pending = sim.stats.replays.filter(
      ({ failure }) => failure.result === "Pending" || sim.stats.audit.queue.some((c) => c.id === failure.id),
    )
    this.initial = {
      failures: sim.stats.failures,
      recoveries: sim.stats.recoveries,
      evaluated: sim.stats.audit.evaluated,
      resumed: sim.stats.audit.resumed,
      trials: sim.learner.state.trials,
      exposures: Object.values(sim.curriculum.state.stats).reduce((n, x) => n + x.attempts, 0),
      reopened: this.pending.length,
      alreadyCompleted: this.pending.filter((r) => r.failure.result !== "Pending").length,
    }
  }

  private append(file: string, row: unknown) {
    appendFileSync(join(this.dir, file + ".jsonl"), JSON.stringify(row) + "\n")
  }
  tick() {
    const { stats, curriculum, learner } = this.sim
    if (stats.failures > this.lastFailure) {
      this.lastFailure = stats.failures
      this.pending.push(stats.replays.at(-1)!)
    }
    while (this.pending[0]?.failure.followUp) this.append("failures", this.pending.shift())
    if (learner.state.trials > this.lastUpdate) {
      this.lastUpdate = learner.state.trials
      this.append("policy", learner.state.updates.at(-1))
    }
    const { history } = curriculum.state
    if (history.length && history.at(-1) !== this.latest) {
      let start = history.length - 1
      while (start > 0 && history[start - 1] !== this.latest && history[start - 1].t === this.sim.t) start--
      for (const row of history.slice(start)) {
        const { attempts, failures } = curriculum.state.stats[row.challenge]
        const { followUp: _later, ...event } = row
        this.append("curriculum", { ...event, through: { attempts, failures } })
      }
      this.latest = history.at(-1)
    }
  }
  async finish() {
    for (const replay of this.pending) this.append("failures", replay)
    this.pending = []
    const file = join(this.dir, "curriculum.jsonl")
    if (!existsSync(file)) return
    const dest = join(this.dir, "evolution.jsonl")
    // Another whole-run copy in RAM would defeat bounded streaming.
    const stream = createInterface({ input: createReadStream(file), crlfDelay: Infinity })
    for await (const line of stream) {
      const row = JSON.parse(line) as Encounter
      const current = this.sim.curriculum.state.stats[row.challenge]
      const followUp = {
        attempts: current.attempts - row.through.attempts,
        failures: current.failures - row.through.failures,
      }
      appendFileSync(dest + ".tmp", JSON.stringify({ ...row, followUp }) + "\n")
    }
    renameSync(dest + ".tmp", dest)
  }
}

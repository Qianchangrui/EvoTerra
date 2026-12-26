import { append, clamp } from "../core/math"
import type { Config } from "../core/config"
import type { Observation } from "../robot/interfaces"
import { profiles } from "./profiles"
import { passage } from "../navigation/local"

export type Arm = { n: number; value: number }
export type Return = {
  area: number
  distance: number
  progress: number
  collisions: number
  energy: number
  goals: number
  failures: number
  unique: number
}
export type LearningUpdate = {
  t: number
  context: string
  policy: string
  reward: number
  count: number
  mean: number
  experience: Return
}
export type BanditState = {
  table: Record<string, Arm[]>
  updates: LearningUpdate[]
  trials: number
  active: number
  context: string
}
export function context(o: Observation) {
  if (o.surface.mu < 0.46) return "Slippery"
  if ((passage(o).width ?? Infinity) < 4.3) return "Constrained"
  if (o.degraded) return "Degraded"
  if (o.surface.slope > 0.2) return "Incline"
  if (o.scan.filter((b) => b.hit && b.range < 6).length > 22) return "Cluttered"
  return "Open"
}
export function reward(x: Return) {
  if (x.distance < 0.7 || x.unique < 1) return -1
  const progress = clamp(x.progress / 16),
    gain = clamp(x.area / 280),
    efficiency = clamp(x.progress / Math.max(1, x.distance))
  return clamp(
    0.33 * gain +
      0.23 * progress +
      0.15 * efficiency +
      0.26 * clamp(x.goals) +
      0.1 * clamp(x.unique / 14) -
      0.42 * x.collisions -
      0.34 * x.failures -
      0.1 * clamp(x.energy / 1.6) -
      0.21 * (1 - clamp(x.unique / Math.max(1, x.distance))),
    -1,
    1,
  )
}
export class Bandit {
  state: BanditState
  constructor(
    private cfg: Config,
    state?: BanditState,
  ) {
    this.state = state ?? { table: {}, updates: [], trials: 0, active: 0, context: "Open" }
  }
  // UCB1 for training, greedy empirical mean on held-out seeds, no writes to the table.
  select(o: Observation) {
    const c = context(o)
    if (!this.cfg.learning) return profiles[0]
    const arms = this.state.table[c] ?? profiles.map(() => ({ n: 0, value: 0 }))
    const n = arms.reduce((sum, a) => sum + a.n, 0)
    const score = arms.map((a) =>
      this.cfg.evaluation
        ? a.n
          ? a.value
          : -Infinity
        : a.n
          ? a.value + Math.sqrt((2 * Math.log(n + 1)) / a.n)
          : Infinity,
    )
    const index = score.indexOf(Math.max(...score))
    if (!this.cfg.evaluation) {
      this.state.table[c] = arms
      this.state.context = c
      this.state.active = index
    }
    return profiles[index]
  }
  finish(t: number, x: Return) {
    if (!this.cfg.learning || this.cfg.evaluation) return
    const { active, context, table } = this.state
    const a = table[context]?.[active]
    if (!a) return
    const r = reward(x)
    a.n++
    a.value += (r - a.value) / a.n
    this.state.trials++
    const row: LearningUpdate = {
      t,
      context,
      policy: profiles[active].name,
      reward: r,
      count: a.n,
      mean: a.value,
      experience: x,
    }
    append(this.state.updates, row, 500)
    return row
  }
}

import { append, clamp, rng } from "../core/math"
import {
  baseRecipe,
  challenges,
  focusedPassage,
  type Config,
  type Challenge,
  type Recipe,
} from "../core/config"
import type { Failure } from "./failures"
export type Exposure = {
  attempts: number
  failures: number
  difficulty: number
  ids: number[]
  widths?: number[]
}
function medianWidth(s: Exposure) {
  if (!s.widths?.length) return
  const a = s.widths.slice().sort((x, y) => x - y)
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2
}
export type Adjustment = {
  t: number
  // Completed drives have their own clocks and local failure IDs.
  origin?: { seed: number; drive: number }
  reason: string
  challenge: Challenge
  before: { difficulty: number; probability: number }
  after: { difficulty: number; probability: number }
  ids: number[]
  failedWidthMedian?: number
  followUp: { attempts: number; failures: number }
}
export type CurriculumState = {
  carriedDrives?: number
  stats: Record<Challenge, Exposure>
  history: Adjustment[]
  bank: Recipe[]
  draws: number
}
export class Curriculum {
  state: CurriculumState
  constructor(
    private cfg: Config,
    s?: CurriculumState,
  ) {
    this.state = s ?? {
      stats: Object.fromEntries(
        challenges.map((c) => [
          c,
          { attempts: 0, failures: 0, difficulty: cfg.difficulty, ids: [] as number[] },
        ]),
      ) as Record<Challenge, Exposure>,
      history: [],
      bank: [],
      draws: 0,
    }
  }
  get enabled() {
    return this.cfg.adaptive && !this.cfg.evaluation
  }
  // Beta(1,4) posterior means temper rare failures. Normalize for targeted draws only.
  probabilities() {
    const risks = challenges.map((c) => {
      const s = this.state.stats[c]
      return (s.failures + 1) / (s.attempts + 5)
    })
    const total = risks.reduce((a, b) => a + b, 0)
    return Object.fromEntries(challenges.map((c, i) => [c, this.enabled ? risks[i] / total : 0.2])) as Record<
      Challenge,
      number
    >
  }
  settle(t: number, seen: Set<Challenge>, failure?: Failure) {
    if (!this.enabled) return
    if (failure?.challenge) seen.add(failure.challenge)
    for (const c of seen) {
      const s = this.state.stats[c],
        failed = failure?.challenge === c
      // A different or unknown failure censors this exposure, not a success.
      if (failure && !failed) continue
      const before = { difficulty: s.difficulty, probability: this.probabilities()[c] }
      s.attempts++
      if (failed) {
        s.failures++
        append(s.ids, failure!.id, 12)
        const width = failure?.width
        if (c === "Narrow" && width != null && width >= 1.72 && width < 3.9) {
          append((s.widths ??= []), width, focusedPassage.history)
        }
      }
      for (const row of this.state.history)
        if (row.challenge === c) {
          row.followUp.attempts++
          row.followUp.failures += Number(failed)
        }
      const risk = (s.failures + 1) / (s.attempts + 5)
      if (s.attempts % 4 === 0 || failed) {
        s.difficulty = clamp(
          s.difficulty + (failed && risk > 0.5 ? -0.04 : !failed && risk < 0.24 ? 0.045 : 0),
          0.12,
          0.86,
        )
      }
      const after = { difficulty: s.difficulty, probability: this.probabilities()[c] }
      append(
        this.state.history,
        {
          t,
          challenge: c,
          before,
          after,
          ids: [...s.ids],
          ...(s.widths?.length ? { failedWidthMedian: medianWidth(s) } : {}),
          reason: failed
            ? "Observed failure"
            : after.difficulty > before.difficulty
              ? "Stable completion"
              : "Successful exposure",
          followUp: { attempts: 0, failures: 0 },
        },
        1000,
      )
    }
  }
  choose(seed: number): Recipe {
    if (!this.enabled) return baseRecipe(this.cfg.difficulty, seed)
    this.state.draws++
    const [a, b, c] = this.cfg.weights,
      random = rng(seed),
      roll = random() * (a + b + c)
    const bank = this.state.bank
    if (roll >= a + b && bank.length) return { ...bank[Math.floor(random() * bank.length)], source: "Retest" }
    let chosen = challenges[seed % challenges.length]
    const targeted = roll < a
    if (targeted) {
      const weights = this.probabilities()
      let dart = random()
      for (const c of challenges) {
        dart -= weights[c]
        if (dart <= 0) {
          chosen = c
          break
        }
      }
    }
    const recipe: Recipe = {
      challenge: chosen,
      source: targeted ? "Targeted" : "Diverse",
      variant: seed,
      difficulty: targeted
        ? this.state.stats[chosen].difficulty
        : clamp(this.cfg.difficulty + random() * 0.34 - 0.17, 0.12, 0.86),
    }
    // A falling difficulty once widened targeted passages beyond the
    // detector's threshold. Center future targets on actual side returns,
    // then vary difficulty and width inside the traversable practice range.
    if (chosen === "Narrow" && targeted) {
      const observed = medianWidth(this.state.stats.Narrow)
      if (observed !== undefined) {
        recipe.passageWidth = clamp(
          observed + 1.6 * (0.5 - recipe.difficulty) + (random() - 0.5) * 0.44,
          focusedPassage.min,
          focusedPassage.max,
        )
      }
    }
    append(bank, recipe, 96)
    return recipe
  }
}

export const BIOMES = [
  "Grassland",
  "Forest",
  "Desert",
  "Mountains",
  "Urban",
  "Warehouse",
  "Ruins",
  "Snow",
] as const
export type Biome = (typeof BIOMES)[number]
export type PlannerName = "A*" | "D* Lite"
export type Weather = "Clear" | "Fog" | "Rain" | "Dust" | "Night"
export type Challenge = "Narrow" | "Slippery" | "Moving" | "Change" | "Rough"
export const challenges: Challenge[] = ["Narrow", "Slippery", "Moving", "Change", "Rough"]
export type Recipe = {
  challenge: Challenge
  difficulty: number
  variant: number
  source: "Base" | "Targeted" | "Diverse" | "Retest"
  // Preserved when retesting a template or returning to a cached region.
  passageWidth?: number
}
export const focusedPassage = { min: 2.5, max: 3.76, history: 12 } as const
export type Config = {
  room?: boolean
  volatile?: boolean
  seed: number
  biome: Biome
  planner: PlannerName
  adaptive: boolean
  learning: boolean
  evaluation: boolean
  localization: "Ideal" | "Encoders"
  noise: number
  range: number
  dropout: boolean
  events: boolean
  exitSearch: boolean
  /** Optional in version 1 snapshots saved before archive-based scoring. */
  archiveGain?: boolean
  difficulty: number
  weights: [number, number, number]
}
export const defaults: Config = {
  seed: 42,
  biome: "Grassland",
  planner: "D* Lite",
  adaptive: true,
  learning: true,
  evaluation: false,
  localization: "Ideal",
  noise: 0.025,
  range: 14,
  dropout: false,
  events: true,
  exitSearch: true,
  archiveGain: false,
  difficulty: 0.4,
  weights: [50, 30, 20],
}
export const DT = 1 / 60
export const CONTROL = 6
export const SIZE = 32
export const RADIUS = 1
export const chunkIndex = (x: number) => Math.floor((x + SIZE / 2) / SIZE)
export const chunkKey = (i: number, j: number) => i + "," + j
export const region = (p: { x: number; z: number }) => chunkKey(chunkIndex(p.x), chunkIndex(p.z))
export const baseRecipe = (value: number, variant: number): Recipe => ({
  challenge: challenges[variant % 5],
  difficulty: value,
  variant,
  source: "Base",
})

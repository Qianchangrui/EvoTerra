import { type Biome, type Config, type PlannerName } from "../core/config"
export type Mode = "A" | "B" | "C" | "D"
export const modes: Mode[] = ["A", "B", "C", "D"]
export const training = [
  { seed: 1049, biome: "Grassland" },
  { seed: 2099, biome: "Forest" },
  { seed: 3721, biome: "Snow" },
] as const
export const heldOut = [
  { seed: 81013, biome: "Grassland" },
  { seed: 87481, biome: "Forest" },
  { seed: 91283, biome: "Warehouse" },
  { seed: 99497, biome: "Snow" },
] as const
export const reserved = (seed: number) => heldOut.some((s) => s.seed === seed)
export function experiment(
  mode: Mode,
  planner: PlannerName,
  scene: { seed: number; biome: Biome },
  evaluation: boolean,
): Partial<Config> {
  if (reserved(scene.seed) !== evaluation) throw Error("Seed belongs to a different split")
  return {
    ...scene,
    planner,
    evaluation,
    learning: "CD".includes(mode),
    adaptive: "BD".includes(mode),
    events: !evaluation,
  }
}

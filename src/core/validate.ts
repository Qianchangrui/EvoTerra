import { BIOMES, type Config } from "./config.ts"

export function validateConfig(value: Config) {
  if (value.room !== undefined && typeof value.room !== "boolean") throw Error("Invalid room flag")
  if (value.volatile !== undefined && typeof value.volatile !== "boolean")
    throw Error("Invalid world dynamics flag")
  if (value.room && (value.biome !== "Warehouse" || value.volatile)) throw Error("Invalid room layout")
  const within = (v: number, a: number, b: number) => Number.isFinite(v) && v >= a && v <= b
  if (!Number.isInteger(value.seed) || Math.abs(value.seed) > 2147483647)
    throw Error("Use a signed 32-bit seed")
  if (!BIOMES.includes(value.biome) || !["A*", "D* Lite"].includes(value.planner))
    throw Error("Unknown biome or planner")
  if (
    !["Ideal", "Encoders"].includes(value.localization) ||
    !within(value.noise, 0, 0.3) ||
    !within(value.range, 6, 20)
  )
    throw Error("Invalid sensor configuration")
  if (
    !within(value.difficulty, 0.12, 0.86) ||
    !Array.isArray(value.weights) ||
    value.weights.length !== 3 ||
    !value.weights.every((w) => within(w, 0, 100)) ||
    !value.weights.some((w) => w > 0)
  )
    throw Error("Invalid curriculum settings")
  for (const b of [value.adaptive, value.learning, value.evaluation, value.dropout, value.events])
    if (typeof b !== "boolean") throw Error("Expected a boolean setting")
  if (value.exitSearch !== undefined && typeof value.exitSearch !== "boolean")
    throw Error("Expected an exit search flag")
  if (value.archiveGain !== undefined && typeof value.archiveGain !== "boolean")
    throw Error("Expected a frontier history flag")
}

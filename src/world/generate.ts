import { hash, rng, type Point, type Vec } from "../core/math.ts"
import { baseRecipe, chunkKey, SIZE, type Recipe, type Biome } from "../core/config.ts"
import type { Land } from "../terrain/land"

export type Kind =
  | "pine"
  | "boulder"
  | "log"
  | "tower"
  | "shelf"
  | "crate"
  | "barrier"
  | "ruin"
  | "truck"
  | "gate"
  | "rubble"
  | "bridge"
  | "arch"
export type Obstacle = Vec & {
  id: string
  kind: Kind
  w: number
  d: number
  h: number
  style: number
  motion?: { origin: number; axis: "x" | "z"; span: number; rate: number }
  until?: number
}
export type Chunk = {
  i: number
  j: number
  key: string
  biome: Biome
  recipe: Recipe
  obstacles: Obstacle[]
  reachable: number
}
export function obstacle(
  land: Land,
  id: string,
  kind: Kind,
  x: number,
  z: number,
  w: number,
  d: number,
  h: number,
  style = 1,
): Obstacle {
  return { id, kind, x, z, y: land.height(x, z), w, d, h, style }
}
export function gap(p: Point, b: Obstacle) {
  return Math.hypot(Math.max(0, Math.abs(p.x - b.x) - b.w / 2), Math.max(0, Math.abs(p.z - b.z) - b.d / 2))
}

// Offline validation only. A flood from the nearest safe center cell must reach
// exits on at least two sides, with clearance for the body and a slope bound.
export function validate(land: Land, i: number, j: number, items: Obstacle[]) {
  const grid = new Uint8Array(256)
  let start = -1,
    best = Infinity,
    total = 0
  for (let n = 0; n < 256; n++) {
    const x = (n % 16) * 2 - 15,
      z = (n >> 4) * 2 - 15,
      p = { x: x + i * SIZE, z: z + j * SIZE }
    if (items.some((b) => b.kind !== "arch" && gap(p, b) < 1.28) || land.slope(p.x, p.z) > 0.59) continue
    grid[n] = 1
    total++
    if (x * x + z * z < best) {
      start = n
      best = x * x + z * z
    }
  }
  if (start < 0) return 0
  const open = [start],
    edges = new Set<string>()
  grid[start] = 2
  for (let p = 0; p < open.length; p++) {
    const v = open[p],
      x = v % 16,
      z = v >> 4
    if (x === 0) edges.add("w")
    if (x === 15) edges.add("e")
    if (!z) edges.add("s")
    if (z === 15) edges.add("n")
    for (const q of [v + 1, v - 1, v + 16, v - 16]) {
      if (grid[q] !== 1 || Math.abs((q % 16) - x) > 1) continue
      grid[q] = 2
      open.push(q)
    }
  }
  return edges.size >= 2 ? open.length / total : 0
}

export function generate(land: Land, i: number, j: number, spec?: Recipe): Chunk {
  const key = chunkKey(i, j),
    cx = i * SIZE,
    cz = j * SIZE,
    seed = hash(land.config.seed, i, j)
  const recipe = spec ?? baseRecipe(land.config.difficulty, seed)
  const random = rng(recipe.variant),
    level = recipe.difficulty,
    biome = land.biome(cx, cz)
  const obstacles: Obstacle[] = []
  if (land.config.room) {
    // A divided studio with a wide doorway, bookcases, two work tables,
    // and lounge seating. These same solids build the visible furnishings.
    const piece = (name: string, kind: Kind, x: number, z: number, w: number, d: number, h: number) =>
      obstacles.push(obstacle(land, "room/" + name, kind, x, z, w, d, h, hash(seed, obstacles.length, 11)))
    if (!i && !j) {
      const variant = Math.abs(land.config.seed) % 3
      const mirror = variant === 1 ? -1 : 1
      const center = variant === 1 ? -2.4 : variant === 2 ? 2.4 : 0
      piece("north", "barrier", 0, -14.85, 29.7, 0.3, 5.1)
      piece("south", "barrier", 0, 14.85, 29.7, 0.3, 5.1)
      for (const sign of [-1, 1]) {
        piece(sign === 1 ? "east" : "west", "barrier", sign * 14.85, 0, 0.3, 29.7, 5.1)
        const wall = variant === 0 ? 9.15 : 10.95 - sign * center
        piece(
          "partition" + sign,
          "barrier",
          variant === 0 ? sign * 10.15 : sign * (14.725 - wall / 2),
          -5.5,
          wall,
          0.32,
          4.45,
        )
        piece("books" + sign, "shelf", sign * 13.91, -9.6, 1.36, 5.4, 3.12)
        piece("bench" + sign, "crate", sign * 10.2, 10.6, 5.2, 1.74, 1.46)
      }
      piece("sofa", "crate", -8.6 * mirror, -0.35, 4.6, 1.65, 1.39)
      piece("table1", "crate", 8.9 * mirror, 1.5, 4.3, 2.4, 1.38)
      piece("table2", "crate", 2.9 * mirror, 7.8, 4.6, 2.5, 1.38)
      piece("books3", "shelf", -6.6 * mirror, 6.4, 1.32, 5.5, 2.9)
      piece("books4", "shelf", 0.4, 13.92, 6.9, 1.32, 3.06)
      piece("short", "barrier", 0.6 * mirror, 5.1, 4.6, 0.29, 2.55)
    }
    return { key, i, j, biome: "Warehouse", recipe, obstacles, reachable: 0 }
  }
  function put(kind: Kind, dx: number, dz: number, w: number, d: number, h: number, force = false) {
    const x = cx + dx,
      z = cz + dz
    if (Math.abs(dx) + w / 2 > 15.9 || Math.abs(dz) + d / 2 > 15.9) return
    if (Math.abs(x) < 4 + w / 2 && Math.abs(z) < 5 + d / 2) return
    if (!force && land.road(x, z) > 0.18) return
    if (
      obstacles.some(
        (o) => Math.abs(o.x - x) < (o.w + w) * 0.5 + 0.48 && Math.abs(o.z - z) < (o.d + d) * 0.5 + 0.48,
      )
    )
      return
    const b = obstacle(land, key + "/" + obstacles.length, kind, x, z, w, d, h, Math.floor(random() * 65536))
    obstacles.push(b)
    return b
  }
  const built = biome === "Urban" || biome === "Warehouse"
  if (built) {
    for (const x of [-8, 8])
      for (const z of [-10, 3, 11]) {
        if (biome === "Urban") put("tower", x, z, 6 + random() * 2, 6, 5 + random() * 14, true)
        else {
          put("shelf", x, z, 3, 6, 4, true)
          put("crate", x + 3, z + 1, 1.8, 1.7, 1.2 + random() * 1.8, true)
        }
      }
    if (biome === "Urban") {
      put("barrier", -3.7, 7, 0.4, 6, 1.2, true)
      if (seed % 2) put("arch", 0, -10, 7, 5, 4.5, true)
    }
  }
  if (recipe.challenge === "Narrow" && (i || j)) {
    // Consume the same random draw for both variants so changing width
    // alone cannot change the bend direction or the clutter sequence.
    const nominal = 4.6 - level * 2.1 + random() * 0.55,
      width = recipe.passageWidth ?? nominal,
      side = random() > 0.5 ? 1 : -1
    for (let n = 0; n < 2 + Math.floor(level * 3); n++)
      for (const sign of [-1, 1]) {
        put(
          built ? "crate" : "boulder",
          sign * (width * 0.5 + 1.05) + side * n * n * 0.14,
          -12 + n * 3.2,
          2.1,
          2.65,
          1.8 + random(),
          true,
        )
      }
  }
  if ((recipe.challenge === "Moving" || built) && (i || j)) {
    const o = put(biome === "Warehouse" ? "crate" : "truck", 0, -4, 1.7, 1.3, 1.5, true)
    if (o) o.motion = { origin: o.x, axis: "x", span: 3.3, rate: 0.36 + level * 0.26 }
  }
  const counts: Record<Biome, number> = {
    Grassland: 18,
    Forest: 54,
    Desert: 13,
    Mountains: 21,
    Urban: 3,
    Warehouse: 5,
    Ruins: 24,
    Snow: 21,
  }
  const count = counts[biome] * (0.75 + level * 0.56) + (recipe.challenge === "Rough" ? 6 : 0)
  for (let k = 0; k < count; k++) {
    const x = random() * 30 - 15,
      z = random() * 30 - 15,
      b = land.biome(cx + x, cz + z)
    const t = random(),
      a = 0.8 + random() * 1.7
    if (b === "Ruins") put(t > 0.5 ? "ruin" : "rubble", x, z, a * 1.4, a * 0.8, 1 + random() * 4)
    else if (b === "Warehouse") put("crate", x, z, 1.6, 1.6, a)
    else if (b === "Urban") put("barrier", x, z, 0.38, 3, 1.18)
    else if (b === "Forest" && t < 0.12) put("log", x, z, 3.6, 0.78, 0.89)
    else if (
      t <
      (b === "Forest" ? 0.88 : b === "Grassland" ? 0.61 : b === "Snow" ? 0.53 : b === "Mountains" ? 0.26 : 0)
    ) {
      const h = 3.8 + random() * 6.5
      put("pine", x, z, 0.48 + h * 0.036, 0.48 + h * 0.036, h)
    } else put("boulder", x, z, a, a * (0.77 + random() * 0.48), a * (0.5 + random() * 0.64))
  }
  // Relax optional clutter where connectivity is poor. Never send validation to the policy.
  let reachable = validate(land, i, j, obstacles)
  for (let k = 0; k < 3 && reachable < 0.64 && obstacles.length; k++) {
    obstacles.splice(Math.floor(obstacles.length * 0.68))
    reachable = validate(land, i, j, obstacles)
  }
  // A few dense layouts still isolate the center after bulk thinning.
  // Trim the last placed objects first, stopping at a connected prefix.
  // The slope test stays in force even if the last obstacle is removed.
  if (reachable === 0) {
    while (obstacles.length && reachable < 0.64) {
      obstacles.pop()
      reachable = validate(land, i, j, obstacles)
    }
  }
  return { i, j, key, biome, recipe, obstacles, reachable }
}

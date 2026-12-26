import { type Biome, BIOMES, type Config, type Weather, type Recipe } from "../core/config"
import { clamp, hash, noise, smooth, type Point } from "../core/math"

export type Surface = {
  biome: Biome
  road: number
  slope: number
  mu: number
  drag: number
  material: string
}
const wrapped = (n: number, period: number) => Math.abs(n - period * Math.round(n / period))
const built = (b: Biome) => b === "Urban" || b === "Warehouse"
const amplitude: Record<Biome, number> = {
  Grassland: 2.6,
  Forest: 3.2,
  Mountains: 10.5,
  Snow: 3.1,
  Urban: 0.2,
  Warehouse: 0,
  Desert: 4.8,
  Ruins: 1.6,
}

// Absolute coordinates, including the same vertices on both sides of a chunk edge.
export class Land {
  constructor(readonly config: Config) {}
  private at(i: number, j: number): Biome {
    if (i === 0 && j === 0) return this.config.biome
    return BIOMES[((hash(this.config.seed + 71, i, j) % 7) + 1 + BIOMES.indexOf(this.config.biome)) % 8]
  }
  blend(x: number, z: number) {
    const u = x / 104,
      v = z / 104,
      i = Math.floor(u),
      j = Math.floor(v)
    const a = smooth((u - i - 0.28) / 0.44),
      b = smooth((v - j - 0.28) / 0.44)
    const types = [this.at(i, j), this.at(i + 1, j), this.at(i, j + 1), this.at(i + 1, j + 1)]
    const weights = [(1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b]
    const biome = types[weights.indexOf(Math.max(...weights))]
    return { types, weights, biome }
  }
  biome(x: number, z: number) {
    return this.at(Math.round(x / 104), Math.round(z / 104))
  }
  road(x: number, z: number, biome = this.biome(x, z)) {
    const s = this.config.seed % 29
    const d = built(biome)
      ? Math.min(wrapped(x, 16), wrapped(z + 6, 24))
      : Math.min(
          wrapped(x + 3.5 * Math.sin(z * 0.089) + 1.7 * Math.sin(z * 0.19), 32),
          wrapped(z + 12 + 3 * Math.sin(x * 0.14 + s), 42),
        )
    const width = biome === "Forest" ? 1.55 : built(biome) ? 3.6 : 2.25
    return smooth((width + 0.6 - d + noise(s + 5, x * 0.55, z * 0.55) * 0.42) / 1.15)
  }
  height(x: number, z: number) {
    const s = this.config.seed,
      { types, weights } = this.blend(x, z)
    const n = noise(s, x / 18, z / 18),
      detail = noise(s + 13, x / 6, z / 6),
      large = noise(s + 72, x / 48, z / 48)
    let h = 0
    for (let k = 0; k < 4; k++) {
      if (!weights[k]) continue
      const b = types[k]
      let a = n * 0.64 + large * 0.64 + detail * 0.1
      // A continuous low-frequency valley floor, with cliffs rising above it.
      // Do not blend an absolute road height into a deep valley: that can build
      // a closed ring of near-vertical walls at the edges of a road.
      if (b === "Mountains") {
        const valley = wrapped(x + 3.5 * Math.sin(z * 0.089) + 1.7 * Math.sin(z * 0.19), 32)
        const ridge = smooth((n - 0.05) / 0.68) * smooth((valley - 3) / 9)
        a = 0.29 * large + 0.18 * n + 0.028 * detail + 0.92 * ridge
      }
      if (b === "Desert") a += 0.26 * Math.sin(x * 0.28 + z * 0.17 + large * 2)
      h += weights[k] * amplitude[b] * a
    }
    return h * smooth(Math.hypot(x, z) / 11)
  }
  slope(x: number, z: number) {
    return Math.atan(
      Math.hypot(
        this.height(x + 0.5, z) - this.height(x - 0.5, z),
        this.height(x, z + 0.5) - this.height(x, z - 0.5),
      ),
    )
  }
  surface(p: Point, weather: Weather, recipe?: Recipe): Surface {
    const { x, z } = p,
      biome = this.biome(x, z),
      road = this.road(x, z, biome)
    const wet = noise(this.config.seed + 129, x / 7, z / 7)
    const slope = this.slope(x, z)
    // Ice pools on flatter ground. Retain rough snow on banks so a slippery
    // basin can be climbed out of even after the rain multiplier is applied.
    const ice =
      slope < 0.14 &&
      ((biome === "Snow" && wet > -0.22) ||
        (recipe?.challenge === "Slippery" && wet > 0.45 - recipe.difficulty * 0.8))
    const mud = biome === "Grassland" && wet > 0.5
    const mu = ice
      ? 0.19
      : biome === "Snow"
        ? 0.44
        : mud
          ? 0.49
          : biome === "Desert"
            ? 0.59
            : road > 0.5
              ? 0.93
              : 0.81
    return {
      biome,
      road,
      slope,
      mu: clamp(mu * (weather === "Rain" ? 0.59 : 1), 0.11, 1),
      drag: ice ? 0.025 : mud ? 0.29 : biome === "Desert" ? 0.23 : road > 0.5 ? 0.046 : 0.11,
      material: ice
        ? "Ice"
        : mud
          ? "Mud"
          : biome === "Desert"
            ? "Sand"
            : biome === "Snow"
              ? "Snow"
              : built(biome)
                ? "Concrete"
                : road > 0.5
                  ? "Trail"
                  : biome === "Grassland"
                    ? "Grass"
                    : "Earth",
    }
  }
  mesh(i: number, j: number, size = 32) {
    const xyz = new Float32Array((size + 1) ** 2 * 3),
      idx = new Uint32Array(size * size * 6)
    let c = 0
    for (let z = 0; z <= size; z++)
      for (let x = 0; x <= size; x++) {
        const k = z * (size + 1) + x,
          wx = i * size + x - size / 2,
          wz = j * size + z - size / 2
        xyz.set([wx, this.height(wx, wz), wz], 3 * k)
        if (x < size && z < size) {
          idx.set([k, k + size + 1, k + 1, k + 1, k + size + 1, k + size + 2], c)
          c += 6
        }
      }
    return { xyz, idx }
  }
}

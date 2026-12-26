import { describe, expect, it } from "vitest"
import { BIOMES, SIZE, defaults, type Biome } from "../src/core/config"
import { Land } from "../src/terrain/land"

const landFor = (biome: Biome, seed = 42) => new Land({ ...defaults, biome, seed })

describe("terrain/land", () => {
  it("anchors origin to the configured biome and flattens the immediate spawn basin", () => {
    for (const biome of BIOMES) {
      const land = landFor(biome)
      expect(land.biome(0, 0)).toBe(biome)
      expect(land.height(0, 0)).toBeCloseTo(0, 8)
      // Within 1.5m of origin, smooth(r / 11) keeps height gentle for safe rover spawn
      expect(Math.abs(land.height(1, -1))).toBeLessThan(0.6)
    }
  })

  it("normalizes 4-corner biome blend weights and picks the dominant biome", () => {
    const land = landFor("Grassland", 99)
    const samples = [
      { x: 0, z: 0 },
      { x: 52, z: 52 },
      { x: -73.4, z: 118.2 },
      { x: 210.5, z: -155.1 },
    ]
    for (const p of samples) {
      const { types, weights, biome } = land.blend(p.x, p.z)
      expect(types).toHaveLength(4)
      expect(weights).toHaveLength(4)
      const total = weights.reduce((acc, w) => acc + w, 0)
      expect(total).toBeCloseTo(1, 8)
      for (const w of weights) {
        expect(w).toBeGreaterThanOrEqual(0)
        expect(w).toBeLessThanOrEqual(1)
      }
      const maxIdx = weights.indexOf(Math.max(...weights))
      expect(biome).toBe(types[maxIdx])
    }
  })

  it("generates seamless chunk meshes with matching boundary vertices across adjacent chunks", () => {
    const land = landFor("Mountains", 42)
    const c00 = land.mesh(0, 0, SIZE)
    const c10 = land.mesh(1, 0, SIZE)
    const c01 = land.mesh(0, 1, SIZE)

    const stride = SIZE + 1
    expect(c00.xyz).toHaveLength(stride * stride * 3)
    expect(c00.idx).toHaveLength(SIZE * SIZE * 6)
    for (const vertexIndex of c00.idx) {
      expect(vertexIndex).toBeGreaterThanOrEqual(0)
      expect(vertexIndex).toBeLessThan(stride * stride)
    }

    // East edge of chunk (0,0) [x = SIZE] must coincide exactly with West edge of chunk (1,0) [x = 0]
    for (let z = 0; z <= SIZE; z++) {
      const eastIdx = (z * stride + SIZE) * 3
      const westIdx = (z * stride + 0) * 3
      expect(c00.xyz[eastIdx]).toBeCloseTo(c10.xyz[westIdx], 6)
      expect(c00.xyz[eastIdx + 1]).toBeCloseTo(c10.xyz[westIdx + 1], 6)
      expect(c00.xyz[eastIdx + 2]).toBeCloseTo(c10.xyz[westIdx + 2], 6)
    }

    // North edge of chunk (0,0) [z = SIZE] must coincide exactly with South edge of chunk (0,1) [z = 0]
    for (let x = 0; x <= SIZE; x++) {
      const northIdx = (SIZE * stride + x) * 3
      const southIdx = (0 * stride + x) * 3
      expect(c00.xyz[northIdx]).toBeCloseTo(c01.xyz[southIdx], 6)
      expect(c00.xyz[northIdx + 1]).toBeCloseTo(c01.xyz[southIdx + 1], 6)
      expect(c00.xyz[northIdx + 2]).toBeCloseTo(c01.xyz[southIdx + 2], 6)
    }
  })

  it("keeps Warehouse flat inside its pure biome region and bounds road/surface friction", () => {
    const warehouse = landFor("Warehouse", 7)
    expect(warehouse.height(10, -12)).toBeCloseTo(0, 8)
    expect(warehouse.slope(10, -12)).toBeCloseTo(0, 8)

    const grass = landFor("Grassland", 42)
    for (let i = -5; i <= 5; i++) {
      const p = { x: i * 9.3, z: -i * 7.1 }
      const clear = grass.surface(p, "Clear")
      const rain = grass.surface(p, "Rain")

      expect(clear.road).toBeGreaterThanOrEqual(0)
      expect(clear.road).toBeLessThanOrEqual(1)
      expect(clear.mu).toBeGreaterThanOrEqual(0.11)
      expect(clear.mu).toBeLessThanOrEqual(1)
      expect(rain.mu).toBeLessThanOrEqual(clear.mu)
      expect(rain.mu).toBeGreaterThanOrEqual(0.11)
    }

    const snow = landFor("Snow", 42)
    const snowSurface = snow.surface({ x: 8, z: -8 }, "Clear")
    expect(["Ice", "Snow"]).toContain(snowSurface.material)
    expect(snowSurface.mu).toBeLessThanOrEqual(0.44)
  })
})

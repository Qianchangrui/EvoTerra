import { describe, expect, it } from "vitest"
import { BIOMES, SIZE, challenges, defaults, type Recipe } from "../src/core/config"
import { Land } from "../src/terrain/land"
import { gap, generate, obstacle, validate, type Obstacle } from "../src/world/generate"

describe("world/generate", () => {
  it("preserves connected exits on a dense retest after three bulk thinning rounds", () => {
    const land = new Land({ ...defaults, seed: 76006, biome: "Warehouse" })
    const slot = generate(land, 32, 1, {
      source: "Retest",
      variant: 2648494460,
      challenge: "Narrow",
      difficulty: 0.38470065651927143,
    })
    expect(slot.biome).toBe("Forest")
    expect(slot.reachable).toBeGreaterThanOrEqual(0.64)
    expect(validate(land, 32, 1, slot.obstacles)).toEqual(slot.reachable)
    expect(slot.obstacles.filter((o) => o.w === 2.1 && o.d === 2.65)).toHaveLength(6)
    expect(slot.obstacles.length).toBeGreaterThan(6)
  })
  it("places obstacles on terrain height and computes signed-zero AABB clearance", () => {
    const land = new Land({ ...defaults, biome: "Mountains", seed: 42 })
    const box = obstacle(land, "b0", "boulder", 14, -18, 4, 6, 2.5)

    expect(box.y).toBeCloseTo(land.height(14, -18), 8)
    // Inside footprint -> 0
    expect(gap({ x: 14, z: -18 }, box)).toBe(0)
    expect(gap({ x: 15.9, z: -15.1 }, box)).toBe(0)
    // 3m outside X edge, 4m outside Z edge -> 5m corner Euclidean distance
    expect(gap({ x: 14 + 2 + 3, z: -18 + 3 + 4 }, box)).toBeCloseTo(5, 8)
  })

  it("validates chunk traversability accurately on open vs sealed chunks", () => {
    const flatLand = new Land({ ...defaults, biome: "Warehouse", seed: 11 })
    expect(validate(flatLand, 0, 0, [])).toBe(1)

    // Seal all four borders so flood-fill from center cannot reach any chunk edge
    const walls: Obstacle[] = [
      obstacle(flatLand, "w-north", "barrier", 0, 15, 32, 2.5, 2),
      obstacle(flatLand, "w-south", "barrier", 0, -15, 32, 2.5, 2),
      obstacle(flatLand, "w-east", "barrier", 15, 0, 2.5, 32, 2),
      obstacle(flatLand, "w-west", "barrier", -15, 0, 2.5, 32, 2),
    ]
    expect(validate(flatLand, 0, 0, walls)).toBe(0)
  })

  it("generates deterministic chunks, preserves spawn clearance at (0,0), and stays within chunk bounds", () => {
    for (const biome of BIOMES) {
      const land = new Land({ ...defaults, biome, seed: 42 })
      const first = generate(land, 0, 0)
      const second = generate(land, 0, 0)

      expect(first).toEqual(second)
      expect(first.reachable).toBeGreaterThan(0)

      const ids = new Set<string>()
      for (const obs of first.obstacles) {
        expect(ids.has(obs.id)).toBe(false)
        ids.add(obs.id)

        // Every obstacle stays inside [-15.9, 15.9] local chunk bounds
        expect(Math.abs(obs.x) + obs.w / 2).toBeLessThanOrEqual(15.901)
        expect(Math.abs(obs.z) + obs.d / 2).toBeLessThanOrEqual(15.901)

        // Spawn exclusion zone around origin: cannot violate both |x| < 4 + w/2 and |z| < 5 + d/2
        const insideSpawnBox = Math.abs(obs.x) < 4 + obs.w / 2 && Math.abs(obs.z) < 5 + obs.d / 2
        expect(insideSpawnBox).toBe(false)
      }
    }
  })

  it("supports all 5 challenge recipes on non-origin chunks while preserving connectivity", () => {
    const land = new Land({ ...defaults, biome: "Grassland", seed: 77 })

    for (let idx = 0; idx < challenges.length; idx++) {
      const recipe: Recipe = {
        challenge: challenges[idx],
        difficulty: 0.65,
        variant: 100 + idx,
        source: "Targeted",
      }
      const chunk = generate(land, 1, -1, recipe)
      expect(chunk.key).toBe("1,-1")
      expect(chunk.recipe).toEqual(recipe)
      expect(chunk.reachable).toBeGreaterThan(0)

      for (const obs of chunk.obstacles) {
        expect(Math.abs(obs.x - 1 * SIZE) + obs.w / 2).toBeLessThanOrEqual(15.901)
        expect(Math.abs(obs.z - -1 * SIZE) + obs.d / 2).toBeLessThanOrEqual(15.901)
      }

      if (recipe.challenge === "Moving") {
        expect(chunk.obstacles.some((o) => o.motion !== undefined)).toBe(true)
      }
    }
  })
})

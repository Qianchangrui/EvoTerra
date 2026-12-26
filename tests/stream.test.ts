import { beforeAll, test, expect } from "vitest"
import { defaults, BIOMES, baseRecipe } from "../src/core/config"
import { Land } from "../src/terrain/land"
import { generate, gap } from "../src/world/generate"
import { Stream } from "../src/world/stream"
import { Events, eventNames } from "../src/world/events"
import { initPhysics, Physics } from "../src/physics/engine"

beforeAll(initPhysics)
test("seed repeatability, biome clearance and shared mesh borders", () => {
  for (const biome of BIOMES) {
    const a = new Land({ ...defaults, biome }),
      b = new Land({ ...defaults, biome })
    const left = a.mesh(0, 0),
      right = b.mesh(1, 0)
    for (let z = 0; z <= 32; z++)
      expect(left.xyz.slice((z * 33 + 32) * 3, (z * 33 + 33) * 3)).toEqual(
        right.xyz.slice(z * 99, z * 99 + 3),
      )
    expect(generate(a, 0, 0)).toEqual(generate(b, 0, 0))
    expect(generate(a, 0, 0).reachable).toBeGreaterThan(0.5)
  }
})
test("bounded streamed physics, revisits and safe temporary obstacles", () => {
  const phy = new Physics(new Land(defaults)),
    stream = new Stream(phy, (v) => baseRecipe(0.4, v))
  const p = { x: 0, z: 0 }
  stream.sync(p)
  const original = structuredClone(stream.current)
  for (let i = 1; i < 14; i++) {
    stream.sync({ x: i * 32, z: i * 32 })
    expect(stream.chunks.size).toBe(9)
    expect(phy.world.colliders.len()).toBe(10 + stream.objects.length)
  }
  stream.sync(p)
  expect(stream.current).toEqual(original)
  const env = new Events(stream, () => {})
  for (const name of eventNames.slice(0, -1)) {
    expect(env.trigger(name, p, 2)).toBe(true)
    for (const b of env.objects) expect(gap(p, b)).toBeGreaterThan(3)
    env.trigger("Clear route", p, 3)
  }
  expect(env.trigger("Road closure", p, 4, p)).toBe(false)
  phy.close()
})

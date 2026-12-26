import assert from "node:assert/strict"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { baseRecipe, defaults, SIZE } from "../src/core/config"
import { key, Grid } from "../src/mapping/grid"
import { initPhysics, Physics } from "../src/physics/engine"
import { Land } from "../src/terrain/land"
import { Stream } from "../src/world/stream"

// Component pressure test. Move the load window with no physics steps, no
// robot decisions and no synthetic driving metrics. A separate Grid exercises
// mask eviction with one address per tile. It never enters a Simulation.
const out = process.argv[2] ?? "experiments/runs/capacity-" + Date.now()
mkdirSync(out, { recursive: true })
const started = new Date().toISOString(),
  start = performance.now()
const steps = 3200,
  interval = 100
await initPhysics()
const land = new Land({ ...defaults, seed: 73503 })
const phy = new Physics(land)
const stream = new Stream(phy, (seed) => baseRecipe(0.4, seed))
const map = new Grid()
const samples = []
let maxShapes = 0,
  maxBodies = 0
try {
  for (let i = 0; i <= steps; i++) {
    const location = { x: i * SIZE, z: 0 }
    assert(stream.sync(location))
    assert.equal(stream.chunks.size, 9)
    assert.equal(stream.created, 9 + 3 * i)
    assert.equal(stream.specs.size, Math.min(8192, stream.created))
    assert.equal(phy.floors.size, 9)
    assert.equal(phy.solids.size, stream.objects.length)
    assert.equal(phy.materials.size, stream.objects.length)
    assert.equal(phy.world.colliders.len(), stream.objects.length + 10)
    assert.equal(phy.world.bodies.len(), stream.movers().length + 1)
    maxShapes = Math.max(maxShapes, phy.world.colliders.len())
    maxBodies = Math.max(maxBodies, phy.world.bodies.len())
    for (const c of stream.chunks.values()) {
      assert.equal(stream.specs.get(c.key), c.recipe)
      if (i === 0 || c.i === i + 1) map.penalize(key(c.i * SIZE, c.j * SIZE), 0)
    }
    assert.equal(map.archive.size, Math.min(4096, stream.created))
    if (i % interval === 0) {
      const m = process.memoryUsage()
      samples.push({
        i,
        created: stream.created,
        active: stream.chunks.size,
        recipes: stream.specs.size,
        masks: map.archive.size,
        shapes: phy.world.colliders.len(),
        bodies: phy.world.bodies.len(),
        rss: m.rss,
        heapUsed: m.heapUsed,
        wall: (performance.now() - start) / 1000,
      })
      if (i % 800 === 0)
        console.log(
          "Windows",
          i + 1,
          "loaded",
          stream.created,
          "recipes",
          stream.specs.size,
          "masks",
          map.archive.size,
        )
    }
  }
  assert(!map.archive.has("0,0"))
  assert(!stream.specs.has("0,0"))
  // The masks survive a round trip. Old evicted addresses are counted anew.
  const state = map.save()
  const recent = key((steps + 1) * SIZE, 0)
  const restored = new Grid({ ...state, entries: [], previous: null })
  const baseline = restored.area
  restored.penalize(recent, 1)
  const recentDelta = restored.area - baseline
  assert.equal(recentDelta, 0)
  restored.penalize(key(0, 0), 1)
  assert.equal(restored.area, baseline + 1)
  assert.equal(restored.archive.size, 4096)
  assert(stream.sync({ x: 0, z: 0 }))
  assert(stream.specs.has("0,0"))
  assert.equal(stream.specs.size, 8192)
  assert.equal(stream.chunks.size, 9)
  for (const c of stream.chunks.values()) phy.detach(c)
  assert.equal(phy.world.colliders.len(), 1)
  assert.equal(phy.world.bodies.len(), 1)
  for (const m of [phy.floors, phy.solids, phy.materials, phy.movers]) assert.equal(m.size, 0)
  const result = {
    started,
    wallSeconds: (performance.now() - start) / 1000,
    seed: land.config.seed,
    steps,
    interval,
    scope: "Window and mask capacity only. No robot travel or planner calls.",
    maxShapes,
    maxBodies,
    samples,
    returnToOrigin: {
      created: stream.created,
      recipes: stream.specs.size,
      maskCount: restored.archive.size,
      recentDelta,
      evictedDelta: restored.area - baseline - recentDelta,
    },
    afterDetach: {
      colliders: phy.world.colliders.len(),
      bodies: phy.world.bodies.len(),
      obstacles: phy.solids.size,
    },
  }
  writeFileSync(join(out, "capacity.json"), JSON.stringify(result, null, 2), { flag: "wx" })
  console.log("All checks passed", result.wallSeconds, result.afterDetach, out)
} finally {
  phy.close()
}

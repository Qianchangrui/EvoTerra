import { mkdirSync, writeFileSync } from "node:fs"
import { gzipSync } from "node:zlib"
import assert from "node:assert/strict"
import { performance } from "node:perf_hooks"
import { Simulation, type Experience } from "../src/simulation/simulation"
import { initPhysics } from "../src/physics/engine"
import { point } from "../src/mapping/grid"
import { obstacle } from "../src/world/generate"
import { dist } from "../src/core/math"
import { challenges, SIZE, BIOMES, type Biome } from "../src/core/config"
import { csv, report } from "../src/experiments/export"
import { heldOut, reserved, training } from "../src/experiments/protocol"

const study = process.argv[2] === "--study"
const out = study
  ? (process.argv[3] ?? "experiments/runs/passages-" + Date.now())
  : (process.argv[2] ?? ".local/probes")
mkdirSync(out, { recursive: true })
const extended: {
  adaptive: boolean
  seed: number
  biome: Biome
  open: ReturnType<typeof walkGenerator>
  trapped: ReturnType<typeof walkGenerator>
}[] = []
const stamp = new Date().toISOString()
const start = performance.now()
await initPhysics()
function drive(dynamic: boolean) {
  const sim = new Simulation({ events: false, planner: dynamic ? "D* Lite" : "A*" })
  try {
    if (!dynamic) sim.phy.insert(obstacle(sim.land, "test-crate", "crate", 0, -6, 3, 2, 2))
    sim.run(dynamic ? 0.8 : 0.1)
    const original = sim.pilot.path.map(point),
      goal = point(sim.pilot.goal!)
    if (dynamic) {
      assert(sim.obstruct())
      assert.deepEqual(original, sim.pilot.path.map(point))
    }
    sim.advance()
    const route = sim.pilot.path.map(point)
    if (dynamic) assert.notDeepEqual(original, route)
    const first = sim.stats.plans[sim.config.planner]
    const repairs = first.repairs
    for (let i = 0; i < 210 && !sim.stats.success; i++) sim.advance()
    const miss = dist(goal, sim.phy.pose())
    assert(miss < 1.5 && sim.stats.success === 1 && sim.stats.collisions === 0)
    return {
      planner: sim.config.planner,
      goal,
      original,
      route,
      repairs,
      elapsed: sim.t,
      miss,
      distance: sim.stats.distance,
      collisions: sim.stats.collisions,
      trace: sim.stats.trajectory,
      events: sim.stats.logs,
    }
  } finally {
    sim.close()
  }
}
// Generator-only sweep. Advance the streaming window, never the rover body.
// Count passages after obstacle placement and connectivity relaxation. A recipe
// can lose a wall to an existing building or to the local connectivity check.
function walkGenerator(adaptive: boolean, prior: Experience, seed = 42, biome: Biome = "Grassland") {
  const sim = new Simulation({ seed, biome, adaptive, events: false }, undefined, structuredClone(prior))
  try {
    const cells = []
    for (let i = 1; i <= 104; i++) {
      sim.stream.sync({ x: i * SIZE, z: 0 })
      assert.equal(sim.stream.chunks.size, 9)
      for (const c of sim.stream.chunks.values()) {
        if (c.i !== i + 1) continue
        const pairs: number[] = []
        // The engineered pairs have a 2.10 x 2.65 m footprint. Both
        // elements must still have physical colliders with the same z.
        const rails = c.obstacles.filter((b) => b.w === 2.1 && b.d === 2.65)
        for (let a = 0; a < rails.length; a++) {
          const left = rails[a]
          assert(sim.phy.solids.has(left.id))
          for (const right of rails.slice(a + 1))
            if (left.z === right.z) {
              pairs.push(Math.abs(right.x - left.x) - (left.w + right.w) / 2)
            }
        }
        if (c.recipe.passageWidth !== undefined)
          assert(pairs.every((w) => Math.abs(w - c.recipe.passageWidth!) < 1e-6))
        cells.push({
          id: c.key,
          biome: c.biome,
          source: c.recipe.source,
          challenge: c.recipe.challenge,
          requested: c.recipe.passageWidth,
          reachable: c.reachable,
          gaps: pairs,
        })
      }
    }
    assert.equal(cells.length, 312)
    return {
      cells,
      narrow: cells.filter((c) => c.challenge === "Narrow").length,
      passages: cells.filter((c) => c.gaps.length >= 2).length,
      belowThreshold: cells.filter((c) => c.gaps.filter((w) => w < 3.9).length >= 2).length,
    }
  } finally {
    sim.close()
  }
}
function series(adaptive: boolean) {
  let previous: Experience | undefined
  let control: Experience | undefined
  const openRuns = []
  const cases = []
  for (let i = 0; i < 5; i++) {
    // Same start and duration, without the cul-de-sac. Keep the recipe
    // bank populated in both branches so retest availability is matched.
    const open = new Simulation({ seed: 50 + i, events: false, adaptive }, undefined, control)
    try {
      open.run(1.3)
      // Seed 52 has a natural unknown planning failure in the unmodified
      // scene. Keep the incident and check that it contributes no evidence.
      openRuns.push({
        seed: 50 + i,
        failures: open.stats.memory.map((f) => ({
          t: f.t,
          symptom: f.symptom,
          cause: f.cause,
          challenge: f.challenge,
        })),
        exposures: open.curriculum.state.history.length,
      })
      assert.equal(open.curriculum.state.history.length, 0)
      assert(open.stats.memory.every((f) => f.cause === "Unknown" && f.challenge == null))
      control = open.carryExperience()
    } finally {
      open.close()
    }
    const sim = new Simulation({ seed: 50 + i, events: false, adaptive }, undefined, previous)
    try {
      const w = 1.64 + 0.048 * i
      const walls = [
        ...[-w, w].map((x) => obstacle(sim.land, "side" + x, "barrier", x, 0, 0.42, 7, 2)),
        obstacle(sim.land, "end", "barrier", 0, -1.43, 3.9, 0.54, 2),
      ]
      for (const wall of walls) {
        sim.phy.insert(wall)
        sim.events.objects.push(wall)
      }
      sim.events.active = "Controlled passage"
      if (adaptive && i === 4) {
        // No observations or decisions from this final scene have occurred.
        const state = sim.snapshot()
        assert(state.tick === 0 && state.stats.failures === 0 && state.curriculum.stats.Narrow.failures === 4)
        writeFileSync(out + "/passage.json.gz", gzipSync(JSON.stringify(state)))
      }
      sim.run(1.3)
      const f = sim.stats.memory[0]
      assert(f.cause === "Narrow passage failure" && sim.phy.pose().z > 1.66)
      cases.push({
        seed: sim.config.seed,
        gap: 2 * w - 0.42,
        measured: f.width,
        symptom: f.symptom,
        cause: f.cause,
        action: f.action,
        displacementZ: sim.phy.pose().z - 1,
        targetShare: sim.curriculum.probabilities().Narrow,
      })
      previous = sim.carryExperience()
    } finally {
      sim.close()
    }
  }
  assert(previous && control)
  const open = walkGenerator(adaptive, control)
  const trapped = walkGenerator(adaptive, previous)
  // Reserve eight additional worlds for a spatial check of the same geometry
  // criterion. Do not select a subset based on whether the changes help.
  if (study)
    for (const [i, biome] of BIOMES.entries()) {
      const seed = 76001 + i
      assert(!reserved(seed) && !training.some((s) => s.seed === seed))
      const a = walkGenerator(adaptive, control, seed, biome)
      const b = walkGenerator(adaptive, previous, seed, biome)
      assert.deepEqual(
        a.cells.map((c) => [c.id, c.biome]),
        b.cells.map((c) => [c.id, c.biome]),
      )
      if (!adaptive) assert.deepEqual(a, b)
      extended.push({ adaptive, seed, biome, open: a, trapped: b })
      console.log(seed, biome, adaptive, a.belowThreshold, b.belowThreshold)
    }
  assert.deepEqual(
    open.cells.map((c) => c.id),
    trapped.cells.map((c) => c.id),
  )
  if (adaptive) {
    assert(trapped.passages > open.passages)
    assert(trapped.belowThreshold > open.belowThreshold)
  } else assert.deepEqual(open, trapped)
  const sim = new Simulation({ adaptive }, undefined, previous)
  try {
    const recipes = Array.from({ length: 2000 }, (_, i) => sim.curriculum.choose(i))
    const sources = Object.fromEntries(
      ["Targeted", "Diverse", "Retest", "Base"].map((k) => [k, recipes.filter((r) => r.source === k).length]),
    )
    const counts = Object.fromEntries(
      challenges.map((k) => [k, recipes.filter((r) => r.challenge === k).length]),
    )
    return {
      adaptive,
      cases,
      sources,
      counts,
      probabilities: sim.curriculum.probabilities(),
      generated: { openRuns, open, trapped },
    }
  } finally {
    sim.close()
  }
}
const detour = drive(true),
  staticDrive = drive(false)
const narrow = [series(false), series(true)]
const live = new Simulation()
live.run(110)
const state = live.snapshot(),
  restored = new Simulation({}, JSON.parse(JSON.stringify(state)))
assert.deepEqual(live.learner.state, restored.learner.state)
assert.deepEqual(live.curriculum.state, restored.curriculum.state)
assert.deepEqual(live.stats.memory, restored.stats.memory)
const { metrics, counters, policy } = report(live)
const recovery = {
  area: restored.metrics.area,
  policy: restored.learner.state.trials,
  failures: restored.stats.memory.length,
}
restored.run(2)
const result = {
  stamp,
  wallSeconds: (performance.now() - start) / 1000,
  detour,
  staticDrive,
  narrow,
  metrics,
  counters,
  learning: policy.updates,
  restored: recovery,
  continuedTo: restored.t,
  testSeeds: heldOut,
}
writeFileSync(out + "/probes.json", JSON.stringify(result, null, 2))
if (study) {
  const rows = extended.map(({ adaptive, seed, biome, open, trapped }) => ({
    adaptive,
    seed,
    biome,
    locations: open.cells.length,
    openRecipes: open.narrow,
    trappedRecipes: trapped.narrow,
    openPairs: open.passages,
    trappedPairs: trapped.passages,
    openBelow: open.belowThreshold,
    trappedBelow: trapped.belowThreshold,
    gain: trapped.belowThreshold - open.belowThreshold,
  }))
  writeFileSync(out + "/spatial.csv", csv(rows), { flag: "wx" })
  writeFileSync(
    out + "/spatial.json.gz",
    gzipSync(JSON.stringify({ stamp, wallSeconds: result.wallSeconds, extended })),
    { flag: "wx" },
  )
  console.log("Study saved in", out)
}
console.log(
  "Dynamic",
  detour.elapsed,
  "Static",
  staticDrive.elapsed,
  "Reached",
  metrics.goals,
  "Crossings",
  counters.crossings,
)
console.log(
  narrow.map((r) => ({
    adaptive: r.adaptive,
    p: r.probabilities.Narrow,
    draws: r.counts.Narrow,
    sources: r.sources,
    generated: [r.generated.open.passages, r.generated.trapped.passages],
    belowThreshold: [r.generated.open.belowThreshold, r.generated.trapped.belowThreshold],
  })),
)
live.close()
restored.close()

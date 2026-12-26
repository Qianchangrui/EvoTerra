import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, readdirSync, appendFileSync, writeFileSync } from "node:fs"
import { resolve, join } from "node:path"
import { parseArgs } from "node:util"
import { gunzipSync } from "node:zlib"
import { BIOMES } from "../src/core/config"
import { reserved, training } from "../src/experiments/protocol"
import { csv } from "../src/experiments/export"
import { frontierWindow } from "../src/exploration/frontiers"
import { point } from "../src/mapping/grid"
import { initPhysics } from "../src/physics/engine"
import { Simulation, type Snapshot } from "../src/simulation/simulation"

const { values } = parseArgs({
  options: { out: { type: "string" }, desert: { type: "boolean" } },
})
const label = values.desert ? "desert-pair" : "frontiers"
const dir = resolve(values.out ?? "experiments/runs/" + label + "-" + Date.now())
const raw = values.desert ? readFileSync("experiments/evidence/desert.json.gz") : null
const duration = raw ? 900 : 1800
const checkpoint = raw ? createHash("sha256").update(raw).digest("hex") : null
const started = new Date().toISOString(),
  start = performance.now()
mkdirSync(dir, { recursive: true })
assert.equal(readdirSync(dir).length, 0, "Use an empty output directory")
await initPhysics()

function drive(index: number, archiveGain: boolean) {
  // Parse independently per branch. The simulator mutates the restored tables.
  const snapshot: Snapshot | undefined = raw ? JSON.parse(gunzipSync(raw).toString("utf8")) : undefined
  if (snapshot) {
    assert.equal(snapshot.tick, 84300 * 60)
    assert.equal(snapshot.config.seed, 31415)
    snapshot.config.archiveGain = archiveGain
  }
  const s = new Simulation(
    {
      seed: 66501 + index,
      biome: BIOMES[index],
      planner: "D* Lite",
      adaptive: false,
      learning: false,
      events: false,
      evaluation: true,
      archiveGain,
    },
    snapshot,
  )
  try {
    const { seed, biome } = s.config
    assert(!reserved(seed) && !training.some((x) => x.seed === seed))
    assert.equal(s.pilot.archiveGain, archiveGain)
    const signature = createHash("sha256")
      .update(
        JSON.stringify(
          [...s.stream.chunks.values()].map((c) => [
            c.recipe,
            c.obstacles,
            Array.from(s.land.mesh(c.i, c.j).xyz),
          ]),
        ),
      )
      .digest("hex")
    const initial = s.metrics,
      grid = s.pilot.grid,
      base = s.t
    let lastGain = 0,
      longest = 0,
      previousArea = grid.area,
      firstGain: number | null = null
    let selected = 0,
      empty = 0,
      discounted = 0
    const trace: number[][] = [],
      targets: number[][] = []
    for (let tick = 1; tick <= duration * 10; tick++) {
      s.advance()
      if (grid.area > previousArea) {
        firstGain ??= tick / 10
        previousArea = grid.area
        lastGain = tick
      }
      longest = Math.max(longest, tick - lastGain)
      // since changes on assignment only, never on a repair to the same goal.
      if (s.pilot.goal !== null && s.pilot.since === s.t) {
        const k = s.pilot.goal
        const local = frontierWindow(grid, k).gain,
          fresh = frontierWindow(grid, k, true).gain
        assert(fresh <= local && local > 0)
        selected++
        if (fresh === 0) empty++
        if (fresh < local) discounted++
        if (snapshot) {
          const { x, z } = point(k)
          targets.push([tick / 10, x, z, local, fresh])
        }
      }
      if (tick % 100 === 0)
        trace.push([
          tick / 10,
          grid.area - initial.area,
          s.stats.distance - initial.distance,
          s.stats.collisions - initial.collisions,
          s.stats.success - initial.goals,
        ])
    }
    if (!snapshot) {
      assert.equal(s.learner.state.trials, 0)
      assert.equal(s.curriculum.state.draws, 0)
    }
    const m = s.metrics
    assert.equal(m.simulationSeconds, base + duration)
    const distance = m.distance - initial.distance,
      contacts = m.collisions - initial.collisions
    const row = {
      seed,
      biome: snapshot ? snapshot.obs!.surface.biome : biome,
      signature,
      archiveGain,
      base,
      duration,
      area: m.area - initial.area,
      distance,
      contacts,
      per100m: distance > 0 ? (100 * contacts) / distance : null,
      goals: m.goals - initial.goals,
      failures: m.failures - initial.failures,
      rollovers: m.rollovers - initial.rollovers,
      longestFlatSeconds: longest / 10,
      firstGain,
      selected,
      empty,
      discounted,
    }
    return { row, trace, targets, config: s.config }
  } finally {
    s.close()
  }
}

export type FrontierEpisode = ReturnType<typeof drive>
const episodes: FrontierEpisode[] = []
for (let i = 0; i < (raw ? 1 : BIOMES.length); i++) {
  const pair = []
  for (const flag of i % 2 ? [true, false] : [false, true]) {
    const episode = drive(i, flag)
    episodes.push(episode)
    appendFileSync(join(dir, "episodes.jsonl"), JSON.stringify(episode) + "\n")
    pair.push(episode)
    const r = episode.row
    console.log(r.seed, r.biome, r.archiveGain, r.area, r.contacts, r.longestFlatSeconds, r.empty, r.selected)
  }
  assert.equal(pair[0].row.signature, pair[1].row.signature)
  assert.deepEqual({ ...pair[0].config, archiveGain: true }, { ...pair[1].config, archiveGain: true })
}
const rows = episodes.map((e) => e.row)
const groups = [false, true].map((archiveGain) => {
  const matches = rows.filter((r) => r.archiveGain === archiveGain)
  const sum = (f: (r: (typeof matches)[number]) => number) => matches.reduce((n, r) => n + f(r), 0)
  const distance = sum((r) => r.distance),
    contacts = sum((r) => r.contacts)
  return {
    archiveGain,
    meanArea: sum((r) => r.area) / matches.length,
    contacts,
    distance,
    per100m: distance ? (contacts * 100) / distance : null,
    meanLongestFlatSeconds: sum((r) => r.longestFlatSeconds) / matches.length,
    goals: sum((r) => r.goals),
    empty: sum((r) => r.empty),
    selected: sum((r) => r.selected),
  }
})
const result = {
  started,
  wallSeconds: (performance.now() - start) / 1000,
  checkpoint,
  duration,
  traceColumns: ["elapsed", "area", "distance", "contacts", "goals"],
  targetColumns: ["elapsed", "x", "z", "local", "unseen"],
  episodes,
  groups,
}
writeFileSync(join(dir, label + ".json"), JSON.stringify(result))
writeFileSync(join(dir, label + ".csv"), csv(rows))
console.table(groups)
console.log("Output", dir)

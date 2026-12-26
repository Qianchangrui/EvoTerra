import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import assert from "node:assert/strict"
import { initPhysics } from "../src/physics/engine"
import { Simulation } from "../src/simulation/simulation"
import { readTrace, inspectTrace } from "./trace"

// Independent unpaced Node replay. Index by control tick so the asynchronous
// Chrome counter is compared at its exact published time, never the nearest
// wall-clock sample. No renderer, UI settings, autosaves or prior state.
const keys = [
  "observed",
  "goals",
  "distance",
  "collisions",
  "trials",
  "crossings",
  "created",
  "localCells",
  "archive",
  "recipes",
  "events",
  "bodies",
  "shapes",
  "memory",
  "replays",
] as const
const { values } = parseArgs({
  options: {
    prepare: { type: "string" },
    reference: { type: "string" },
    out: { type: "string" },
    evidence: { type: "string", default: "experiments/evidence" },
  },
})
const start = performance.now()
async function run(ticks: number) {
  const started = new Date().toISOString()
  await initPhysics()
  const s = new Simulation({ seed: 42 })
  const data: number[][] = []
  try {
    for (let i = 0; i < ticks; i++) {
      s.advance()
      const stats = {
        ...s.counters(),
        goals: s.stats.success,
        distance: s.stats.distance,
        collisions: s.stats.collisions,
      }
      data.push(keys.map((k) => stats[k]))
      if ((i + 1) % 18000 === 0) console.log("Reference seconds", s.t)
    }
  } finally {
    s.close()
  }
  return { started, seed: 42, keys, ticks, wallSeconds: (performance.now() - start) / 1000, data }
}

if (values.prepare) {
  // Optional capture while the two longer checks are in progress.
  const reference = await run(92000)
  writeFileSync(values.prepare, JSON.stringify(reference), { flag: "wx" })
  console.log("Captured control intervals", reference.ticks, reference.wallSeconds)
} else {
  const traces = ["real-time", "browser-soak"].map((name) => {
    const raw = readTrace(join(values.evidence, name + ".jsonl"))
    const trace = inspectTrace(raw)
    assert(trace.wall >= 1800)
    return { name, raw, trace }
  })
  const last = Math.max(...traces.map((t) => Math.round(t.trace.simulationSeconds * 10)))
  const reference: Awaited<ReturnType<typeof run>> = values.reference
    ? JSON.parse(readFileSync(values.reference, "utf8"))
    : await run(last)
  assert.deepEqual(reference.keys, keys)
  assert.equal(reference.seed, 42)
  assert(reference.ticks >= last && reference.data.length === reference.ticks)
  const comparisons = traces.map(({ name, raw, trace }) => {
    const rows = raw.map((row) => {
      const t = row.t ?? row.sim,
        step = Math.round(t * 10)
      assert(Math.abs(step - t * 10) < 1e-6)
      const ref = reference.data[step - 1]
      const observed = keys.map((k) => row[k])
      assert(ref.every(Number.isFinite) && observed.every(Number.isFinite))
      const different = keys.filter((k, i) => Math.abs(ref[i] - observed[i]) > (k === "distance" ? 1e-6 : 0))
      return { step, reference: ref, different, distanceError: Math.abs(ref[2] - row.distance) }
    })
    const match = rows.filter((r) => r.different.length === 0).length
    return {
      name,
      started: trace.started,
      samples: trace.samples,
      match,
      firstMismatch: rows.find((r) => r.different.length)?.step ?? null,
      maxDistanceError: Math.max(...rows.map((r) => r.distanceError)),
      rows,
    }
  })
  const { data: _, ...meta } = reference
  const output = values.out ?? "experiments/runs/parity-" + Date.now()
  mkdirSync(output, { recursive: true })
  writeFileSync(join(output, "clock-parity.json"), JSON.stringify({ ...meta, comparisons }, null, 2), {
    flag: "wx",
  })
  for (const c of comparisons)
    console.log(
      c.name,
      c.match,
      "/",
      c.samples,
      "first differing tick",
      c.firstMismatch,
      "max error",
      c.maxDistanceError,
    )
  console.log("Output", output)
}

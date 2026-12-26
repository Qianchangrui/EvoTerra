import assert from "node:assert/strict"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { DT, defaults } from "../src/core/config"
import { csv } from "../src/experiments/export"
import { initPhysics, Physics } from "../src/physics/engine"
import { stopped } from "../src/robot/interfaces"
import { Land, type Surface } from "../src/terrain/land"
import { generate } from "../src/world/generate"

// Cold starts keep the suspension contacts and Rapier caches live at the command change.
// Assert equality of every starting wheel and body state within each launch-speed group.
const started = new Date().toISOString()
const land = new Land({ ...defaults, biome: "Warehouse", seed: 42 })
const floor = { ...generate(land, 0, 0), obstacles: [] }
const initial: Surface = {
  biome: "Warehouse",
  road: 1,
  slope: 0,
  mu: 0.93,
  drag: 0.046,
  material: "Concrete",
}
const threshold = 0.05
const holdSteps = Math.round(0.5 / DT)
await initPhysics()
function run(command: number, mu: number) {
  const p = new Physics(land)
  try {
    p.attach(floor)
    const speed = () => {
      const v = p.body.linvel()
      return Math.hypot(v.x, v.z)
    }
    for (let i = 0; i < 60; i++) p.step(stopped(), initial)
    for (let i = 0; i < 120; i++) p.step({ speed: command, turn: 0 }, initial)
    const launch = p.snapshot(),
      startSpeed = speed()
    assert(launch.wheels.every((w) => w.contact))
    const surface = { ...initial, mu }
    const trace = []
    let quiet = 0
    for (let step = 1; step <= 360; step++) {
      p.step(stopped(), surface)
      const { x, z } = p.pose()
      assert(Math.max(Math.abs(x), Math.abs(z)) < 14 && Math.abs(land.height(x, z)) < 1e-6)
      const velocity = speed()
      trace.push({
        step,
        speed: velocity,
        distance: Math.hypot(x - launch.pose.x, z - launch.pose.z),
        slip: p.slip,
      })
      quiet = velocity < threshold ? quiet + 1 : 0
      if (quiet === holdSteps) break
    }
    assert.equal(quiet, holdSteps)
    assert(!p.impact && p.wheels.every((w) => w.contact))
    const stop = trace[trace.length - holdSteps]
    const row = {
      command,
      mu,
      startSpeed,
      stopSeconds: stop.step * DT,
      stopMetres: stop.distance,
      peakSlip: Math.max(...trace.map((r) => r.slip)),
    }
    return { launch, row, trace }
  } finally {
    p.close()
  }
}
const runs = [1, 2, 3].flatMap((command) => {
  const group = [0.93, 0.45, 0.22, 0.11].map((mu) => run(command, mu))
  for (const r of group) assert.deepEqual(r.launch, group[0].launch)
  assert(group[3].row.stopMetres > group[0].row.stopMetres)
  return group
})
const out = process.argv[2] ?? "experiments/runs/braking-" + Date.now()
mkdirSync(out, { recursive: true })
const rows = runs.map((r) => r.row)
const data = {
  started,
  seed: 42,
  dt: DT,
  initial,
  settleSteps: 60,
  driveSteps: 120,
  threshold,
  holdSteps,
  runs,
}
writeFileSync(join(out, "braking.json"), JSON.stringify(data), { flag: "wx" })
writeFileSync(join(out, "braking.csv"), csv(rows), { flag: "wx" })
console.table(rows)
console.log("Output", out)

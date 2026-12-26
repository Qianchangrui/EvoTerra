import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import assert from "node:assert/strict"
import { generate } from "../src/world/generate"
import { Land } from "../src/terrain/land"
import type { Snapshot } from "../src/simulation/simulation"
import { validateSnapshot } from "../src/storage/validate"

// Static regeneration audit. The stored recipes bind the seed, difficulty,
// template variation and any measured width to the original location.
// Actor positions after motion and scheduler events are intentionally excluded.
const dir = process.argv[2]
if (!dir) throw Error("Specify a headless run directory")
const s: Snapshot = JSON.parse(readFileSync(join(dir, "checkpoint.json"), "utf8"))
validateSnapshot(s)
const land = new Land(s.config)
const hash = createHash("sha256")
let minimum = 1,
  belowTarget = 0,
  disconnected = 0,
  obstacles = 0
const seen = new Set<string>()
for (const [key, recipe] of s.stream.specs) {
  assert(!seen.has(key))
  seen.add(key)
  const [i, j] = key.split(",").map(Number)
  const c = generate(land, i, j, recipe)
  const mesh = land.mesh(i, j)
  assert.equal(c.key, key)
  minimum = Math.min(minimum, c.reachable)
  if (c.reachable < 0.64) belowTarget++
  if (c.reachable === 0) disconnected++
  obstacles += c.obstacles.length
  hash.update(JSON.stringify(c)).update(Buffer.from(mesh.xyz.buffer)).update(Buffer.from(mesh.idx.buffer))
}
const proof = {
  seed: s.config.seed,
  t: s.tick / 60,
  retained: seen.size,
  created: s.stream.created,
  allRetained: s.stream.created === seen.size,
  obstacles,
  minimum,
  belowTarget,
  disconnected,
  sha256: hash.digest("hex"),
}
const result = JSON.stringify(proof, null, 2)
if (process.argv[3]) writeFileSync(process.argv[3], result, { flag: "wx" })
console.log(result)

import { defaults } from "../src/core/config"
import { Land } from "../src/terrain/land"
import { generate, obstacle } from "../src/world/generate"
import { initPhysics, Physics } from "../src/physics/engine"
import assert from "node:assert/strict"
await initPhysics()
const land = new Land(defaults),
  phy = new Physics(land)
const chunk = generate(land, 0, 0)
phy.attach({ ...chunk, obstacles: [obstacle(land, "test", "barrier", 0, -9, 8, 1, 2)] })
let moving = 0,
  braking = 0
for (let i = 0; i < 720; i++) {
  phy.step(
    { speed: i < 60 || (i >= 190 && i < 280) ? 0 : i < 500 ? 3 : -1.5, turn: i > 550 ? 1 : 0 },
    land.surface(phy.pose(), "Clear"),
  )
  if (i === 189) moving = phy.body.linvel().z
  if (i === 270) braking = phy.body.linvel().z
  if (i % 60 === 59) {
    const p = phy.pose()
    console.log((i + 1) / 60, ...[p.x, p.y, p.z, p.yaw, phy.slip].map((v) => v.toFixed(2)), phy.collided)
  }
}
assert(moving < -2.5 && Math.abs(braking) < 0.05)
assert(phy.impact && phy.pose().z > -7.5)
assert(Math.abs(phy.pose().yaw) < 2.5)
phy.close()

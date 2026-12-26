import { defaults } from "../src/core/config"
import { Land } from "../src/terrain/land"
import { generate, obstacle } from "../src/world/generate"
import { initPhysics, Physics } from "../src/physics/engine"
import { Pilot } from "../src/navigation/pilot"
import { Sensors } from "../src/sensors/suite"
import { point } from "../src/mapping/grid"
import { stopped } from "../src/robot/interfaces"
await initPhysics()
const land = new Land(defaults),
  phy = new Physics(land),
  pilot = new Pilot(defaults.planner),
  sensors = new Sensors(defaults, phy)
for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) phy.attach(generate(land, x, z))
let cmd = stopped()
for (let i = 0; i < 600; i++) {
  const t = i / 10,
    s = land.surface(phy.pose(), "Clear")
  for (let j = 0; j < 6; j++) phy.step(cmd, s)
  const o = sensors.observe(phy, t, s, "Clear")
  cmd = pilot.cycle(o, (n) =>
    console.log(
      t,
      n.kind,
      n.kind === "failure"
        ? n.symptom
        : n.kind === "log"
          ? n.message
          : n.kind === "plan"
            ? [n.ok, n.reused, n.expanded]
            : "",
    ),
  )
  if (i === 8 && pilot.path.length > 6) {
    const b = point(pilot.path[Math.floor(0.65 * pilot.path.length)])
    phy.insert(obstacle(land, "roadblock", "crate", b.x, b.z, 2, 2, 2))
  }
  if (i % 10 === 0)
    console.log(
      t,
      pilot.mode,
      [o.pose.x, o.pose.z, o.pose.yaw, cmd.speed, cmd.turn].map((v) => +v.toFixed(1)),
      pilot.goal !== null ? point(pilot.goal) : null,
      pilot.grid.area,
    )
  if (Math.abs(o.pose.x) > 35 || Math.abs(o.pose.z) > 35) break
}
phy.close()

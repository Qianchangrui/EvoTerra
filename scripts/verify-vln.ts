import assert from "node:assert/strict"
import { resolve } from "node:path"
import { existsSync } from "node:fs"
import { initPhysics } from "../src/physics/engine"
import { Drive } from "../src/vln/body"
import { digest, results } from "./vln/discovery"
import { listRuns, loadForAudit } from "./vln/files"
import { packet, depotLaser } from "./vln/run"
import { makePacket } from "../src/vln/inputs"
import { roles, type Bundle } from "../src/vln/protocol"

export async function verifyMotion(bundle: Bundle) {
  await initPhysics()
  let actions = 0,
    ticks = 0,
    verifiedInputs = 0
  for (const pair of bundle.pairs)
    for (const role of roles) {
      const drive = new Drive(pair.task),
        e = pair[role]
      try {
        const input = packet(drive, pair.task.instruction, 0)
        assert.equal(digest(input.rgb + "." + input.depth_mm), e.firstImage)
        for (const d of e.decisions) {
          const { inputHash, sensors, laser, ...measurement } = d
          if (inputHash) {
            const frame = d.step === 0 ? input : packet(drive, pair.task.instruction, d.step, sensors)
            if (sensors) {
              assert.deepEqual(sensors, bundle.agents[role].sensors)
              assert.deepEqual(laser, sensors.includes("lidar") ? depotLaser(drive, d.step) : undefined)
            }
            const actual = sensors
              ? makePacket(frame.instruction, d.step, frame.max_steps, frame, { ...frame, ...laser }, sensors)
              : frame
            assert.equal(
              digest(JSON.stringify(actual)),
              inputHash,
              pair.task.id + " step " + d.step + " input changed",
            )
            verifiedInputs++
          }
          assert.deepEqual(drive.execute(d.step, d.action, d.ms), measurement)
          actions++
          ticks += d.ticks
        }
        assert.equal(drive.rolled, e.reason === "rollover")
        assert.deepEqual(drive.pose(), e.final)
      } finally {
        drive.close()
      }
    }
  return { run: bundle.run, pairs: bundle.pairs.length, actions, ticks, verifiedInputs }
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/verify-vln.ts")) {
  const folder = process.argv[2] ?? resolve(results, listRuns()[0]?.id ?? "empty")
  if (!existsSync(folder)) throw Error("Run npm run vln first or supply a finished run directory.")
  const data = loadForAudit(folder)
  console.log("Verified reports and physical replay", await verifyMotion(data))
}

import assert from "node:assert/strict"
import { projection, type DepthFrame } from "../src/experiments/rgbd"

// A fixed central patch in the flat seed-42 warehouse launch area. Its floor
// has y=0, independent of the shader and of the exporter's camera transform.
export function checkDepth(frame: DepthFrame, cloud: Buffer) {
  const unproject = projection(frame)
  const { width, height } = frame
  assert.equal(width, 512)
  assert.equal(height, 288)
  const residuals: number[] = []
  for (let y = 190; y < 240; y++)
    for (let x = 220; x < 292; x++) {
      const p = unproject(y * width + x)
      assert(p, "Missing depth at the warehouse floor")
      residuals.push(Math.abs(p.y) * 1000)
    }
  residuals.sort((a, b) => a - b)
  const median = residuals[Math.floor(residuals.length / 2)]
  const p95 = residuals[Math.floor(residuals.length * 0.95)]
  const worst = residuals.at(-1)!
  const valid = frame.axialDepthMm.filter(Boolean).length
  const end = cloud.indexOf("end_header\n") + 11
  assert(
    end > 11 &&
      cloud
        .subarray(0, end)
        .toString()
        .includes("element vertex " + valid + "\n"),
  )
  assert.equal(cloud.byteLength - end, valid * 15)
  let index = end,
    checked = 0
  for (let i = 0; i < frame.axialDepthMm.length; i++) {
    const p = unproject(i)
    if (!p) continue
    if (checked % 83 === 0) {
      for (const [j, value] of [p.x, p.y, p.z].entries())
        assert(Math.abs(cloud.readFloatLE(index + j * 4) - value) < 0.000005)
    }
    index += 15
    checked++
  }
  const result = {
    fixture: "Warehouse at launch",
    seed: frame.seed,
    time: frame.cameraTime,
    patch: [220, 190, 292, 240],
    pixels: residuals.length,
    medianAbsFloorErrorMm: median,
    p95AbsFloorErrorMm: p95,
    maxAbsFloorErrorMm: worst,
    cloudVertices: checked,
  }
  console.log("Depth check", result)
  assert(median < 5 && p95 < 10, "Unexpected ground plane depth")
  return result
}

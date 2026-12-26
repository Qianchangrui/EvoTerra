import { test, expect } from "vitest"
import { projection, pointCloud } from "../src/experiments/rgbd"

const frame = {
  width: 3,
  height: 1,
  verticalFovDegrees: 90,
  cameraToWorldColumnMajor: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 4, 3, 2, 1],
  seed: 32,
  cameraTime: 0.5,
  axialDepthMm: [1000, 2000, 0],
}
test("RGB-D uses camera-axis depth and pixel centers with a column-major transform", () => {
  const unproject = projection(frame)
  expect(unproject(0)?.x).toBeCloseTo(2)
  expect(unproject(1)).toEqual({ x: 4, y: 3, z: 0 })
  expect(unproject(2)).toBeNull()
  expect(() => projection({ ...frame, axialDepthMm: [1] })).toThrow()
})
test("binary PLY has one 15-byte colored vertex per valid pixel", () => {
  const rgb = new Uint8ClampedArray([1, 2, 3, 255, 15, 60, 240, 255, 9, 9, 9, 255])
  const bytes = Buffer.from(pointCloud(frame, rgb))
  const header = bytes.indexOf("end_header\n") + 11
  expect(bytes.subarray(0, header).toString()).toContain("element vertex 2\n")
  expect(bytes.length - header).toBe(30)
  expect(bytes.readFloatLE(header + 15)).toBe(4)
  expect(bytes.readFloatLE(header + 23)).toBe(0)
  expect([...bytes.subarray(-3)]).toEqual([15, 60, 240])
  expect(() => pointCloud(frame, new Uint8ClampedArray(2))).toThrow()
})

import { test, expect } from "vitest"
import { Vector3 } from "three"
import { adjustBoom } from "../src/visualization/camera"
import type { Obstacle } from "../src/world/generate"

test("the chase view clears a pine crown even when its thin trunk misses the camera", () => {
  const body = new Vector3(0, 0, 0)
  const destination = new Vector3(-4.17, 2.73, -4.92),
    aim = new Vector3(0.17, 0.93, 1.16)
  const original = destination.clone()
  adjustBoom(body, destination, aim, [])
  expect(destination).toEqual(original)
  const tree: Obstacle = {
    id: "canopy",
    kind: "pine",
    x: -3.6,
    y: -0.7,
    z: -3.4,
    w: 0.84,
    d: 0.84,
    h: 9.9,
    style: 5,
  }
  adjustBoom(body, destination, aim, [tree])
  expect(destination.y).toBeGreaterThan(3.8)
  expect(Math.hypot(destination.x - tree.x, destination.z - tree.z)).toBeGreaterThan(2.6)
  expect(aim.z).toBeLessThan(0.8)
  expect(body.toArray()).toEqual([0, 0, 0])
})

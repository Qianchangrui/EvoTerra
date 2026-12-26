import type { Obstacle } from "./generate"

// Keep the archive inspector and the physical world in the same coordinates.
// Vertical side walls extend into the ground. An arch is a suspended beam.
export function collisionHull(o: Obstacle) {
  const h = o.kind === "arch" ? 0.52 : o.h + 0.48
  const y = o.kind === "arch" ? o.y + o.h : o.y + o.h - h / 2
  return { h, y, round: o.kind === "pine" }
}

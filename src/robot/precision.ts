import type { MotionPolicy } from "./policy"

/** Example local-policy extension. No external connection or training required. */
export const precisionPolicy: MotionPolicy = {
  id: "narrow-speed-limit",
  infer({ observation, suggested }) {
    const flank = observation.scan.some(
      (beam) => beam.hit && Math.abs(Math.cos(beam.bearing)) < 0.42 && beam.range < 1.75,
    )
    return { ...suggested, speed: flank ? Math.min(1.05, suggested.speed) : suggested.speed }
  },
}

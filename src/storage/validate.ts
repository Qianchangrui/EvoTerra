import { validateConfig } from "../core/validate.ts"
import { focusedPassage, type Recipe } from "../core/config.ts"
import type { Snapshot } from "../simulation/simulation"

export function validateSnapshot(s: Snapshot) {
  if (s?.version !== 1 || !Number.isSafeInteger(s.tick) || s.tick < 0 || s.tick % 6 !== 0)
    throw Error("Invalid snapshot version or tick")
  validateConfig(s.config)
  const { pose, wheels, angular, velocity } = s.body
  const numbers = [
    pose.x,
    pose.y,
    pose.z,
    pose.yaw,
    pose.pitch,
    pose.roll,
    pose.q.x,
    pose.q.y,
    pose.q.z,
    pose.q.w,
    angular.x,
    angular.y,
    angular.z,
    velocity.x,
    velocity.y,
    velocity.z,
    s.energy,
    s.command.speed,
    s.command.turn,
  ]
  if (
    !numbers.every(Number.isFinite) ||
    Math.abs(pose.x) >= 524287 ||
    Math.abs(pose.z) >= 524287 ||
    !Array.isArray(wheels) ||
    wheels.length !== 6 ||
    wheels.some(
      (w) =>
        ![w.speed, w.extension, w.spin, w.steering ?? 0].every(Number.isFinite) ||
        (w.steering ?? 0) < 0 ||
        (w.steering ?? 0) > Math.PI / 2,
    )
  )
    throw Error("Invalid robot state")
  const lists: [unknown, number][] = [
    [s.pilot.grid.entries, 11500],
    [s.pilot.grid.archive, 4096],
    [s.pilot.path, 11500],
    [s.stream.specs, 8192],
    [s.events.objects, 1000],
    [s.events.positions, 1100],
    [s.stats.series, 1024],
    [s.stats.trajectory, 720],
    [s.stats.beliefTrace ?? [], 720],
    [s.stats.audit?.queue ?? [], 32],
    [s.stats.memory, 240],
    [s.stats.replays, 24],
    [s.stats.logs, 160],
    [s.bandit.updates, 500],
    [s.curriculum.history, 1000],
    [s.curriculum.bank, 96],
  ]
  if (lists.some(([a, max]) => !Array.isArray(a) || a.length > max))
    throw Error("Missing or oversized simulation history")
  if (
    s.events.positions.some(
      ([key, p]) => typeof key !== "string" || !Number.isFinite(p.x) || !Number.isFinite(p.z),
    )
  )
    throw Error("Invalid moving obstacle pose")
  if (
    s.tick !== 0 &&
    (!s.obs || !s.obs.pose || !s.obs.surface || !Array.isArray(s.obs.scan) || s.obs.scan.length > 108)
  )
    throw Error("A sensor packet is required before resuming")
  if (!s.stats.plans?.["A*"] || !s.stats.plans?.["D* Lite"] || !s.bandit.table || !s.curriculum.stats)
    throw Error("Missing planner or learning table")
  const widths = s.curriculum.stats.Narrow?.widths
  const drives = s.curriculum.carriedDrives ?? 0
  if (
    !Number.isSafeInteger(drives) ||
    drives < 0 ||
    s.curriculum.history.some(
      (r) =>
        r.origin !== undefined &&
        (!Number.isSafeInteger(r.origin?.seed) ||
          !Number.isSafeInteger(r.origin?.drive) ||
          r.origin.drive < 1 ||
          r.origin.drive > drives),
    )
  )
    throw Error("Invalid curriculum source")
  if (
    widths !== undefined &&
    (!Array.isArray(widths) ||
      widths.length > focusedPassage.history ||
      widths.some((w) => !Number.isFinite(w) || w < 1.72 || w >= 3.9))
  )
    throw Error("Invalid measured passage widths")
  const invalid = (r: Recipe) =>
    !r ||
    (r.passageWidth !== undefined &&
      (r.challenge !== "Narrow" ||
        !Number.isFinite(r.passageWidth) ||
        r.passageWidth < focusedPassage.min ||
        r.passageWidth > focusedPassage.max))
  if (s.curriculum.bank.some(invalid) || s.stream.specs.some(([, r]) => invalid(r)))
    throw Error("Invalid corridor recipe")
}

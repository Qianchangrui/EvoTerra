import { dist } from "../core/math"
import { tasks, buildCustomDepotTasks, specFromTask } from "./depot"
import { evaluate } from "./score"
import { normalizeSensors } from "./inputs"
import {
  MAX_STEPS,
  PROTOCOL,
  STOP_TICKS,
  TICKS,
  parseAction,
  roles,
  suites,
  type Position,
  type Bundle,
} from "./protocol"

function check(ok: unknown, label: string): asserts ok {
  if (!ok) throw Error("Cannot verify VLN report · " + label)
}
const finite = (n: number, limit = 1e9) => Number.isFinite(n) && Math.abs(n) <= limit
const position = (p: Position) =>
  p && finite(p.x, 16) && finite(p.z, 16) && finite(p.y, 12) && finite(p.yaw, 4)
const digest = (s: string) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s)
const text = (s: string) => typeof s === "string" && s.length > 0 && s.length <= 300 && !/[\x00-\x1f]/.test(s)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export { MAX_FILE } from "./protocol"
export function validateBundle(raw: unknown): Bundle {
  const bundle = raw as Bundle
  check(
    bundle?.protocol === PROTOCOL && suites.includes(bundle.suite),
    "expected an EvoTerra Depot v1 run.json file",
  )
  check(
    text(bundle.run) && text(bundle.created) && Number.isFinite(Date.parse(bundle.created)),
    "run identifiers",
  )
  check(
    ["reuse", "isolated"].includes(bundle.processMode) &&
      finite(bundle.durationMs) &&
      bundle.durationMs >= 0 &&
      finite(bundle.timeoutMs) &&
      bundle.timeoutMs > 0,
    "timing",
  )
  const custom = bundle.suite === "custom" || bundle.customTasks !== undefined
  check(bundle.suite !== "custom" || Array.isArray(bundle.customTasks), "custom task list")
  if (custom) {
    check(Array.isArray(bundle.customTasks) && bundle.customTasks.length > 0, "custom task list")
    check(bundle.suite === "custom", "custom tasks require the custom suite")
    let rebuilt: ReturnType<typeof buildCustomDepotTasks>
    try {
      rebuilt = buildCustomDepotTasks(bundle.customTasks!.map(specFromTask))
    } catch (e) {
      throw Error("Cannot verify VLN report · custom tasks · " + (e as Error).message)
    }
    check(same(rebuilt, bundle.customTasks), "custom tasks changed")
  }
  if (bundle.customMetrics !== undefined)
    check(
      Array.isArray(bundle.customMetrics) &&
        bundle.customMetrics.length <= 64 &&
        bundle.customMetrics.every((m) => m && typeof m.id === "string" && text(m.name) && typeof m.unit === "string"),
      "custom metrics",
    )
  const expected = custom ? bundle.customTasks! : tasks(bundle.suite)
  check(Array.isArray(bundle.pairs) && bundle.pairs.length === expected.length, "incomplete paired set")
  const images = new Map<number, string>()
  for (const role of roles) {
    const agent = bundle.agents?.[role]
    check(
      agent &&
        text(agent.name) &&
        text(agent.runtime) &&
        digest(agent.sha256) &&
        finite(agent.loadMs) &&
        agent.loadMs >= 0 &&
        ["python", "javascript"].includes(agent.kind),
      "agent metadata",
    )
    if (agent.sensors !== undefined)
      check(
        same(normalizeSensors(agent.sensors), agent.sensors) &&
          (agent.sensorSource === "declared" || agent.sensorSource === "detected") &&
          (agent.instructionMode === "cached" || agent.instructionMode === "callback"),
        "sensor declaration",
      )
    const files = agent.assets
    if (files !== undefined) {
      check(Array.isArray(files) && files.length > 0 && files.length <= 64, "model files")
      for (const f of files)
        check(
          f && text(f.file) && Number.isSafeInteger(f.bytes) && f.bytes >= 0 && digest(f.sha256),
          "model file identity",
        )
      check(new Set(files.map((f) => f.file)).size === files.length, "duplicate model file")
    }
  }
  for (const [i, pair] of bundle.pairs.entries()) {
    const t = expected[i]
    check(pair?.task?.id === t.id && same(pair.task, t), t.id + " task or order changed")
    for (const role of roles) {
      const e = pair[role],
        key = t.id + " · " + role
      check(
        e && position(e.final) && digest(e.firstImage) && ["budget", "stop", "rollover"].includes(e.reason),
        key + " episode",
      )
      check(
        images.get(t.seed) === undefined || images.get(t.seed) === e.firstImage,
        key + " initial camera mismatch",
      )
      images.set(t.seed, e.firstImage)
      check(
        Array.isArray(e.decisions) && e.decisions.length >= 1 && e.decisions.length <= MAX_STEPS,
        key + " action count",
      )
      const count = e.decisions.length
      let prev: [number, number] = [t.start.x, t.start.z]
      for (const [j, d] of e.decisions.entries()) {
        const last = j === count - 1
        check(d?.inputHash === undefined || digest(d.inputHash), key + " input fingerprint")
        check(same(d?.sensors, bundle.agents[role].sensors), key + " sensor selection")
        if (d?.sensors?.includes("lidar")) {
          const l = d.laser
          check(
            l &&
              Array.isArray(l.lidar) &&
              l.lidar.length === 108 &&
              Array.isArray(l.lidar_angles) &&
              l.lidar_angles.length === 108 &&
              finite(l.lidar_max_m) &&
              l.lidar_max_m > 0 &&
              l.lidar.every((r) => finite(r) && r >= 0 && r <= l.lidar_max_m) &&
              l.lidar_angles.every((v) => finite(v, 3.142)),
            key + " laser scan",
          )
        } else check(d?.laser === undefined, key + " unexpected scan")
        check(
          d &&
            d.step === j &&
            finite(d.ms) &&
            d.ms >= 0 &&
            Number.isInteger(d.collisions) &&
            d.collisions >= 0 &&
            d.collisions <= d.ticks,
          key + " decision",
        )
        check(
          position(d.pose) && Math.hypot(d.pose.x - prev[0], d.pose.z - prev[1]) < (j === 0 ? 0.003 : 1e-6),
          key + " pose continuity",
        )
        const a = parseAction(d.action)
        check(same(a, d.action) && (!a.stop || last), key + " command")
        check(
          d.motion &&
            finite(d.motion.heading, 4) &&
            finite(d.motion.speed, 20) &&
            d.motion.collision === !!e.decisions[j - 1]?.collisions &&
            same(d.motion.previous, e.decisions[j - 1]?.action ?? null),
          key + " observation history",
        )
        const ticks = a.stop ? STOP_TICKS : TICKS
        check(
          Array.isArray(d.track) &&
            d.track.length === d.ticks &&
            d.ticks > 0 &&
            (last && e.reason === "rollover" ? d.ticks <= ticks : d.ticks === ticks),
          key + " physics ticks",
        )
        for (const p of d.track) {
          check(
            Array.isArray(p) &&
              p.length === 2 &&
              finite(p[0], 16) &&
              finite(p[1], 16) &&
              Math.hypot(p[0] - prev[0], p[1] - prev[1]) < 0.45,
            key + " body trace",
          )
          prev = p
        }
      }
      check(dist({ x: prev[0], z: prev[1] }, e.final) < 1e-6, key + " final pose")
      check(
        e.reason === "rollover" ||
          (e.reason === "stop"
            ? e.decisions[count - 1].action.stop
            : count === MAX_STEPS && !e.decisions[count - 1].action.stop),
        key + " termination",
      )
      const score = evaluate(t, e)
      if (e.customScores !== undefined)
        check(
          bundle.customMetrics &&
            e.customScores &&
            typeof e.customScores === "object" &&
            Object.entries(e.customScores).every(
              ([k, v]) =>
                bundle.customMetrics!.some((m) => m.id === k) &&
                (v === null || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))),
            ),
          key + " custom scores",
        )
      // Different JS engines may round exp or hypot by one ulp. Verify first, then
      // preserve the recorded numbers so a browser round trip is lossless.
      check(e.score && Object.keys(e.score).length === Object.keys(score).length, key + " score fields")
      for (const [k, v] of Object.entries(score)) {
        const actual = e.score?.[k as keyof typeof score]
        const rounded =
          typeof v === "number" &&
          typeof actual === "number" &&
          !Number.isInteger(v) &&
          Math.abs(actual - v) <= 1e-12 * Math.max(1, Math.abs(v))
        check(actual === v || rounded, key + " inconsistent " + k)
      }
    }
  }
  return bundle
}

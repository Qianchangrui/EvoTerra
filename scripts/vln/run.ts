import { endianness } from "node:os"
import { initPhysics } from "../../src/physics/engine"
import { Drive } from "../../src/vln/body"
import { render } from "../../src/vln/camera"
import { tasks } from "../../src/vln/depot"
import { evaluate } from "../../src/vln/score"
import {
  CAMERA,
  MAX_STEPS,
  STEP,
  PROTOCOL,
  type Bundle,
  type Controller,
  type Episode,
  type Pair,
  type Packet,
  type Sensor,
  type Role,
  type Suite,
  type Task,
  type Route,
} from "../../src/vln/protocol"
import { digest, ensureUnchanged, type Algorithm } from "./discovery"
import { Host } from "./host"
import { modelFiles } from "./assets"
import { makePacket } from "../../src/vln/inputs"
import { laser } from "../../src/sensors/suite"
import { depotEvalContext, type CustomMetricDef } from "../../src/vln/evaluators"
import { enabledEvaluators, evaluateContexts } from "./evaluators"

export type Settings = {
  id: string
  suite: Suite
  candidate: Algorithm
  baseline: Algorithm
  timeoutMs: number
  reuse: boolean
  signal: AbortSignal
  // Required for the custom suite. Built from the user's own instructions.
  customTasks?: Task[]
  // Defaults to the metrics switched on in Custom Eval.
  evaluators?: CustomMetricDef[]
  progress?: (completed: number, total: number, message: string) => void
  journal?: (task: Task, role: Role, episode: Episode) => void
}

export function packet(
  drive: Drive,
  instruction: string,
  step: number,
  sensors: Sensor[] = ["rgb", "depth_mm"],
): Packet {
  const { rgb, depth } = render(
    drive.depot,
    drive.pose(),
    sensors.includes("rgb"),
    sensors.includes("depth_mm"),
  )
  const buffer = Buffer.from(depth.buffer, depth.byteOffset, depth.byteLength)
  if (endianness() === "BE") buffer.swap16()
  const { width, height, hfov_deg } = CAMERA
  return {
    instruction,
    step,
    max_steps: MAX_STEPS,
    dt: STEP,
    ...drive.observation(),
    width,
    height,
    hfov_deg,
    rgb: Buffer.from(rgb).toString("base64"),
    depth_mm: buffer.toString("base64"),
  }
}

export function depotLaser(drive: Drive, step: number) {
  return laser(drive.physics, step * STEP, drive.physics.land.surface(drive.pose(), "Clear"), "Clear")
}
export async function probe(algorithm: Algorithm, timeout: number, signal: AbortSignal) {
  await initPhysics()
  const task = tasks("quick")[0],
    host = new Host(algorithm, timeout, signal)
  try {
    const agent = await host.start()
    await host.reset(task.instruction)
    const drive = new Drive(task)
    try {
      const input = packet(drive, task.instruction, 0, host.sensors)
      const readings = host.sensors.includes("lidar") ? { ...input, ...depotLaser(drive, 0) } : input
      const actual = makePacket(task.instruction, 0, MAX_STEPS, input, readings, host.sensors)
      const result = await host.act(actual)
      return { agent, instruction: task.instruction, ...result, inputHash: digest(JSON.stringify(actual)) }
    } finally {
      drive.close()
    }
  } finally {
    await host.close()
  }
}
export async function driveOne(host: Host, task: Task): Promise<Episode> {
  const drive = new Drive(task)
  const route: Route = { decisions: [], final: drive.pose(), reason: "budget", firstImage: "" }
  try {
    await host.reset(task.instruction)
    for (let step = 0; step < MAX_STEPS; step++) {
      // Depot v1 compares the canonical scene image once at reset as a referee
      // invariant, independent of whether either agent requests the camera.
      const input = packet(drive, task.instruction, step, step === 0 ? undefined : host.sensors)
      if (step === 0) route.firstImage = digest(input.rgb + "." + input.depth_mm)
      const scan = host.sensors.includes("lidar") ? depotLaser(drive, step) : undefined
      const actual = makePacket(task.instruction, step, MAX_STEPS, input, { ...input, ...scan }, host.sensors)
      let result
      try {
        result = await host.act(actual)
      } catch (e) {
        throw Error("decision " + step + " · " + (e as Error).message)
      }
      route.decisions.push({
        ...drive.execute(step, result.action, result.ms),
        sensors: host.sensors,
        inputHash: digest(JSON.stringify(actual)),
        ...(scan ? { laser: scan } : {}),
      })
      if (drive.rolled) {
        route.reason = "rollover"
        break
      }
      if (result.action.stop) {
        route.reason = "stop"
        break
      }
    }
    route.final = drive.pose()
    return { ...route, score: evaluate(task, route) }
  } finally {
    drive.close()
  }
}

export async function compare(settings: Settings): Promise<Bundle> {
  const { suite, candidate, baseline, signal, timeoutMs, reuse } = settings
  if (candidate.path === baseline.path) throw Error("Choose two different entry files for this comparison.")
  const started = performance.now(),
    created = new Date().toISOString()
  const tasksToRun = suite === "custom" ? (settings.customTasks ?? []) : tasks(suite),
    pairs: Pair[] = []
  if (!tasksToRun.length) throw Error("This suite has no commands.")
  const agents = {} as Record<Role, Controller>
  const live: Partial<Record<Role, Host>> = {}
  const firstImages = new Map<number, string>()
  let done = 0
  const total = tasksToRun.length * 2
  const progress = (message: string) => settings.progress?.(done, total, message)
  progress("Checking model files")
  const assets = {
    baseline: await modelFiles(baseline, signal),
    candidate: await modelFiles(candidate, signal),
  }
  progress("Preparing the depot")
  await initPhysics()
  try {
    for (const [i, task] of tasksToRun.entries()) {
      const pair = { task } as Pair
      // Counterbalance order. A controller never receives its role, the other trace or the task id.
      const order: Role[] = i % 2 === 0 ? ["baseline", "candidate"] : ["candidate", "baseline"]
      for (const role of order) {
        if (signal.aborted) throw Error("Run canceled")
        const spec = settings[role]
        const title = task.id + " · " + role + " · " + spec.name
        progress(title)
        try {
          if (!live[role]) {
            const host = (live[role] = new Host(spec, timeoutMs, signal))
            const info = await host.start()
            info.loadMs += agents[role]?.loadMs ?? 0
            agents[role] = info
          }
          const episode = (pair[role] = await driveOne(live[role]!, task))
          if (firstImages.has(task.seed) && firstImages.get(task.seed) !== episode.firstImage)
            throw Error("Start frames differ.")
          firstImages.set(task.seed, episode.firstImage)
          settings.journal?.(task, role, episode)
          done++
          progress(title + " · " + episode.score.outcome)
        } catch (e) {
          throw Error(title + " · " + (e as Error).message)
        } finally {
          if (!reuse) {
            await live[role]?.close()
            delete live[role]
          }
        }
      }
      pairs.push(pair)
    }
    ensureUnchanged(baseline)
    ensureUnchanged(candidate)
    for (const role of ["baseline", "candidate"] as const) {
      if (assets[role]) progress("Verifying " + role + " model files")
      if (JSON.stringify(assets[role]) !== JSON.stringify(await modelFiles(settings[role], signal)))
        throw Error("The " + role + " model files changed. Start a new comparison.")
      if (assets[role]) agents[role].assets = assets[role]
    }
    if (signal.aborted) throw Error("Run canceled")
    const active = settings.evaluators ?? enabledEvaluators()
    if (active.length) {
      const flat = pairs.flatMap((p) => (["baseline", "candidate"] as const).map((role) => p[role] && { p, role }))
      const rows = await evaluateContexts(
        flat.map(({ p, role }) => depotEvalContext(p.task, p[role])),
        active,
      )
      flat.forEach(({ p, role }, i) => (p[role].customScores = rows[i]))
    }
    return {
      protocol: PROTOCOL,
      run: settings.id,
      suite,
      created,
      durationMs: performance.now() - started,
      timeoutMs,
      processMode: reuse ? "reuse" : "isolated",
      agents,
      pairs,
      ...(suite === "custom" ? { customTasks: tasksToRun } : {}),
      ...(active.length ? { customMetrics: active } : {}),
    }
  } finally {
    await Promise.all(Object.values(live).map((h) => h.close()))
  }
}

import { defaults } from "../core/config"
import { Simulation } from "../simulation/simulation"
import { initPhysics } from "../physics/engine"
import { frame } from "../workers/frames"
import { LiveDrive, type LiveRecord } from "../field/live"
import { planLive } from "../field/live-plan"
import { stopped } from "../robot/interfaces"
import type { Controller } from "../vln/protocol"
import { SENSORS as vision } from "../../examples/vln/field.mjs"
import { SENSORS as odometry } from "../../examples/vln/odometry.mjs"
import type { DemoMode, Input, Output } from "./messages"

function controller(point: boolean): Controller {
  return {
    name: point ? "Prompt + odometry" : "Station RGB-D",
    sensors: point ? odometry : vision,
    sensorSource: "declared",
    instructionMode: "callback",
    kind: "javascript",
    runtime: "Browser",
    sha256: point ? __ODOMETRY_HASH__ : __STATION_HASH__,
    loadMs: 0,
  }
}
const send = (message: Output) => self.postMessage(message)
let sim: Simulation, drive: LiveDrive
let mode: DemoMode = "ready",
  command = stopped(),
  serial = 0,
  version = -1,
  settling = 0
let timer: ReturnType<typeof setInterval>
let free = true,
  contact = false,
  contacts = 0,
  distance = 0

function publish(result?: LiveRecord) {
  const changed = version !== sim.stream.version
  const status = drive.status()
  if (free) {
    // Keep the physical signs in the scene while a person is driving.
    // Manual movement is never mixed into a scored run.
    Object.assign(status, {
      phase: "idle",
      ended: undefined,
      choice: "none",
      route: [],
      goal: null,
      error: null,
      action: undefined,
      instruction: "",
      travel: distance,
      collisions: contacts,
      step: 0,
      elapsed: 0,
    })
  }
  const paused = mode !== "running" && !(mode === "manual" && (command.speed || command.turn || settling))
  const data = frame(sim, paused, 1, undefined, status)
  const request = mode === "running" ? drive.request() : undefined
  send({
    type: "view",
    data,
    mode,
    result,
    observe: request?.type === "live-vln-observe" ? request.motion : undefined,
    chunks: changed ? [...sim.stream.chunks.values()] : undefined,
  })
  version = sim.stream.version
}
function reset() {
  sim?.close()
  sim = new Simulation({ ...defaults, events: false })
  sim.advance()
  mode = "ready"
  free = true
  version = -1
  command = stopped()
  contacts = distance = settling = 0
  contact = false
  drive = new LiveDrive(sim, "demo", controller(false), "", [], "blue", serial)
  publish()
}
function steer(speed: number, turn: number) {
  if (mode === "rollover") return
  const moving = !!(speed || turn)
  const firstPress = moving && !(command.speed || command.turn)
  if (!moving && mode !== "manual") return
  if (mode !== "manual") {
    contacts = distance = 0
    contact = false
  }
  mode = "manual"
  free = true
  command = { speed, turn }
  settling = moving ? 0 : 15
  // A quick touch can start and finish between the two 100 ms ticks.
  if (firstPress) return advance()
  publish()
}
function receive(m: Input) {
  switch (m.type) {
    case "reset":
      return reset()
    case "start": {
      if (mode === "running" || mode === "paused" || mode === "rollover") return
      const point = typeof m.destination === "object"
      const stations = drive.plan.stations
      const plan = planLive(sim, m.destination, stations)
      if (plan.issue) return send({ type: "invalid", issue: plan.issue })
      const text = point ? (m.zh ? plan.zh : plan.en) : m.text
      drive = new LiveDrive(
        sim,
        "demo",
        controller(point),
        text,
        [],
        m.destination,
        ++serial,
        "fresh",
        stations,
      )
      command = stopped()
      free = false
      settling = 0
      mode = "running"
      return publish()
    }
    case "decision":
      // An in-flight camera read can outlive a takeover or reset.
      if (
        (mode === "running" || mode === "paused") &&
        drive.turn === m.turn &&
        drive.step === m.step &&
        drive.awaiting
      ) {
        drive.command(m.step, m.action, m.ms)
      }
      return
    case "pause":
      if (mode === "running") mode = "paused"
      if (mode === "manual") {
        command = stopped()
        settling = 0
      }
      return publish()
    case "resume":
      if (mode === "paused") {
        mode = "running"
        publish()
      }
      return
    case "steer":
      return steer(m.speed, m.turn)
    case "brake":
      if (mode === "running" || mode === "paused") {
        mode = "manual"
        distance = contacts = 0
        contact = false
      }
      return steer(0, 0)
  }
}
function advance() {
  if (mode === "manual") {
    if (!command.speed && !command.turn && !settling) return
    let rolled = false
    const before = sim.stats.distance
    sim.advance({
      command,
      tick: (phy) => {
        if (phy.collided && !contact) contacts++
        contact = phy.collided
        const p = phy.pose()
        if (Math.abs(p.roll) > 1.5 || Math.abs(p.pitch) > 1.5 || p.y < sim.land.height(p.x, p.z) - 1)
          rolled = true
      },
    })
    distance += sim.stats.distance - before
    if (settling) settling--
    if (rolled) mode = "rollover"
    return publish()
  }
  if (mode !== "running" || drive.phase !== "driving") return
  drive.advance()
  if (drive.ended) {
    mode = drive.ended === "rollover" ? "rollover" : "finished"
    return publish(drive.record(drive.ended))
  }
  // Bound unattended searches on the public demo. Interrupted trials are unscored.
  if (drive.step >= 90) {
    mode = "limit"
    return publish(drive.record("interrupted"))
  }
  publish()
}
function fail() {
  clearInterval(timer)
  send({ type: "error" })
}
initPhysics()
  .then(() => {
    reset()
    self.onmessage = ({ data }: MessageEvent<Input>) => {
      try {
        receive(data)
      } catch {
        fail()
      }
    }
    timer = setInterval(() => {
      try {
        advance()
      } catch {
        fail()
      }
    }, 100)
  })
  .catch(fail)

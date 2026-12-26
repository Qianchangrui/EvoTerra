import { initPhysics } from "../physics/engine"
import { Simulation, type Snapshot } from "../simulation/simulation"
import { checkpoint, type Slot } from "../storage/checkpoints"
import { type Config, defaults } from "../core/config"
import { frame, mapFrame, type Request, type Response } from "./frames"
import { csv, report } from "../experiments/export"
import { WorldDrive, originFor, cleanOrigin, stations } from "../field/drive"
import type { FieldRequest, Station } from "../field/types"
import { laser } from "../sensors/suite"
import { LiveDrive, type LiveRequest } from "../field/live"
import { planLive } from "../field/live-plan"

let sim: Simulation
// A live policy drives the ordinary streaming world. Autonomy waits until it ends.
let live: LiveDrive | undefined
let liveOne = false
let liveStations: Station[] = []
// The original drive stays alive, paused and untouched while a policy is being tested.
let field: WorldDrive | undefined
let needsLaser = false
let fieldKey = 0,
  trial = "",
  awaiting = false,
  oneAction = false,
  markers = true,
  previousPause = false,
  previousSpeed = 1
let showHistory = false
let paused = false,
  speed = 1,
  sent = -1,
  auto = true
let prev = 0,
  acc = 0,
  lastSend = 0,
  lastMap = -1,
  lastSave = 0
const emit = (r: Response) => self.postMessage(r)
function message(text: string, error = false) {
  emit({ type: "message", text, error })
}
function publish(force = false) {
  const active = field?.sim ?? sim
  if (!active?.obs) return
  const now = performance.now(),
    changed = sent !== active.stream.version
  const need = force || changed || now - lastMap > 260
  if (need) lastMap = now
  emit({
    type: "frame",
    data: frame(active, paused, speed, field?.status(fieldKey, markers), live?.status()),
    map: need ? mapFrame(active, showHistory) : undefined,
    chunks: changed ? [...active.stream.chunks.values()] : undefined,
  })
  lastSend = now
  sent = active.stream.version
}
let writes = Promise.resolve()
async function save(slot: Slot) {
  if (!sim?.obs || field || live) return
  const data = { version: 1 as const, date: Date.now(), state: sim.snapshot(), paused, speed }
  lastSave = performance.now()
  writes = writes.then(async () => {
    try {
      await checkpoint(slot, data)
      if (slot === "manual") message("Checkpoint saved on this device")
    } catch (e) {
      message("Storage unavailable · " + String(e), true)
    }
  })
  return writes
}
function replace(config: Config, snapshot?: Snapshot, keep = false) {
  endLive("The world was replaced")
  liveStations = []
  const experience = keep && sim && !sim.config.evaluation ? sim.carryExperience() : undefined
  const next = new Simulation(config, snapshot, experience)
  if (!next.obs) next.advance()
  sim?.close()
  sim = next
  sent = -1
  prev = performance.now()
  acc = 0
  lastSave = prev
  publish(true)
}
async function load(slot: Slot) {
  await writes
  const data = await checkpoint(slot)
  if (!data) return false
  paused = data.paused
  speed = data.speed
  replace(data.state.config, data.state)
  return true
}
function setField(next: WorldDrive, id = "", show = true) {
  if (!field) {
    previousPause = paused
    previousSpeed = speed
    speed = 1
  }
  field?.close()
  field = next
  trial = id
  fieldKey++
  markers = show
  paused = !id
  awaiting = false
  oneAction = false
  sent = -1
  acc = 0
  prev = performance.now()
  publish(true)
  if (!id) emit({ type: "world-ready", start: next.origin })
  else requestAction()
}
function requestAction() {
  if (!field || field.phase !== "thinking" || awaiting || (paused && !oneAction)) return
  awaiting = true
  const { phy, t, obs, events } = field.sim
  emit({
    type: "world-observe",
    trial,
    step: field.steps.length,
    motion: field.motion(),
    laser: needsLaser ? laser(phy, t, obs!.surface, events.weather) : undefined,
  })
}
function logTurn(why: "released" | "interrupted" | "error" | "stop") {
  const row = live?.record(why)
  if (row) emit({ type: "live-vln-record", row })
}
function endLive(reason: string, failed = false) {
  if (!live) return
  logTurn(failed ? "error" : "released")
  const key = live.key
  live.sim.log("Motion", "Live VLN ended · " + reason)
  live = undefined
  liveOne = false
  acc = 0
  prev = performance.now()
  emit({ type: "live-vln-stopped", key, reason })
}
function requestLive() {
  if (!live || (paused && !liveOne)) return
  const event = live.request()
  if (!event) return
  // The browser renders the policy camera from the latest published pre-action frame.
  publish(true)
  emit(event)
}
function liveRequest(req: LiveRequest) {
  if (req.type === "live-vln-export") {
    emit({ type: "live-vln-exported", format: req.format, active: live?.record("running") })
    return
  }
  if (req.type === "live-vln-plan") {
    if (field) return
    paused = true
    liveOne = false
    publish(true)
    emit({
      type: "live-vln-preview",
      id: req.id,
      plan: planLive(sim, req.goal, live?.plan.stations ?? liveStations),
    })
    return
  }
  if (req.type === "live-vln-start") {
    if (field) throw Error("Return to exploration before starting a live policy.")
    endLive("Another policy started")
    live = new LiveDrive(
      sim,
      req.key,
      req.controller,
      req.instruction,
      req.evaluators,
      req.goal,
      1,
      "fresh",
      liveStations,
    )
    paused = false
    liveOne = false
    acc = 0
    prev = performance.now()
    publish(true)
    requestLive()
    return
  }
  if (req.type === "live-vln-stop") {
    liveStations = req.dismiss ? [] : (live?.plan.stations ?? liveStations)
    endLive("Stopped", req.failed)
    publish(true)
    return
  }
  if (!live) return
  if (req.type === "live-vln-evaluators") live.setEvaluators(req.specs)
  else if (live.key !== req.key) return
  else if (req.type === "live-vln-command") {
    if (req.turn !== live.turn) return
    live.command(req.step, req.action, req.ms)
    acc = 0
    prev = performance.now()
  } else if (req.type === "live-vln-prompt") {
    if (live.ended === "rollover") return
    logTurn("interrupted")
    live = live.next(req.instruction, req.goal, req.reset)
    paused = false
    liveOne = false
    acc = 0
    prev = performance.now()
    requestLive()
  }
  publish(true)
}
function tickLive(now: number) {
  const d = live!
  if (paused && !liveOne) return
  if (d.phase === "thinking") {
    requestLive()
    return
  }
  if (d.phase !== "driving") return
  acc += Math.min(250, now - prev) * speed
  prev = now
  let n = 0
  while (d.phase === "driving" && acc >= 100 && n < 10) {
    d.advance()
    acc -= 100
    n++
  }
  if (!n) return
  if (d.phase === "driving") {
    publish()
    return
  }
  acc = 0
  liveOne = false
  if (d.ended) logTurn("stop")
  publish(true)
  requestLive()
}
function worldRequest(req: FieldRequest) {
  if (req.type === "world-config") endLive("VLN Drive opened")
  if (req.type === "world-config") {
    const base = req.setup.source === "endpoint" && field ? field.sim : sim
    setField(new WorldDrive(originFor(base, req.setup)))
    return
  }
  if (!field) return
  switch (req.type) {
    case "world-markers":
      if (field.phase === "preview") {
        markers = req.enabled
        publish(true)
      }
      return
    case "world-plan":
      if (field.phase === "preview") {
        markers = req.goal?.kind === "pad"
        const plan = field.preview(req.goal, req.via)
        publish(true)
        emit({ type: "world-planned", seq: req.seq, plan })
      }
      return
    case "world-reset":
      setField(new WorldDrive(field.origin), "", markers)
      return
    case "world-begin":
      needsLaser = req.sensors.includes("lidar")
      setField(
        new WorldDrive(field.origin, req.mission, req.role),
        req.trial,
        req.mission.goal?.kind === "pad",
      )
      return
    case "world-command":
      if (trial !== req.trial || !awaiting) return
      field.command(req.step, req.action)
      awaiting = false
      acc = 0
      prev = performance.now()
      publish()
      return
    case "world-return": {
      liveStations = req.continuous && req.here && markers ? stations(field.origin) : []
      if (req.here) {
        if (!field.finished || field.complete().reason === "rollover")
          throw Error("Finish an upright drive before handing back control.")
        const s = cleanOrigin(field.sim)
        // Isolated continuation. Never write the prior drive's autosave slot.
        const next = new Simulation(s.config, s)
        next.log("System", "Exploration from VLN endpoint · isolated, training and autosave off")
        sim.close()
        sim = next
        auto = false
        previousPause = false
      }
      field.close()
      field = undefined
      paused = req.continuous || previousPause
      speed = previousSpeed
      sent = -1
      trial = ""
      acc = 0
      prev = lastSave = performance.now()
      publish(true)
      emit({ type: "world-closed" })
      if (req.here) message("Exploration from VLN endpoint · autosave disabled")
      return
    }
  }
}
function tickWorld(now: number) {
  if (!field || !field.moving || (paused && !oneAction)) return
  acc += Math.min(250, now - prev) * speed
  prev = now
  let n = 0
  while (field.moving && acc >= 100 && n < 10) {
    field.advance()
    acc -= 100
    n++
  }
  if (!n) return
  if (!field.moving) {
    oneAction = false
    if (field.finished) paused = true
    publish(true)
    if (field.finished) emit({ type: "world-finished", trial, trip: field.complete() })
    else requestAction()
  } else publish()
}
function failed(e: unknown) {
  if (field) {
    paused = true
    oneAction = false
    awaiting = false
    publish(true)
    emit({ type: "world-failed", error: String(e) })
  } else message(String(e), true)
}
async function handle(req: Request) {
  if (req.type.startsWith("world-")) {
    try {
      worldRequest(req as FieldRequest)
    } catch (e) {
      emit({ type: "world-failed", error: String(e) })
    }
    return
  }
  if (field) {
    if (req.type === "speed") speed = req.value
    else if (req.type === "pause" || req.type === "step") {
      if (field.phase === "preview" || field.finished) return
      oneAction = req.type === "step"
      paused = oneAction || (req.type === "pause" && req.paused)
      prev = performance.now()
      requestAction()
    } else if (req.type === "showHistory") showHistory = req.enabled
    else return
    publish(true)
    return
  }
  if (req.type.startsWith("live-vln-")) {
    liveRequest(req as LiveRequest)
    return
  }
  if (live) {
    if (req.type === "speed") {
      speed = req.value
      publish(true)
      return
    }
    if (req.type === "pause" || req.type === "step") {
      liveOne = req.type === "step"
      paused = liveOne || (req.type === "pause" && req.paused)
      prev = performance.now()
      requestLive()
      publish(true)
      return
    }
    if (req.type === "planner") endLive("Built-in planner selected")
  }
  switch (req.type) {
    case "start":
      await initPhysics()
      auto = !req.fresh && !req.incident
      if (req.incident) {
        paused = !!req.paused
        replace(req.incident.config, req.incident)
        const label = req.incident.tick === 0 ? "Controlled drive" : "Recorded stall"
        sim.log("System", label + " · isolated continuation")
        message(label + " · autosave disabled")
        return
      }
      if (auto)
        try {
          if (await load("auto")) return
        } catch (e) {
          message("Restore failed · " + String(e), true)
        }
      replace(req.config ?? defaults)
      return
    case "pause":
      paused = req.paused
      prev = performance.now()
      if (auto) void save("auto")
      break
    case "step":
      paused = true
      sim.advance()
      break
    case "speed":
      speed = req.value
      break
    case "planner":
      sim.config.planner = req.planner
      sim.pilot.switchPlanner(req.planner)
      sim.log("System", "Planner · " + req.planner)
      break
    case "showHistory":
      showHistory = req.enabled
      break
    case "archiveGain":
      sim.config.archiveGain = sim.pilot.archiveGain = req.enabled
      sim.log("System", "Next frontier · " + (req.enabled ? "check past observations" : "local map only"))
      break
    case "save":
      await save(req.slot)
      break
    case "load":
      if (!(await load(req.slot))) message("No checkpoint saved yet")
      else message("Checkpoint restored")
      break
    case "reset":
      paused = false
      replace(req.config, undefined, req.keep)
      if (auto) void save("auto")
      break
    case "import":
      replace(req.state.config, req.state)
      message("Snapshot restored")
      break
    case "block":
      if (!sim.obstruct()) message("Wait for a clear route at least 5 m long")
      break
    case "event":
      sim.events.trigger(req.name, sim.phy.pose(), sim.t)
      break
    case "weather":
      sim.events.changeWeather(req.name)
      break
    case "fault":
      sim.config.dropout = req.enabled
      sim.log("System", "LiDAR sector dropout " + (req.enabled ? "enabled" : "disabled"))
      break
    case "forget":
      sim.resetLearning()
      if (auto) void save("auto")
      message("Learning memory reset")
      break
    case "inspect": {
      const name = req.file
      if (name === "dashboard") {
        emit({ type: "dashboard", data: { ...report(sim), replays: sim.stats.replays } })
        return
      }
      const content =
        name === "csv"
          ? csv(sim.stats.series.length ? sim.stats.series : [sim.metrics])
          : name === "failures"
            ? csv(sim.stats.memory)
            : JSON.stringify(
                name === "config" ? sim.config : name === "snapshot" ? sim.snapshot() : report(sim),
                null,
                2,
              )
      if (!content) {
        message("No failures recorded")
        return
      }
      emit({
        type: "file",
        content,
        filename:
          "evoterra-" +
          sim.config.seed +
          "-" +
          name +
          (name === "csv" || name === "failures" ? ".csv" : ".json"),
      })
      return
    }
  }
  publish(true)
}
let requests = Promise.resolve()
self.onmessage = (ev: MessageEvent<Request>) => {
  requests = requests.then(() => handle(ev.data)).catch(failed)
}
setInterval(() => {
  if (field) {
    try {
      tickWorld(performance.now())
    } catch (e) {
      failed(e)
    }
    return
  }
  if (live) {
    try {
      tickLive(performance.now())
    } catch (e) {
      paused = true
      liveOne = false
      message("Live policy paused · " + String(e), true)
      publish(true)
    }
    return
  }
  if (!sim || paused) return
  try {
    const now = performance.now()
    acc += Math.min(250, now - prev) * speed
    prev = now
    let n = 0
    while (acc >= 100 && n < 10) {
      sim.advance()
      acc -= 100
      n++
    }
    if (n && now - lastSend > 42) publish()
    if (auto && now - lastSave > 15000) void save("auto")
  } catch (e) {
    paused = true
    message("Paused · " + String(e), true)
    publish(true)
  }
}, 12)

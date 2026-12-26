import { strFromU8, unzipSync } from "fflate"
import { validateMission, validateTrip } from "./contract"
import { validateSnapshot } from "../storage/validate"
import { parseAction, roles } from "../vln/protocol"
import { normalizeSensors } from "../vln/inputs"
import { grade } from "./scoring"
import { roundOf } from "./summary"
import { FIELD_PROTOCOL, type Start, type WorldResult } from "./types"
import missed from "../../experiments/evidence/world/missed-stop.zip?url"
import lidar from "../../experiments/evidence/world/lidar.zip?url"

const megabyte = 1024 * 1024
const core = [
  "complete.json",
  "start.json",
  "world.json",
  "frames.zip",
  "summary.csv",
  "decisions.csv",
  "decisions.jsonl",
  "report.html",
]
function check(ok: unknown, label: string): asserts ok {
  if (!ok) throw Error("Invalid VLN Drive recording · " + label)
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
async function hash(data: Uint8Array) {
  const bytes = await crypto.subtle.digest("SHA-256", Uint8Array.from(data))
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("")
}
export async function exampleFile(laser = false) {
  const response = await fetch(laser ? lidar : missed)
  if (!response.ok) throw Error("The recorded trial is unavailable.")
  return response.blob()
}
// Embedded HTML and linked files never execute. Only a validated single
// trial is displayed. Recreate optional exports from the checked data.
export async function importRecording(file: Blob) {
  check(file.size > 0 && file.size <= 84 * megabyte, "use an all.zip up to 84 MiB")
  const bytes = new Uint8Array(await file.arrayBuffer())
  let size = 0
  const seen = new Set<string>()
  const files = unzipSync(bytes, {
    filter: (entry) => {
      if (!core.includes(entry.name)) return false
      size += entry.originalSize
      check(size <= 112 * megabyte && !seen.has(entry.name), "file size or duplicate entry")
      seen.add(entry.name)
      return true
    },
  })
  check(
    core.every((name) => files[name]?.length),
    "select a complete all.zip",
  )
  const receipt = JSON.parse(strFromU8(files["complete.json"]))
  check(receipt.protocol === FIELD_PROTOCOL, "protocol")
  for (const name of core.slice(1))
    check((await hash(files[name])) === receipt.files[name], name + " checksum")
  const data = JSON.parse(strFromU8(files["world.json"])) as WorldResult
  const start = JSON.parse(strFromU8(files["start.json"])) as Start
  check(
    data.protocol === FIELD_PROTOCOL && /^world-[0-9]{8}T[0-9]{9}Z-[a-f0-9]{8}$/.test(data.id),
    "trial ID",
  )
  validateSnapshot(start.snapshot)
  validateMission(start, data.mission)
  check(data.outOfView === start.outOfView, "station placement")
  check(same(start.snapshot.body.pose, data.start) && data.seed === start.snapshot.config.seed, "start")
  check(
    same(start.obstacles, data.obstacles) && Array.isArray(data.obstacles) && data.obstacles.length <= 5000,
    "obstacles",
  )
  check(
    Array.isArray(data.stations) &&
      data.stations.length <= 64 &&
      same(
        start.targets.filter((t) => t.kind === "pad"),
        data.stations,
      ),
    "stations",
  )
  check(
    typeof data.sequence.id === "string" &&
      Number.isInteger(data.sequence.index) &&
      typeof data.biome === "string" &&
      typeof data.initialWeather === "string",
    "header",
  )
  const point = (p: { x: number; z: number }) => Number.isFinite(p.x) && Number.isFinite(p.z)
  for (const t of start.targets)
    check(point(t) && typeof t.id === "string" && ["landmark", "pad"].includes(t.kind), "target")
  for (const k of roles) {
    const side = data[k]
    if (!side && k === "baseline") continue
    check(
      side &&
        typeof side.controller.name === "string" &&
        same(normalizeSensors(side.controller.sensors), side.controller.sensors),
      k,
    )
    check(side.predictions.length === side.trip.steps.length && Array.isArray(side.trip.events), "decisions")
    validateTrip(start, data.mission, side.trip, side.predictions)
    for (const row of side.trip.steps) {
      const p = side.predictions[row.step]
      parseAction(p.action)
      check(
        Number.isFinite(p.ms) &&
          p.ms >= 0 &&
          typeof row.event === "string" &&
          typeof row.weather === "string" &&
          point(row.pose) &&
          Number.isFinite(row.pose.yaw),
        "action",
      )
      check(Array.isArray(row.actors) && row.actors.length <= 2000 && row.actors.every(point), "actors")
      check(!row.reference || row.reference.points.every(point), "reference positions")
      if (p.laser)
        check(
          Array.isArray(p.laser.lidar) &&
            p.laser.lidar.length <= 108 &&
            p.laser.lidar.length === p.laser.lidar_angles.length,
          "laser",
        )
    }
    const actual = grade(data.mission, side.trip)
    for (const key of Object.keys(actual) as (keyof typeof actual)[]) {
      const v = actual[key],
        u = side.grade[key]
      check(
        typeof v === "number" && typeof u === "number" ? Math.abs(v - u) < 1e-7 : v === u,
        k + " grade " + key,
      )
    }
  }
  const row = roundOf(data)
  check(same(row, receipt.round), "summary")
  return {
    file,
    result: data,
    frames: new Blob([Uint8Array.from(files["frames.zip"])], { type: "application/zip" }),
    row,
  }
}

export function readCapturedFiles(bytes: Uint8Array) {
  let size = 0
  return unzipSync(bytes, {
    filter: (entry) => {
      if (!/^(baseline|candidate)\/\d{4}-(rgb|depth)\.png$/.test(entry.name)) return false
      size += entry.originalSize
      check(entry.originalSize <= 100 * 1024 && size <= 56 * megabyte, "sensor archive")
      return true
    },
  })
}

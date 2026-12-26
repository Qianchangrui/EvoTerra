import assert from "node:assert/strict"
import { basename, dirname, resolve } from "node:path"
import { inflateSync } from "node:zlib"
import { strFromU8, unzipSync } from "fflate"
import { initPhysics } from "../src/physics/engine"
import { laser } from "../src/sensors/suite"
import { originFor, WorldDrive } from "../src/field/drive"
import { validateOpen, validateTrip } from "../src/field/contract"
import { grade, tolerance } from "../src/field/scoring"
import { GRID } from "../src/field/planner"
import { summaryCsv, decisionCsv, reportHtml } from "../src/field/report"
import { roundOf } from "../src/field/summary"
import type { Round, Start, WorldResult } from "../src/field/types"
import { CAMERA, roles } from "../src/vln/protocol"
import { makePacket } from "../src/vln/inputs"
import { digest } from "./vln/discovery"
import { trialFiles, frameKey, storedRows, worldFolder, sequenceRows, readPart } from "./field/archive"
import { FIELD_PROTOCOL, followsPrevious } from "../src/field/types"

// Only the unfiltered, single-IDAT RGB8 / greyscale16 format emitted by
// encodeFrame is accepted. Decode the original pixels without using WebGL.
function unpack(bytes: Uint8Array, depth: boolean) {
  const file = Buffer.from(bytes)
  const { width, height } = CAMERA
  assert.equal(file.subarray(0, 8).toString("hex"), "89504e470d0a1a0a")
  assert.equal(file.readUInt32BE(16), width)
  assert.equal(file.readUInt32BE(20), height)
  assert.equal(file[24], depth ? 16 : 8)
  assert.equal(file[25], depth ? 0 : 2)
  assert.equal(file.subarray(37, 41).toString(), "IDAT")
  const n = file.readUInt32BE(33),
    stride = width * (depth ? 2 : 3)
  const scanlines = inflateSync(file.subarray(41, 41 + n), { maxOutputLength: height * (stride + 1) })
  assert.equal(scanlines.length, height * (stride + 1))
  const out = Buffer.alloc(height * stride)
  for (let i = 0; i < height; i++) {
    const first = i * (stride + 1)
    assert.equal(scanlines[first], 0)
    scanlines.copy(out, i * stride, first + 1, first + 1 + stride)
  }
  return depth ? out.swap16() : out
}
function same(actual: unknown, expected: unknown, path: string) {
  if (actual === expected) return
  if (typeof actual === "number" && typeof expected === "number" && Math.abs(actual - expected) <= 1e-6)
    return
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    const a = actual as Record<string, unknown>,
      b = expected as Record<string, unknown>
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), path)
    for (const k in a) same(a[k], b[k], path + "." + k)
  } else assert.fail(path + " changed from " + expected + " to " + actual)
}
export async function verifyWorld(
  result: WorldResult,
  start: Start,
  frames: Uint8Array,
  continuation?: Start,
) {
  await initPhysics()
  validateOpen({ start, mission: result.mission, sequence: result.sequence, quality: result.quality })
  assert.deepEqual(result.start, start.snapshot.body.pose)
  assert.deepEqual(result.obstacles, start.obstacles)
  assert.deepEqual(
    result.stations,
    start.targets.filter((t) => t.kind === "pad"),
  )
  assert.deepEqual(result.grid, GRID)
  assert.equal(result.tolerance, result.mission.goal ? tolerance(result.mission.goal) : null)
  assert.equal(result.seed, start.snapshot.config.seed)
  assert.equal(result.biome, start.snapshot.config.biome)
  assert.equal(result.initialWeather, start.snapshot.events.weather)
  assert.equal(result.tick, start.snapshot.tick)
  assert.equal(result.source, start.source)
  assert.equal(result.far, start.far)
  assert.equal(result.outOfView, start.outOfView)
  assert.equal(result.events, start.snapshot.config.events)
  assert.equal(
    result.setting,
    start.snapshot.config.room ? "room" : start.snapshot.config.volatile ? "changing" : "world",
  )
  const files = unzipSync(frames)
  const read = (path: string) => {
    const bytes = files[path]
    assert.ok(bytes, "Missing " + path)
    delete files[path]
    return bytes
  }
  let ticks = 0,
    actions = 0,
    plans = 0,
    images = 0,
    lasers = 0
  for (const k of roles) {
    const side = result[k]
    if (!side) continue
    const { trip, predictions, controller } = side,
      mission = result.mission
    validateTrip(start, mission, trip, predictions)
    const d = new WorldDrive(start, mission, k)
    const sensors = controller.sensors!
    try {
      for (const row of trip.steps) {
        const p = predictions[row.step],
          key = frameKey(k, row.step),
          s = d.sim
        const fields = JSON.parse(strFromU8(read(key + ".json")))
        if (sensors.includes("lidar")) {
          const regenerated = laser(s.phy, s.t, s.obs!.surface, s.events.weather)
          same(regenerated, p.laser, key + ".laser")
          lasers++
        } else assert.equal(p.laser, undefined)
        const rgb = sensors.includes("rgb") ? unpack(read(key + "-rgb.png"), false) : undefined
        const depth = sensors.includes("depth_mm") ? unpack(read(key + "-depth.png"), true) : undefined
        assert.equal(rgb && digest(rgb), p.rgbHash)
        assert.equal(depth && digest(depth), p.depthHash)
        images += Number(!!rgb) + Number(!!depth)
        const packet = makePacket(
          mission.instruction,
          row.step,
          mission.steps,
          row.motion,
          { ...p.laser, rgb: rgb?.toString("base64"), depth_mm: depth?.toString("base64") },
          sensors,
        )
        const { rgb: _rgb, depth_mm: _depth, ...expected } = packet
        assert.deepEqual(fields, expected, key + " metadata")
        assert.equal(digest(JSON.stringify(packet)), p.inputHash, key + " sensor packet")
        d.command(row.step, p.action)
        while (d.moving) d.advance()
        actions++
        ticks += row.ticks
        if (row.reference) plans++
      }
      const regenerated = d.complete()
      same(regenerated, trip, k + ".trip")
      same(grade(mission, regenerated), side.grade, k + ".score")
      if (k === "candidate" && continuation) {
        // Replay the handoff itself. Identical position and time can still
        // conceal a reset wheel velocity, random stream, obstacle or weather.
        const next = originFor(d.sim, {
          source: "endpoint",
          far: continuation.far,
          outOfView: continuation.outOfView,
        })
        same(JSON.parse(JSON.stringify(next)), continuation, "handoff after " + result.id)
      }
    } finally {
      d.close()
    }
  }
  assert.deepEqual(Object.keys(files), [])
  return { id: result.id, actions, ticks, plans, images, lasers, success: result.candidate.grade.success }
}

export async function verifyContents(files: Record<string, Uint8Array>, id: string, continuation?: Start) {
  const meta = JSON.parse(strFromU8(files["complete.json"]))
  const names = [
    "world.json",
    "start.json",
    "report.html",
    "summary.csv",
    "decisions.csv",
    "decisions.jsonl",
    "frames.zip",
  ]
  assert.equal(meta.protocol, FIELD_PROTOCOL)
  assert.deepEqual(Object.keys(meta.files).sort(), names.sort())
  for (const name of names) assert.equal(digest(files[name]), meta.files[name], name + " checksum")
  const result = JSON.parse(strFromU8(files["world.json"])) as WorldResult
  assert.equal(result.id, id)
  assert.equal(result.protocol, FIELD_PROTOCOL)
  assert.deepEqual(roundOf(result), meta.round)
  const start = JSON.parse(strFromU8(files["start.json"])) as Start
  assert.equal(strFromU8(files["report.html"]), reportHtml(result))
  assert.equal(Buffer.from(files["summary.csv"]).toString(), summaryCsv([roundOf(result)]))
  assert.equal(Buffer.from(files["decisions.csv"]).toString(), decisionCsv(result))
  const jsonl =
    roles
      .flatMap(
        (role) =>
          result[role]?.trip.steps.map((s, i) =>
            JSON.stringify({ role, ...s, prediction: result[role]!.predictions[i] }),
          ) ?? [],
      )
      .join("\n") + "\n"
  assert.equal(strFromU8(files["decisions.jsonl"]), jsonl)
  return verifyWorld(result, start, files["frames.zip"], continuation)
}
export async function verifyDirectory(dir: string, id: string, next?: Round) {
  const continuation =
    next && followsPrevious(next.sequence)
      ? JSON.parse(readPart(dir, next.id, "start.json").toString("utf8"))
      : undefined
  return verifyContents(trialFiles(dir, id), id, continuation)
}
if (process.argv[1]?.replaceAll("\\", "/").endsWith("/verify-world.ts")) {
  const selection = process.argv.slice(2).find((v) => !v.startsWith("--"))
  const dir = selection ? dirname(resolve(selection)) : worldFolder
  const id = selection ? basename(selection) : storedRows(dir)[0]?.id
  if (!id) throw Error("Run a VLN Drive trial first or specify a completed world directory.")
  if (process.argv.includes("--series")) {
    const rows = sequenceRows(dir, id)
    for (const [i, row] of rows.entries())
      console.log(JSON.stringify(await verifyDirectory(dir, row.id, rows[i + 1])))
  } else console.log(JSON.stringify(await verifyDirectory(dir, id)))
}

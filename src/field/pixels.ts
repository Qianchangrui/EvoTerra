import { unzlibSync } from "fflate"
import { CAMERA, type Role } from "../vln/protocol"
import type { Sample } from "./client"
import type { RunSide } from "./types"

// Narrow decoder for the exact single-IDAT/no-filter PNGs stored by
// encodeFrame. Read the original uint16 millimetres, before visualization.
function decodePng(file: Uint8Array, depth: boolean) {
  const { width, height } = CAMERA
  if (!file?.length) throw Error("Missing recorded image.")
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const n = v.getUint32(33),
    stride = width * (depth ? 2 : 3)
  if (
    v.getUint32(0) !== 0x89504e47 ||
    v.getUint32(16) !== width ||
    v.getUint32(20) !== height ||
    file[24] !== (depth ? 16 : 8) ||
    file[25] !== (depth ? 0 : 2) ||
    v.getUint32(37) !== 0x49444154 ||
    n + 57 !== file.byteLength
  )
    throw Error("Unsupported camera capture.")
  const lines = unzlibSync(file.subarray(41, 41 + n), { out: new Uint8Array((stride + 1) * height) })
  const raw = new Uint8Array(stride * height)
  for (let i = 0; i < height; i++) {
    const offset = i * (stride + 1)
    if (lines[offset] !== 0) throw Error("Unexpected camera filter.")
    raw.set(lines.subarray(offset + 1, offset + 1 + stride), i * stride)
  }
  if (depth) {
    for (let i = 0; i < raw.length; i += 2) {
      const b = raw[i]
      raw[i] = raw[i + 1]
      raw[i + 1] = b
    }
  }
  return raw
}
async function check(bytes: Uint8Array, expected?: string) {
  const digest = await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes))
  const hex = Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, "0")).join("")
  if (hex !== expected) throw Error("Recorded pixels changed.")
}
export async function recordedSample(
  files: Record<string, Uint8Array>,
  role: Role,
  side: RunSide,
  step: number,
) {
  const name = role + "/" + String(step).padStart(4, "0")
  const p = side.predictions[step]
  const result: Sample = { step, laser: p.laser }
  if (p.rgbHash) {
    const color = decodePng(files[name + "-rgb.png"], false)
    await check(color, p.rgbHash)
    result.rgb = color
  }
  if (p.depthHash) {
    const depth = decodePng(files[name + "-depth.png"], true)
    await check(depth, p.depthHash)
    result.depth = new Uint16Array(depth.buffer)
  }
  return result
}

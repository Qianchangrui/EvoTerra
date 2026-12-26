import { readFileSync } from "node:fs"
import { gunzipSync, inflateSync, crc32 } from "node:zlib"
import { expect, test } from "vitest"
import { unzipSync, strFromU8 } from "fflate"
import { CAMERA, type Bundle } from "../src/vln/protocol"
import { traceZip, encodeFrame } from "../src/vln/frames"
import { render } from "../src/vln/camera"
import { buildDepot } from "../src/vln/depot"
import { digest } from "../scripts/vln/discovery"

const example = (): Bundle =>
  JSON.parse(gunzipSync(readFileSync("experiments/evidence/vln/wording.json.gz")).toString())

function decode(file: Uint8Array) {
  const buf = Buffer.from(file)
  expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a")
  const w = buf.readUInt32BE(16),
    h = buf.readUInt32BE(20)
  expect([w, h]).toEqual([CAMERA.width, CAMERA.height])
  let raw: Buffer | undefined
  for (let i = 8; i < buf.length;) {
    const n = buf.readUInt32BE(i)
    expect(crc32(buf.subarray(i + 4, i + n + 8))).toBe(buf.readUInt32BE(i + n + 8))
    if (buf.subarray(i + 4, i + 8).toString() === "IDAT") raw = inflateSync(buf.subarray(i + 8, i + n + 8))
    i += n + 12
  }
  const width = w * (buf[24] === 8 ? 3 : 2)
  const out = Buffer.alloc(width * h)
  for (let y = 0; y < h; y++) raw!.copy(out, y * width, (width + 1) * y + 1, (width + 1) * (y + 1))
  if (buf[24] === 16) out.swap16()
  return out
}
test("paired archive has the exact camera samples and recorded actions for each phrasing", async () => {
  const data = example()
  const zip = await traceZip(data, 0, true)
  const files = unzipSync(zip.data)
  const rows = strFromU8(files["steps.jsonl"])
    .trim()
    .split("\n")
    .map((r) => JSON.parse(r))
  expect(zip.frames).toBe(data.pairs[0].candidate.decisions.length + data.pairs[1].candidate.decisions.length)
  const seen = new Set<string>()
  for (const row of rows) {
    const { observation: o, track } = row
    const p = data.pairs[track === "named" ? 1 : 0],
      d = p.candidate.decisions[o.step]
    const truth = render(buildDepot(p.task.layout, p.task.seed), d.pose)
    const rgb = decode(files[o.rgb]),
      depth = decode(files[o.depth_mm])
    expect(rgb.equals(truth.rgb)).toBe(true)
    expect(depth.equals(Buffer.from(truth.depth.buffer))).toBe(true)
    expect(row.action).toEqual(d.action)
    const packet = { ...o, rgb: rgb.toString("base64"), depth_mm: depth.toString("base64") }
    expect(digest(JSON.stringify(packet))).toBe(d.inputHash)
    seen.add(track)
  }
  expect([...seen]).toEqual(["named", "relative"])
  expect(digest((await traceZip(data, 1, true)).data)).toBe(digest(zip.data))
}, 15000)
test("unverifiable input packets cannot be exported as verified image pairs", async () => {
  const data = example()
  data.pairs[0].baseline.decisions[0].inputHash = "0".repeat(64)
  await expect(traceZip(data, 0)).rejects.toThrow("hash differs")
  delete data.pairs[0].baseline.decisions[0].inputHash
  await expect(traceZip(data, 0)).rejects.toThrow("predates")
  expect(() => encodeFrame(new Uint8Array(9))).toThrow("shape")
})

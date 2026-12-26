import { strToU8, zipSync, zlibSync, type Zippable } from "fflate"
import { buildDepot } from "./depot.ts"
import { atDecision, checkPacket } from "./observation.ts"
import { CAMERA, type Role, type Bundle, type Pair } from "./protocol.ts"

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let v = i
  for (let j = 0; j < 8; j++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1
  return v >>> 0
})

function chunk(type: string, payload: Uint8Array) {
  const data = new Uint8Array(12 + payload.length),
    view = new DataView(data.buffer)
  view.setUint32(0, payload.length)
  data.set(strToU8(type), 4)
  data.set(payload, 8)
  let crc = 0xffffffff
  for (let i = 4; i < data.length - 4; i++) crc = crcTable[(crc ^ data[i]) & 255] ^ (crc >>> 8)
  view.setUint32(data.length - 4, (crc ^ 0xffffffff) >>> 0)
  return data
}

// Lossless RGB8 or unsigned grayscale16. PNG's network order differs from the
// controller packet's little-endian depth bytes. Never colorize metric depth.
export function encodeFrame(samples: Uint8Array | Uint16Array) {
  const { width: w, height: h } = CAMERA
  const depth = samples instanceof Uint16Array
  if (samples.length !== w * h * (depth ? 1 : 3)) throw Error("Frame shape mismatch")
  const header = new Uint8Array(13),
    view = new DataView(header.buffer)
  view.setUint32(0, w)
  view.setUint32(4, h)
  header[8] = depth ? 16 : 8
  header[9] = depth ? 0 : 2
  const stride = w * (depth ? 2 : 3) + 1
  const raw = new Uint8Array(stride * h),
    rawView = new DataView(raw.buffer)
  for (let y = 0; y < h; y++) {
    const start = y * stride + 1
    if (depth) for (let x = 0; x < w; x++) rawView.setUint16(start + 2 * x, samples[y * w + x])
    else raw.set(samples.subarray(y * w * 3, (y + 1) * w * 3), start)
  }
  const blocks = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", zlibSync(raw, { level: 3 })),
    chunk("IEND", new Uint8Array()),
  ]
  const file = new Uint8Array(blocks.reduce((s, b) => s + b.length, 0))
  let offset = 0
  for (const block of blocks) {
    file.set(block, offset)
    offset += block.length
  }
  return file
}

export async function traceZip(bundle: Bundle, index: number, wording = false) {
  const main = bundle.pairs[index]
  if (!main) throw Error("Unknown instruction.")
  const both = bundle.pairs.filter((p) => p.task.seed === main.task.seed)
  const traces: [string, Pair, Role][] =
    wording && bundle.suite === "wording"
      ? [
          ["named", both.find((p) => p.task.phrase === "named")!, "candidate"],
          ["relative", both.find((p) => p.task.phrase === "relative")!, "candidate"],
        ]
      : [
          ["A", main, "baseline"],
          ["B", main, "candidate"],
        ]
  const depot = buildDepot(main.task.layout, main.task.seed)
  const files: Zippable = {}
  const lines: string[] = []
  for (const [track, p, role] of traces) {
    for (const d of p[role].decisions) {
      const { packet, rgb, depth } = atDecision(depot, p.task.instruction, d)
      await checkPacket(packet, d.inputHash)
      const base = track + "/" + String(d.step).padStart(3, "0")
      const rgbFile = base + "-rgb.png",
        depthFile = base + "-depth-mm.png"
      const observation = { ...packet }
      if (rgb.length) {
        files[rgbFile] = [encodeFrame(rgb), { level: 0 }]
        observation.rgb = rgbFile
      }
      if (depth.length) {
        files[depthFile] = [encodeFrame(depth), { level: 0 }]
        observation.depth_mm = depthFile
      }
      lines.push(
        JSON.stringify({
          track,
          task: p.task.id,
          role,
          inputHash: d.inputHash,
          observation,
          action: d.action,
          latencyMs: d.ms,
          contactsAfterAction: d.collisions,
        }),
      )
    }
  }
  const meta = {
    protocol: bundle.protocol,
    run: bundle.run,
    suite: bundle.suite,
    camera: CAMERA,
    observations: lines.length,
    traces: traces.map(([track, p, role]) => ({
      track,
      id: p.task.id,
      role,
      agent: bundle.agents[role],
      instruction: p.task.instruction,
      score: p[role].score,
    })),
  }
  files["metadata.json"] = strToU8(JSON.stringify(meta, null, 2))
  files["steps.jsonl"] = strToU8(lines.join("\n") + "\n")
  files["README.txt"] = strToU8(
    [
      "EvoTerra | VLN Lab | recorded decisions",
      "Read one JSON line per decision, in time order inside each track.",
      "A and B compare controllers. The named and relative tracks compare the same candidate on two wordings.",
      bundle.agents.candidate.sensors
        ? "Only observation belongs to the controller. Decode present image paths. Laser readings use metres and radians."
        : "Only observation belongs to the controller. Replace its two image paths with the decoded images.",
      "RGB is RGB8. Depth is unsigned 16-bit grayscale in axial millimetres, with 0 for no return.",
      "The export regenerates and checks the input packet against inputHash before encoding each pair of images.",
      "Action is the recorded prediction. Contacts refer to the following motion. STOP is included.",
      "Synthetic decisions are not expert demonstrations or an independent test after tuning.",
      "Use examples/vln/read_trace.py in the source edition to load these data from Python.",
    ].join("\n") + "\n",
  )
  // ZIP timestamps are fixed so repeated exports are byte-identical.
  const data = zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) })
  return {
    data,
    frames: lines.length,
    name: (traces[0][0] === "named" ? "D" + main.task.seed + "-wording" : main.task.id) + "-rgbd.zip",
  }
}

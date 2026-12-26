export type DepthFrame = {
  width: number
  height: number
  verticalFovDegrees: number
  cameraToWorldColumnMajor: number[]
  axialDepthMm: number[]
  seed: number
  cameraTime: number
}

// RGB and depth use the same 16:9 optical target. Camera +Y points up and
// forward is -Z. Depth is along that axis and must not be normalized as range.
export function projection(frame: DepthFrame) {
  const { width, height, verticalFovDegrees, cameraToWorldColumnMajor: m } = frame
  const f = height / (2 * Math.tan((verticalFovDegrees * Math.PI) / 360))
  if (
    m.length !== 16 ||
    !m.every(Number.isFinite) ||
    !Number.isFinite(f) ||
    f <= 0 ||
    frame.axialDepthMm.length !== width * height
  )
    throw Error("Invalid RGB-D frame")
  return (i: number) => {
    const depth = frame.axialDepthMm[i] / 1000
    if (!(depth > 0 && depth <= 30)) return null
    const x = (((i % width) + 0.5 - width / 2) * depth) / f
    const y = ((height / 2 - Math.floor(i / width) - 0.5) * depth) / f
    return {
      x: m[0] * x + m[4] * y - m[8] * depth + m[12],
      y: m[1] * x + m[5] * y - m[9] * depth + m[13],
      z: m[2] * x + m[6] * y - m[10] * depth + m[14],
    }
  }
}

export function pointCloud(frame: DepthFrame, rgba: Uint8ClampedArray) {
  const { axialDepthMm: depth, seed, cameraTime } = frame
  if (rgba.length !== depth.length * 4) throw Error("Unpaired RGB and depth frames")
  const unproject = projection(frame)
  const count = depth.reduce((n, v) => n + Number(v > 0 && v <= 30000), 0)
  const header = new TextEncoder().encode(
    [
      "ply",
      "format binary_little_endian 1.0",
      "comment EvoTerra simulator world frame, metres, Y up",
      "comment seed " + seed + " time " + cameraTime.toFixed(4) + " s",
      "element vertex " + count,
      "property float x",
      "property float y",
      "property float z",
      "property uchar red",
      "property uchar green",
      "property uchar blue",
      "end_header",
      "",
    ].join("\n"),
  )
  const output = new ArrayBuffer(header.length + count * 15)
  new Uint8Array(output).set(header)
  const data = new DataView(output)
  let offset = header.length
  for (let i = 0; i < depth.length; i++) {
    const p = unproject(i)
    if (!p) continue
    data.setFloat32(offset, p.x, true)
    data.setFloat32(offset + 4, p.y, true)
    data.setFloat32(offset + 8, p.z, true)
    for (let c = 0; c < 3; c++) data.setUint8(offset + 12 + c, rgba[4 * i + c])
    offset += 15
  }
  return output
}

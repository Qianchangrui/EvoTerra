import { type Depot, type Solid, palette } from "./depot.ts"
import { CAMERA, type Position } from "./protocol.ts"

type Frame = { rgb: Uint8Array; depth: Uint16Array }
const { width: W, height: H, max_depth_m: FAR } = CAMERA
const focal = W / (2 * Math.tan((CAMERA.hfov_deg * Math.PI) / 360))
const grout = (x: number, p: number, w: number) => Math.abs(x - p * Math.round(x / p)) < w
const line = (x: number, lo: number, hi: number) => x > lo && x < hi
const band = (value: number) => Math.max(0, Math.min(255, Math.round(value)))

// Perspective CPU renderer. For a level, yaw-stabilized pinhole camera, all rays in one column
// share the horizontal slab intersections. Vertical clipping still runs per pixel, including
// the undersides of the suspended gate signs. Distances are axial depths, not ray lengths.
export function render(depot: Depot, pose: Position, color = true, metric = true): Frame {
  const rgb = new Uint8Array(color ? 3 * W * H : 0),
    depth = new Uint16Array(metric ? W * H : 0)
  if (!color && !metric) return { rgb, depth }
  const fx = Math.sin(pose.yaw),
    fz = Math.cos(pose.yaw),
    cy = pose.y + 0.86
  const hits = new Float64Array(H),
    indices = new Int32Array(H),
    normals = new Int8Array(H)
  const boxes = depot.solids
  for (let u = 0; u < W; u++) {
    const du = (u + 0.5 - W * 0.5) / focal
    const dx = fx - du * fz || 1e-12,
      dz = fz + du * fx || 1e-12
    for (let v = 0; v < H; v++) {
      const dy = (H * 0.5 - v - 0.5) / focal
      const t = (dy > 0 ? 5.6 - cy : -cy) / dy
      hits[v] = Math.min(t, FAR)
      indices[v] = dy > 0 ? -2 : -1
      normals[v] = 0
    }
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i],
        x = (b.x - pose.x) / dx,
        z = (b.z - pose.z) / dz,
        w = Math.abs(b.w / (2 * dx)),
        d = Math.abs(b.d / (2 * dz))
      const start = Math.max(x - w, z - d, 0.03),
        end = Math.min(x + w, z + d, FAR)
      if (start > end) continue
      const side = x - w > z - d ? 1 : 2
      for (let v = 0; v < H; v++) {
        if (start >= hits[v]) continue
        const dy = (H * 0.5 - v - 0.5) / focal
        let t = start,
          n = side
        const y = cy + t * dy
        if (y < b.low) {
          if (dy <= 0) continue
          t = (b.low - cy) / dy
          n = 3
        } else if (y > b.high) {
          if (dy >= 0) continue
          t = (b.high - cy) / dy
          n = 4
        }
        if (t > end || t >= hits[v]) continue
        hits[v] = t
        indices[v] = i
        normals[v] = n
      }
    }
    for (let v = 0; v < H; v++) {
      const t = hits[v],
        i = indices[v],
        n = normals[v],
        k = v * W + u
      if (metric) depth[k] = t >= FAR ? 0 : Math.max(1, Math.round(t * 1000))
      if (!color) continue
      const x = pose.x + dx * t,
        z = pose.z + dz * t,
        y = cy + ((H * 0.5 - v - 0.5) / focal) * t
      let r = 0,
        g = 0,
        b = 0
      if (i === -1) {
        const lum =
          105 +
          10 * Math.cos(x * 1.55) +
          6 * Math.cos(z * 1.55) -
          16 * (grout(x, 2, 0.022) || grout(z, 2, 0.022) ? 1 : 0)
        r = lum - 6
        g = lum
        b = lum + 4
        if (grout(Math.abs(x) - 3.3, 16, 0.059) || (line(z, -11.9, -8.9) && grout(x - 2.5, 5, 0.085))) {
          r = 183
          g = 176
          b = 142
        }
        if (Math.abs(z + 9.1) < 0.065 && Math.abs(x) < 11) {
          r = 200
          g = 206
          b = 200
        }
        if (line(z, -12.35, -9.15) && depot.doors.some((d) => Math.abs(x - d.x) < 2.1)) {
          if (grout(z + 10, 2, 0.045) && grout(x, 1, 0.32)) {
            r = 206
            g = 213
            b = 208
          }
        }
        if (Math.abs(x) > 11 || z < -11.9) {
          r *= 0.69
          g *= 0.7
          b *= 0.72
        }
      } else if (i === -2) {
        const light = grout(x, 5, 0.26) && grout(z, 6, 1.95)
        const lum = light ? 248 : grout(x, 2.5, 0.12) || grout(z, 3, 0.11) ? 44 : 66
        r = lum
        g = lum + 5
        b = lum + 9
      } else {
        const ob: Solid = boxes[i],
          a = n === 1 ? z - ob.z : x - ob.x,
          across = n === 1 ? ob.d : ob.w
        const edge = across / 2 - Math.abs(a) < 0.085
        if (ob.color) {
          const color = palette[ob.color]
          const panel = ob.kind === "door"
          if (edge || y > ob.high - 0.07 || y < ob.low + 0.055 || n > 2) {
            r = 44
            g = 53
            b = 59
          } else if (panel && y > 2.92 && y < 3.32 && Math.abs(a) < 1.55) {
            const window = grout(a, 0.81, 0.34)
            r = window ? 164 : 40
            g = window ? 195 : 53
            b = window ? 201 : 64
          } else {
            const f = panel && grout(y, 0.47, 0.021) ? 0.76 : 1
            r = color[0] * f
            g = color[1] * f
            b = color[2] * f
          }
        } else if (ob.kind === "rack") {
          const steel = grout(y, 1.12, 0.072) || edge || grout(a, 1.46, 0.054)
          const crate = grout(a, 1.46, 0.57) && grout(y - 0.52, 1.12, 0.42)
          r = steel ? 61 : crate ? 157 : 45
          g = steel ? 78 : crate ? 129 : 51
          b = steel ? 91 : crate ? 98 : 54
          if (!steel && crate && grout(a, 1.46, 0.068)) {
            r = 190
            g = 173
            b = 136
          }
          if (grout(y, 1.12, 0.035)) {
            r = 226
            g = 161
            b = 57
          }
        } else if (ob.kind === "box") {
          const f = edge || Math.abs(a) < 0.065 || y > ob.high - 0.085
          r = f ? 197 : 151
          g = f ? 166 : 120
          b = f ? 122 : 94
        } else if (ob.kind === "post") {
          const stripe = grout(y + a, 0.52, 0.13)
          r = stripe ? 231 : 45
          g = stripe ? 169 : 53
          b = stripe ? 56 : 59
        } else {
          const lum =
            grout(a, 2, 0.028) || grout(y, 1.35, 0.023) || edge ? 82 : y < 0.34 ? 61 : y < 1.08 ? 102 : 147
          r = lum - 10
          g = lum
          b = lum + 7
          if (line(y, 1.05, 1.13)) {
            r = 194
            g = 197
            b = 174
          }
        }
      }
      const illumination = (n === 1 ? 0.82 : n === 3 ? 0.58 : 1) * (1 - 0.005 * t) * (1 - 0.14 * du * du)
      rgb[3 * k] = band(r * illumination)
      rgb[3 * k + 1] = band(g * illumination)
      rgb[3 * k + 2] = band(b * illumination)
    }
  }
  return { rgb, depth }
}

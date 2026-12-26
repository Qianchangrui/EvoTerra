import * as T from "three"
import { rng } from "../core/math"
import type { Obstacle } from "../world/generate"
import { addPiece, type Batch } from "./batches"

// This face looks down, so an overhead observer can still inspect the studio.
export function ceiling() {
  const tile = document.createElement("canvas")
  tile.width = tile.height = 256
  const ctx = tile.getContext("2d")!
  ctx.fillStyle = "#a1a6a5"
  ctx.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      ctx.fillStyle = i === 1 && (j === 1 || j === 2) ? "#fffef7" : "#dadcd6"
      ctx.fillRect(i * 64 + 1, j * 64 + 1, 62, 62)
    }
  const tex = new T.CanvasTexture(tile)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.repeat.set(5, 5)
  tex.colorSpace = T.SRGBColorSpace
  const mesh = new T.Mesh(new T.PlaneGeometry(29.5, 29.5), new T.MeshBasicMaterial({ map: tex }))
  mesh.rotation.x = Math.PI / 2
  mesh.position.y = 5.04
  return mesh
}

export function interior(list: Batch[], objects: Obstacle[]) {
  const box = (color: number, x: number, y: number, z: number, w: number, h: number, d: number) =>
    addPiece(list, "box", color, x, y, z, w, h, d)
  const wood = 0xad7751,
    steel = 0x323d40,
    linen = 0xd3d0bd,
    teal = 0x33666a
  const swatch = [0xb56843, 0xd2b967, 0x606b6f, 0x445964, 0xcfc6a4, 0x7e4e34]
  const random = rng(72)
  for (let row = 0; row < 40; row++) {
    const offset = row % 2 ? 1.5 : 0
    for (let i = -6; i < 6; i++)
      box(
        [0xb9885d, 0xc19268, 0xc2996c, 0xbb9064][Math.floor(random() * 4)],
        i * 3 + offset,
        0.009,
        row * 0.75 - 14.625,
        2.988,
        0.017,
        0.743,
      )
  }
  for (const [x, z, w, d] of [
    [-8, 2.7, 6.2, 4.6],
    [8, 1, 6.6, 5],
    [-0.6, -10, 7.6, 5],
  ]) {
    box(0x496669, x, 0.024, z, w, 0.016, d)
    box(0xa4b0a2, x, 0.034, z, w - 0.24, 0.012, d - 0.24)
    box(0x4a696c, x, 0.043, z, w - 0.42, 0.011, d - 0.42)
    for (let k = 0; k < 5; k++) box(0x638182, x, 0.05, z - d * 0.34 + k * d * 0.17, w - 0.62, 0.012, 0.045)
  }
  for (const o of objects) {
    const { x, z, w, d, h, id } = o
    const long = w > d,
      side = (long ? z : x) > 0 ? -1 : 1
    const span = long ? w : d,
      depth = long ? d : w
    const line = (
      color: number,
      dx: number,
      y: number,
      dy: number,
      length: number,
      height: number,
      width: number,
    ) =>
      box(
        color,
        x + (long ? dx : dy),
        y,
        z + (long ? dy : dx),
        long ? length : width,
        height,
        long ? width : length,
      )
    if (o.kind === "barrier") {
      line(id.includes("partition") ? 0x6e8e8e : 0xe7e4d8, 0, h / 2, 0, span, h, depth)
      for (const sign of [-1, 1]) {
        line(wood, 0, 0.14, (sign * depth) / 2, span, 0.28, 0.055)
        line(0x324345, 0, h - 0.08, (sign * depth) / 2, span, 0.16, 0.04)
      }
      if (span > 20) {
        if (long)
          for (const offset of [-9, 0, 9]) {
            const face = (depth / 2) * side
            line(steel, offset, 2.74, face, 5.7, 2.86, 0.05)
            line(0xb5d9df, offset, 2.74, face + 0.04 * side, 5.45, 2.65, 0.05)
            for (const dx of [-1.38, 0, 1.38])
              line(0x466165, offset + dx, 2.74, face + 0.08 * side, 0.078, 2.73, 0.035)
            line(steel, offset, 3.34, face + 0.08 * side, 5.48, 0.063, 0.035)
            line(wood, offset, 1.32, face + 0.12 * side, 5.94, 0.095, 0.31)
          }
        else
          for (const offset of [-3, 4, 10]) {
            line(wood, offset, 2.7, side * 0.19, 3.95, 2.45, 0.1)
            line(linen, offset, 2.7, side * 0.25, 3.73, 2.27, 0.06)
            for (let k = 0; k < 4; k++)
              line(
                swatch[(k + 2) % 6],
                offset - 1.24 + k * 0.82,
                2.7,
                side * 0.3,
                0.77,
                1.9 - random() * 0.9,
                0.035,
              )
          }
      }
      if (id.includes("partition")) {
        for (const sign of [-1, 1]) line(wood, (span / 2) * sign, h / 2, 0, 0.16, h, depth + 0.07)
        for (let i = 0; i < 8; i++) line(0x527474, -3.8 + i * 0.23, 2, 0.175, 0.11, 3.2, 0.06)
      }
    } else if (o.kind === "shelf") {
      line(wood, 0, h / 2, -side * depth * 0.4, span, h, 0.15)
      for (let n = 0; n <= 4; n++) line(0x5c4639, span * (n / 4 - 0.5), h / 2, 0, 0.1, h, depth)
      for (let n = 0; n <= 5; n++) line(wood, 0, 0.08 + (n * (h - 0.14)) / 5, 0, span, 0.108, depth)
      for (let n = 0; n < 5; n++)
        for (let k = 0; k < 4; k++) {
          const y = 0.14 + (n * (h - 0.14)) / 5
          if ((n + k) % 4 === 1) {
            line(linen, span * (k / 4 - 0.375), y + 0.17, side * 0.1, span * 0.19, 0.34, depth * 0.68)
            continue
          }
          for (let i = 0; i < 7; i++) {
            const high = 0.24 + random() * 0.18
            line(
              swatch[Math.floor(random() * 6)],
              span * (k / 4 - 0.375 + (i - 3) * 0.027),
              y + high * 0.5,
              side * 0.26,
              span * 0.025,
              high,
              0.58,
            )
          }
        }
    } else if (id.includes("table")) {
      box(wood, x, h - 0.09, z, w, 0.18, d)
      for (const dx of [-1, 1])
        for (const dz of [-1, 1])
          box(steel, x + (w / 2 - 0.2) * dx, h / 2, z + (d / 2 - 0.2) * dz, 0.19, h, 0.19)
      box(0x665747, x, 0.61, z, w - 0.55, 1.13, d - 0.55)
      for (let n = 0; n < 4; n++) box(swatch[n], x + 0.73, h + 0.035 + n * 0.07, z + 0.28, 0.79, 0.064, 0.56)
    } else {
      box(0x4e4138, x, 0.22, z, w - 0.25, 0.39, d - 0.2)
      box(teal, x, 0.53, z, w, 0.42, d)
      box(teal, x, 0.98, z + d * 0.39, w, 0.82, 0.36)
      for (const k of [-1, 0, 1])
        box(0x54797a, x + (k * (w - 0.6)) / 3, 0.78, z - 0.11, (w - 0.66) / 3, 0.26, d - 0.42)
      for (const sign of [-1, 1]) {
        box(teal, x + sign * (w / 2 - 0.15), 0.81, z, 0.3, 0.72, d)
        box(sign === 1 ? 0xd1b868 : linen, x + sign * (w / 2 - 0.72), 1.135, z + 0.3, 0.72, 0.57, 0.27)
      }
    }
  }
}

import * as T from "three"
import { rng } from "../core/math"
import type { Obstacle } from "../world/generate"
import { addPiece, type Batch } from "./batches"

export function prop(list: Batch[], o: Obstacle, far = false, snow = false) {
  const { x, y, z, w, h, d, kind } = o,
    random = rng(o.style)
  const box = (
    color: T.ColorRepresentation,
    dx: number,
    dy: number,
    dz: number,
    width: number,
    height: number,
    depth: number,
    rotate = 0,
  ) => addPiece(list, "box", color, x + dx, y + dy, z + dz, width, height, depth, 0, rotate)
  const variation = (color: number) => new T.Color(color).multiplyScalar(0.78 + random() * 0.43)
  const rock = variation(snow ? 0xbcc4ca : random() > 0.56 ? 0x797774 : 0x686861)
  if (!far && kind !== "arch") addPiece(list, "disc", 0x201c14, x, y + 0.032, z, w * 1.55, 0.02, d * 1.55)
  switch (kind) {
    case "pine": {
      const dark = variation(random() > 0.57 ? 0x174335 : 0x264b32)
      const bark = variation(0x58432e)
      addPiece(list, "pole", bark, x, y + h * 0.25 - 0.3, z, w * 0.85, h * 0.63 + 0.6, w * 0.85)
      const levels = far ? 5 : 8
      for (let j = 0; j < levels; j++) {
        const u = j / (levels - 1),
          span = h * (0.52 - 0.36 * u) * (0.87 + random() * 0.21)
        const base = h * (0.16 + 0.64 * u),
          tall = h * (0.41 - 0.2 * u)
        const tone = dark.clone().lerp(new T.Color(0x86a259), u * 0.42)
        addPiece(list, "pine", tone, x, y + base, z, span, tall, span, random() * 6)
        if (!far) {
          for (let b = 0; b < 5; b++) {
            const a = b * Math.PI * 0.4 + u * 3.7
            addPiece(
              list,
              "leaf",
              tone.clone().multiplyScalar(0.88 + random() * 0.24),
              x + Math.sin(a) * span * 0.25,
              y + base + tall * 0.18,
              z + Math.cos(a) * span * 0.25,
              span * 0.31,
              tall * 0.52,
              span * 0.36,
              a,
              (random() - 0.5) * 0.48,
              -0.56,
            )
          }
        }
        if (snow)
          addPiece(
            list,
            "pine",
            0xe9f3ef,
            x,
            y + base + tall * 0.32,
            z,
            span * 0.77,
            tall * 0.75,
            span * 0.77,
            random() * 6,
          )
      }
      break
    }
    case "boulder":
      addPiece(list, "stone", rock, x, y + 0.28 * h, z, w, h * 1.38, d, random() * 0.72, 0.13)
      if (!far)
        for (let j = 0; j < 4; j++) {
          const size = 0.18 + random() * 0.33
          addPiece(
            list,
            "stone",
            rock.clone().multiplyScalar(0.84 + random() * 0.42),
            x + (random() - 0.5) * w * 1.32,
            y + 0.08,
            z + (random() - 0.5) * d * 1.25,
            w * size,
            h * size,
            d * size,
            random() * 6,
          )
        }
      break
    case "log":
      addPiece(list, "pole", 0x533921, x, y + h * 0.42, z, d, w, d, 0, Math.PI / 2)
      for (const sign of [-1, 1])
        addPiece(
          list,
          "pole",
          0xc79661,
          x + sign * w * 0.5,
          y + h * 0.42,
          z,
          d * 0.84,
          0.018,
          d * 0.84,
          0,
          Math.PI / 2,
        )
      break
    case "tower": {
      const c = variation([0xabb8bc, 0x8a99a1, 0xe1d4bd, 0xaf9583][o.style % 4])
      const frame = variation(0x64727c)
      box(c, 0, h * 0.5 - 0.2, 0, w, h + 0.4, d)
      box(0x56616a, 0, h, 0, w + 0.21, 0.36, d + 0.21)
      box(0x818d93, -w * 0.2, h + 0.6, 0, w * 0.32, 0.9, d * 0.44)
      box(0x48515a, 0, 0.22, 0, w + 0.16, 0.64, d + 0.16)
      box(0x384956, 0, h + 0.34, d * 0.23, w * 0.54, 0.48, d * 0.28)
      if (!far)
        for (const k of [-1, 1]) {
          box(0x162632, 0.72, 1.2, k * d * 0.502, 1.7, 2.35, 0.14)
          box(0x72838d, 0.72, 2.48, k * d * 0.526, 2.36, 0.18, 0.51)
          box(0xd4e0da, 0.72, 1.15, k * (d * 0.5 + 0.1), 0.042, 2.25, 0.048)
          box(0xf5a343, -0.37, 1.75, k * (d * 0.5 + 0.09), 0.19, 0.61, 0.062)
          for (const side of [-1, 1])
            box(frame, side * (w * 0.5 - 0.14), h * 0.5, k * (d * 0.5 - 0.07), 0.34, h, 0.26)
        }
      for (let n = 1; n < h - 1; n += 2.48)
        for (const sign of [1, -1]) {
          const glass = variation(n > 5 ? 0x4d707f : 0x304858)
          box(glass, sign * w * 0.5, n, 0, 0.06, 1.23, d * 0.84)
          if (n > 1 || far) box(glass, 0, n, sign * d * 0.5, w * 0.86, 1.23, 0.06)
          box(frame, sign * (w * 0.5 + 0.052), n - 0.66, 0, 0.14, 0.091, d * 0.87)
          if (n > 1) box(frame, 0, n - 0.66, sign * (d * 0.5 + 0.052), w * 0.9, 0.091, 0.14)
          if (!far)
            for (let j = -2; j <= 2; j++) {
              box(c, sign * (w * 0.5 + 0.04), n, j * d * 0.15, 0.1, 1.3, 0.115)
              if (n > 1) box(c, j * w * 0.15, n, sign * (d * 0.5 + 0.04), 0.115, 1.3, 0.1)
              if (random() < 0.18 && n > 3)
                box(0xeac483, sign * (w * 0.5 + 0.038), n, j * d * 0.15 + 0.43, 0.04, 1.15, 0.68)
            }
        }
      break
    }
    case "arch":
      box(0x778391, 0, h, 0, w + 4, 0.5, d)
      for (const k of [-1, 1]) {
        box(0xf3a131, 0, h - 0.24, k * (d * 0.5), w, 0.2, 0.17)
        box(0x37434e, 0, h + 0.22, k * (d * 0.5), w + 4, 0.22, 0.14)
        box(0xf6f2dc, k * 2.15, h - 0.27, 0, 0.18, 0.05, d * 0.86)
      }
      break
    case "truck":
      box(0x29333c, 0, 0.3, 0, w, 0.45, d)
      box(0xec792c, 0, 0.85, 0, w, 0.74, d)
      box(0x374956, w * 0.14, 1.31, 0, w * 0.62, 0.42, d * 0.88)
      box(0xeae5d3, w * 0.14, 1.55, 0, w * 0.68, 0.1, d * 0.93)
      for (const k of [-1, 1]) {
        box(0xfff5d2, w * 0.502, 0.76, k * d * 0.34, 0.042, 0.16, 0.25)
        box(0xf13f1c, -w * 0.502, 0.72, k * d * 0.34, 0.043, 0.122, 0.28)
        box(0x222d37, 0, 0.93, k * d * 0.51, w * 0.89, 0.13, 0.033)
      }
      for (const a of [-1, 1])
        for (const b of [-1, 1])
          addPiece(
            list,
            "pole",
            0x1d2225,
            x + a * w * 0.28,
            y + 0.32,
            z + b * d * 0.46,
            0.66,
            0.31,
            0.66,
            0,
            0,
            Math.PI / 2,
          )
      break
    case "crate":
      box(0xb68851, 0, h / 2, 0, w, h, d)
      for (const k of [-1, 1]) {
        box(0x563d2b, k * w * 0.31, h / 2, 0, 0.07, h + 0.05, d + 0.06)
        box(0xd9ac71, 0, h * 0.5 + k * h * 0.41, 0, w + 0.06, 0.1, d + 0.06)
        if (!far) {
          box(0x563d2b, 0, h / 2, k * d * 0.34, w + 0.03, h + 0.05, 0.065)
          box(0xe6e0c8, k * (w / 2 + 0.02), h * 0.63, 0, 0.018, 0.22, 0.32)
          for (let j = 0; j < 7; j++)
            box(
              0x424845,
              k * (w / 2 + 0.034),
              h * 0.63,
              j * 0.028 - 0.08,
              0.02,
              0.123,
              0.01 + random() * 0.015,
            )
          box(0x674e36, 0, 0.06, k * d * 0.29, w + 0.12, 0.12, 0.16)
        }
      }
      break
    case "shelf":
      for (const k of [-1, 1])
        for (const l of [-1, 1]) box(0x334554, w * 0.47 * k, h * 0.48, d * 0.48 * l, 0.14, h + 0.23, 0.14)
      for (let j = 0; j < 4; j++) {
        box(0xd87632, 0, j * 1.24 + 0.13, 0, w, 0.15, d)
        if (j < 3)
          for (let k = -1; k <= 1; k++) {
            if (random() < 0.18) continue
            const color = variation([0xbd9663, 0xbb9359, 0x739092, 0xa57549][Math.floor(random() * 4)])
            box(color, 0, j * 1.24 + 0.66, k * d * 0.31, w * 0.85, 0.92, d * 0.27)
            if (!far)
              for (const side of [-1, 1]) {
                box(0xece6dc, side * w * 0.43, j * 1.24 + 0.76, k * d * 0.31, 0.024, 0.17, 0.28)
                box(0x545858, 0, j * 1.24 + 0.66, k * d * 0.31 + side * 0.48, w * 0.86, 0.94, 0.054)
              }
          }
      }
      box(0x344958, 0, 4.18, 0, w + 0.12, 0.14, d + 0.12)
      for (const k of [-1, 1]) box(0xd2dbda, k * w * 0.5, 3.91, 0, 0.08, 0.21, 0.63)
      break
    case "ruin":
    case "rubble":
      for (let j = 0; j < 6; j++) {
        const z1 = (random() - 0.5) * 0.51
        box(
          variation(0x928778),
          ((j - 2.5) * w) / 6,
          h * 0.22,
          z1 * d,
          w * 0.21,
          h * (0.6 + random() * 0.72),
          d * 0.62,
          (random() - 0.5) * 0.33,
        )
      }
      break
    default: {
      const long = w > d
      box(0x8c9399, 0, h * 0.27, 0, w, h * 0.61, d)
      box(0x222b30, 0, h * 0.76, 0, w, h * 0.39, d)
      for (let j = -3; j <= 3; j++)
        box(
          0xf6ad34,
          long ? j * w * 0.14 : 0,
          h * 0.76,
          long ? 0 : j * d * 0.14,
          long ? w * 0.071 : w + 0.03,
          h * 0.38,
          long ? d + 0.05 : d * 0.074,
          0.07,
        )
      if (kind === "bridge") for (const k of [-1, 1]) box(0x756853, k * w * 0.39, 0.11, 0, 0.32, 0.38, 3.4)
    }
  }
}

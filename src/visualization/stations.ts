import * as T from "three"
import { offset } from "../core/math"
import type { Land } from "../terrain/land"
import { paint, PAD_RADIUS, type Station } from "../field/types"

// Survey markers are non-solid optical aids. Existing terrain, vegetation,
// structures and moving vehicles still occlude them in the shared depth buffer.
export class Stations {
  readonly root = new T.Group()
  private signature = ""
  update(list: Station[], land: Land, reset: boolean) {
    const signature = JSON.stringify(list)
    if (!reset && signature === this.signature) return
    this.clear()
    this.signature = signature
    for (const pad of list) this.build(pad, land)
  }
  private build(pad: Station, land: Land) {
    const color = paint[pad.color]
    const led = new T.MeshBasicMaterial({ color, side: T.DoubleSide })
    const white = new T.MeshBasicMaterial({ color: 0xf6fbff, side: T.DoubleSide })
    const housing = new T.MeshStandardMaterial({ color: 0x1e2b35, metalness: 0.55, roughness: 0.46 })
    const trim = new T.MeshStandardMaterial({ color: 0x8d9ea6, metalness: 0.67, roughness: 0.32 })
    const marker = new T.Group(),
      p = offset(pad, pad.yaw, 2.4)
    marker.rotation.y = pad.yaw
    marker.position.set(p.x, land.height(p.x, p.z), p.z)
    this.root.add(marker)
    const box = (m: T.Material, w: number, h: number, d: number, x: number, y: number, z: number) => {
      const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), m)
      mesh.position.set(x, y, z)
      marker.add(mesh)
      return mesh
    }
    for (const x of [-1.03, 1.03]) {
      box(housing, 0.2, 2.4, 0.22, x, 0.66, 0.08)
      box(trim, 0.34, 0.2, 0.43, x, 0.13, 0.05)
      for (const y of [0.48, 0.73, 0.98]) box(white, 0.212, 0.1, 0.232, x, y, 0.08)
    }
    box(housing, 2.79, 1.72, 0.22, 0, 2, 0.1)
    box(trim, 2.85, 0.07, 0.27, 0, 2.86, 0.09)
    box(led, 2.58, 1.5, 0.255, 0, 2, 0.1)
    for (const x of [-1.18, 1.18]) {
      box(housing, 0.14, 0.19, 0.14, x, 2.93, 0.08)
      box(led, 0.097, 0.22, 0.096, x, 3.11, 0.08)
    }
    for (const y of [1.55, 2.0])
      for (const s of [-1, 1]) {
        const chevron = box(white, 0.49, 0.09, 0.28, 0.189 * s, y, 0.1)
        chevron.rotation.z = s * 0.58
      }
    // Project the rings onto the terrain instead of placing a flat disc in midair.
    const arc = (inner: number, outer: number, start: number, length: number, material: T.Material) => {
      const xyz: number[] = [],
        indices: number[] = []
      const count = Math.max(4, Math.ceil(length * 17))
      for (let i = 0; i <= count; i++) {
        const a = start + (i * length) / count
        for (const r of [inner, outer]) {
          const x = pad.x + r * Math.sin(a),
            z = pad.z + r * Math.cos(a)
          xyz.push(x, land.height(x, z) + 0.082, z)
        }
        if (i) {
          const n = 2 * i
          indices.push(n - 2, n, n + 1, n - 2, n + 1, n - 1)
        }
      }
      const geometry = new T.BufferGeometry()
      geometry.setAttribute("position", new T.Float32BufferAttribute(xyz, 3))
      geometry.setIndex(indices)
      this.root.add(new T.Mesh(geometry, material))
    }
    arc(PAD_RADIUS - 0.16, PAD_RADIUS, 0, Math.PI * 2, led)
    arc(0.34, 0.41, 0, Math.PI * 2, white)
    for (let i = 0; i < 8; i++) arc(1.3, 1.38, (i * Math.PI) / 4, 0.29, white)
  }
  clear() {
    const materials = new Set<T.Material>()
    this.root.traverse((o) => {
      if (o instanceof T.Mesh) {
        o.geometry.dispose()
        materials.add(o.material)
      }
    })
    for (const material of materials) material.dispose()
    this.root.clear()
    this.signature = ""
  }
}

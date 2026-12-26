import * as T from "three"
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import { axle, type Pose, type Wheel } from "../robot/interfaces"

const steel = 0x66717a,
  metal = 0xc5c8c2,
  white = 0xeeeadd,
  dark = 0x222933,
  black = 0x10151c,
  orange = 0xff6514
// Bake the fasteners and tread blocks into material batches once per rigid assembly.
function assembly(
  build: (
    box: (
      c: number,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      bevel?: number,
      rz?: number,
      rx?: number,
    ) => void,
    cylinder: (
      c: number,
      r: number,
      h: number,
      x: number,
      y: number,
      z: number,
      rz?: number,
      rx?: number,
    ) => void,
  ) => void,
) {
  const parts = new Map<number, T.BufferGeometry[]>()
  function part(c: number, g: T.BufferGeometry, x: number, y: number, z: number, rz = 0, rx = 0) {
    if (g.index) g = g.toNonIndexed()
    g.rotateZ(rz).rotateX(rx).translate(x, y, z)
    if (!parts.has(c)) parts.set(c, [])
    parts.get(c)!.push(g)
  }
  build(
    (c, w, h, d, x, y, z, b = 0, rz = 0, rx = 0) =>
      part(c, b ? new RoundedBoxGeometry(w, h, d, 1, b) : new T.BoxGeometry(w, h, d), x, y, z, rz, rx),
    (c, r, h, x, y, z, rz = 0, rx = 0) => part(c, new T.CylinderGeometry(r, r, h, 24), x, y, z, rz, rx),
  )
  const group = new T.Group()
  for (const [color, list] of parts) {
    const m = new T.MeshStandardMaterial({
      color,
      metalness: color === steel || color === metal ? 0.52 : 0.1,
      roughness: color === black ? 0.89 : 0.53,
    })
    if ([0xccff4e, 0xff2d0c, 0xeaffff, 0x258abc].includes(color))
      m.emissive.setHex(color).multiplyScalar(1.55)
    const mesh = new T.Mesh(mergeGeometries(list), m)
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
    for (const g of list) g.dispose()
  }
  return group
}
export class Rover {
  root = new T.Group()
  wheels: T.Group[] = []
  lidar = new T.Group()
  lights: T.SpotLight[] = []
  constructor() {
    this.root.add(
      assembly((box, cyl) => {
        box(dark, 1.13, 0.38, 2, 0, 0.01, 0, 0.09)
        box(steel, 1.29, 0.09, 2.13, 0, 0.16, 0, 0.035)
        box(white, 1.27, 0.3, 1.91, 0, 0.31, 0, 0.075)
        box(orange, 1.3, 0.085, 1.78, 0, 0.26, 0, 0.024)
        box(black, 1.22, 0.24, 0.19, 0, 0.21, -0.963, 0.036)
        box(steel, 1.31, 0.085, 0.13, 0, 0.025, -1.09, 0.028)
        box(black, 0.8, 0.31, 0.65, 0, 0.55, -0.49, 0.055)
        box(orange, 0.84, 0.1, 0.69, 0, 0.702, -0.49, 0.034)
        for (let j = 0; j < 9; j++) box(dark, 0.058, 0.015, 0.45, (j - 4) * 0.078, 0.758, -0.49)
        for (const k of [-1, 1]) {
          box(white, 0.18, 0.22, 0.85, k * 0.51, 0.52, -0.43, 0.032)
          box(black, 0.17, 0.19, 0.7, k * 0.52, 0.53, 0.4, 0.028)
          box(orange, 0.18, 0.045, 0.73, k * 0.51, 0.63, 0.4, 0.015)
          box(black, 0.35, 0.17, 0.1, k * 0.405, 0.32, 0.972, 0.04)
          box(0xeaffff, 0.245, 0.073, 0.024, k * 0.405, 0.331, 1.026, 0.02)
          box(0xff2d0c, 0.223, 0.068, 0.035, k * 0.435, 0.232, -1.061, 0.018)
          box(0xccff4e, 0.08, 0.046, 0.035, k * 0.19, 0.24, -1.065)
          box(orange, 0.115, 0.19, 0.12, k * 0.52, -0.006, -1.14, 0.02)
          for (const z of [-0.83, 0, 0.83]) {
            box(steel, 0.22, 0.12, 0.16, k * 0.595, -0.112, z, 0.02, k * -0.71)
            cyl(black, 0.086, 0.24, k * 0.6, -0.21, z, Math.PI / 2)
            box(dark, 0.43, 0.055, 0.68, k * 0.742, 0.165, z, 0.026)
            box(orange, 0.036, 0.057, 0.38, k * 0.956, 0.168, z, 0.012)
          }
          for (let j = 0; j < 6; j++) box(steel, 0.018, 0.1, 0.054, k * 0.647, 0.365, -0.73 + j * 0.126)
        }
        cyl(black, 0.235, 0.1, 0, 0.5, 0.31)
        cyl(metal, 0.103, 0.68, 0, 0.85, 0.31)
        for (const y of [0.6, 0.67, 0.98, 1.04]) cyl(dark, 0.122, 0.045, 0, y, 0.31)
        box(white, 0.73, 0.255, 0.35, 0, 1.18, 0.34, 0.06)
        box(black, 0.68, 0.2, 0.08, 0, 1.18, 0.508, 0.035)
        box(steel, 0.46, 0.115, 0.028, 0, 1.18, 0.164, 0.023)
        for (const x of [-0.22, 0.22]) {
          cyl(steel, 0.088, 0.071, x, 1.19, 0.56, 0, Math.PI / 2)
          cyl(black, 0.076, 0.081, x, 1.19, 0.57, 0, Math.PI / 2)
          cyl(0x258abc, 0.04, 0.09, x, 1.19, 0.57, 0, Math.PI / 2)
        }
        cyl(dark, 0.16, 0.105, 0, 1.36, 0.33)
        cyl(black, 0.027, 0.85, 0.505, 0.98, -0.76)
        cyl(0xccff4e, 0.033, 0.075, 0.505, 1.43, -0.76)
      }),
    )
    this.lidar = assembly((box, cyl) => {
      cyl(black, 0.21, 0.16, 0, 0, 0)
      cyl(orange, 0.217, 0.05, 0, 0.075, 0)
      cyl(metal, 0.195, 0.021, 0, 0.11, 0)
      box(0xccff4e, 0.088, 0.04, 0.031, 0, 0, 0.209)
    })
    this.lidar.position.set(0, 1.48, 0.33)
    this.root.add(this.lidar)
    for (const a of axle) {
      const k = Math.sign(a.x)
      const wheel = assembly((box, cyl) => {
        cyl(black, 0.342, 0.356, 0, 0, 0, Math.PI / 2)
        for (let i = 0; i < 24; i++) {
          const r = (i * Math.PI) / 12
          box(0x282c2e, 0.373, 0.045, 0.064, 0, 0.347 * Math.cos(r), 0.347 * Math.sin(r), 0, 0, r)
        }
        cyl(dark, 0.252, 0.38, 0, 0, 0, Math.PI / 2)
        cyl(steel, 0.213, 0.402, 0, 0, 0, Math.PI / 2)
        cyl(black, 0.183, 0.422, 0, 0, 0, Math.PI / 2)
        cyl(orange, 0.116, 0.438, 0, 0, 0, Math.PI / 2)
        cyl(metal, 0.072, 0.46, 0, 0, 0, Math.PI / 2)
        for (let j = 0; j < 8; j++)
          cyl(
            metal,
            0.017,
            0.024,
            k * 0.217,
            Math.sin((j * Math.PI) / 4) * 0.15,
            Math.cos((j * Math.PI) / 4) * 0.15,
            Math.PI / 2,
          )
      })
      wheel.position.set(a.x, -0.3, a.z)
      this.root.add(wheel)
      this.wheels.push(wheel)
    }
    for (const x of [-0.4, 0.4]) {
      const lamp = new T.SpotLight(0xfff2d8, 0, 21, 0.5, 0.74, 1.35)
      lamp.position.set(x, 0.33, 1.06)
      lamp.target.position.set(x * 3, -0.8, 9)
      this.root.add(lamp, lamp.target)
      this.lights.push(lamp)
    }
  }
  update(p: Pose, w: Wheel[], t: number, night: number) {
    this.root.position.set(p.x, p.y, p.z)
    this.root.quaternion.copy(p.q)
    this.wheels.forEach((o, i) => {
      o.position.y = -w[i].extension
      o.rotation.set(w[i].spin, w[i].steering ?? 0, 0, "YXZ")
    })
    this.lidar.rotation.y = t * 9
    for (const l of this.lights) l.intensity = night * 62
  }
}

import * as T from "three"

export type Shape = "box" | "stone" | "pine" | "pole" | "disc" | "needle" | "flower" | "leaf"
export type Batch = { shape: Shape; matrix: T.Matrix4; color: T.Color }
export type Quality = "Low" | "Medium" | "High" | "Research"
const matrix = new T.Object3D()
export function addPiece(
  list: Batch[],
  shape: Shape,
  c: T.ColorRepresentation,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  ry = 0,
  rz = 0,
  rx = 0,
) {
  matrix.position.set(x, y, z)
  matrix.rotation.set(rx, ry, rz)
  matrix.scale.set(w, h, d)
  matrix.updateMatrix()
  list.push({ shape, color: new T.Color(c), matrix: matrix.matrix.clone() })
}
function pineGeometry() {
  const pos: number[] = []
  const count = 28
  function vertex(i: number, upper: boolean) {
    const j = i % count,
      a = (j * Math.PI * 2) / count
    const radius = (j % 2 ? 0.33 : 0.49) + 0.051 * Math.sin(j * 8.76)
    const r = upper ? radius * 0.62 : radius
    return [
      Math.sin(a) * r,
      (upper ? 0.39 : 0) + (j % 2 ? 0.11 : 0) + 0.084 * Math.sin(j * 83.6),
      Math.cos(a) * r,
    ]
  }
  for (let i = 0; i < count; i++) {
    const a = vertex(i, false),
      b = vertex(i + 1, false),
      c = vertex(i, true),
      d = vertex(i + 1, true)
    pos.push(...a, ...b, ...c, ...c, ...b, ...d, ...c, ...d, 0.015, 1, 0)
  }
  const g = new T.BufferGeometry()
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}
function tuft() {
  const v: number[] = []
  for (let i = 0; i < 5; i++) {
    const a = i * 2.4,
      s = Math.sin(a),
      c = Math.cos(a)
    v.push(
      s * 0.17,
      0,
      c * 0.17,
      s * 0.17 + c * 0.13,
      0,
      c * 0.17 - s * 0.13,
      s * 0.54,
      0.5 + i * 0.13,
      c * 0.54,
    )
  }
  const g = new T.BufferGeometry()
  g.setAttribute("position", new T.Float32BufferAttribute(v, 3))
  g.computeVertexNormals()
  return g
}
// Reuse GPU allocations on stream changes. Grow in powers of two only.
export class Batches {
  meshes = new Map<Shape, T.InstancedMesh>()
  geometries: Record<Shape, T.BufferGeometry> = {
    box: new T.BoxGeometry(),
    stone: new T.DodecahedronGeometry(0.58, 0),
    pine: pineGeometry(),
    pole: new T.CylinderGeometry(0.4, 0.5, 1, 9),
    disc: new T.CircleGeometry(0.5, 20).rotateX(-Math.PI / 2),
    needle: tuft(),
    flower: new T.IcosahedronGeometry(0.6),
    leaf: new T.ConeGeometry(0.5, 1, 6),
  }
  constructor(private root: T.Object3D) {}
  update(items: Batch[]) {
    const lists = new Map<Shape, Batch[]>()
    for (const v of items) {
      if (!lists.has(v.shape)) lists.set(v.shape, [])
      lists.get(v.shape)!.push(v)
    }
    for (const [shape, o] of this.meshes) o.visible = lists.has(shape)
    for (const [shape, list] of lists) {
      let mesh = this.meshes.get(shape)
      if (!mesh || mesh.instanceMatrix.count < list.length) {
        if (mesh) {
          mesh.removeFromParent()
          mesh.dispose()
          ;(mesh.material as T.Material).dispose()
        }
        const mat =
          shape === "disc"
            ? new T.MeshBasicMaterial({ transparent: true, opacity: 0.14, depthWrite: false })
            : new T.MeshLambertMaterial({
                flatShading: true,
                side: shape === "needle" || shape === "pine" ? T.DoubleSide : T.FrontSide,
              })
        mesh = new T.InstancedMesh(this.geometries[shape], mat, 2 ** Math.ceil(Math.log2(list.length)))
        mesh.castShadow = !["disc", "flower", "needle"].includes(shape)
        mesh.receiveShadow = shape !== "disc"
        mesh.frustumCulled = false
        this.meshes.set(shape, mesh)
        this.root.add(mesh)
      }
      mesh.visible = true
      mesh.count = list.length
      for (let i = 0; i < list.length; i++) {
        mesh.setMatrixAt(i, list[i].matrix)
        mesh.setColorAt(i, list[i].color)
      }
      mesh.instanceMatrix.needsUpdate = true
      mesh.instanceColor!.needsUpdate = true
    }
  }
  dispose() {
    for (const mesh of this.meshes.values()) {
      mesh.removeFromParent()
      mesh.dispose()
      ;(mesh.material as T.Material).dispose()
    }
    for (const g of Object.values(this.geometries)) g.dispose()
  }
}

import * as T from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import type { Replay, Trail } from "../curriculum/failures"
import { Land } from "../terrain/land"
import { collisionHull } from "../world/hull"
import { chassisWidth } from "../robot/interfaces"
import { Rover } from "./rover"

// Render only when the operator moves the camera or changes the selected sample.
// No physics engine, worker or writable reference to the live drive is involved.
export function inspectIncident(canvas: HTMLCanvasElement, record: Replay, samples: Trail[]) {
  const { failure: f, config, objects } = record
  const place = f.position
  const world = new T.Scene()
  world.background = new T.Color(0x111a20)
  world.fog = new T.Fog(0x111a20, 13, 36)
  const camera = new T.PerspectiveCamera(43, 1, 0.05, 86)
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: "low-power" })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
  const orbit = new OrbitControls(camera, canvas)
  orbit.enablePan = false
  orbit.minDistance = 3.8
  orbit.maxDistance = 26
  orbit.maxPolarAngle = Math.PI * 0.455
  orbit.minPolarAngle = 0.04
  const sun = new T.DirectionalLight(0xffefde, 2.35)
  sun.position.set(-6, 12, 5)
  world.add(sun, new T.HemisphereLight(0xe3f8ff, 0x97a69d, 1.8))
  const land = new Land(config)
  const side = 56
  // The same absolute 1 m vertices, triangle diagonals and height field as Rapier.
  const { xyz, idx } = land.mesh(Math.round(place.x) / side, Math.round(place.z) / side, side)
  const terrain = new T.BufferGeometry()
  terrain.setAttribute("position", new T.BufferAttribute(xyz, 3))
  terrain.setIndex(new T.BufferAttribute(idx, 1))
  terrain.computeVertexNormals()
  const base = new T.Mesh(
    terrain,
    new T.MeshLambertMaterial({
      color: 0x21333b,
      flatShading: true,
      polygonOffset: true,
      polygonOffsetUnits: 1,
      polygonOffsetFactor: 1,
    }),
  )
  world.add(base)
  const lines: number[] = []
  for (let i = 0; i < xyz.length / 3; i++) {
    if (i % (side + 1) < side) lines.push(i, i + 1)
    if (i + side + 1 < xyz.length / 3) lines.push(i, i + side + 1)
  }
  const lattice = new T.BufferGeometry()
  lattice.setAttribute("position", terrain.getAttribute("position"))
  lattice.setIndex(lines)
  world.add(
    new T.LineSegments(
      lattice,
      new T.LineBasicMaterial({ color: 0x8ab3bc, transparent: true, opacity: 0.22 }),
    ),
  )

  // Actual collision envelopes remain visible through the selected rover path.
  const cube = new T.BoxGeometry(),
    trunk = new T.CylinderGeometry(0.5, 0.5, 1, 20)
  const boxEdge = new T.EdgesGeometry(cube),
    trunkEdge = new T.EdgesGeometry(trunk, 15)
  const colors = [0x69c6d5, 0xffad5e]
  const fill = colors.map(
    (color) => new T.MeshLambertMaterial({ color, transparent: true, opacity: 0.26, depthWrite: false }),
  )
  const edge = colors.map(
    (color) => new T.LineBasicMaterial({ color, transparent: true, opacity: 0.77, depthWrite: false }),
  )
  for (const b of objects) {
    const { round, h, y } = collisionHull(b)
    const k = b.motion ? 1 : 0
    const shape = new T.Mesh(round ? trunk : cube, fill[k])
    shape.position.set(b.x, y, b.z)
    shape.scale.set(b.w, h, round ? b.w : b.d)
    shape.add(new T.LineSegments(round ? trunkEdge : boxEdge, edge[k]))
    world.add(shape)
  }

  const rover = new Rover()
  const outline = new T.LineSegments(
    boxEdge,
    new T.LineBasicMaterial({ color: 0xe3faab, transparent: true, opacity: 0.9, depthTest: false }),
  )
  outline.scale.set(chassisWidth, 0.62, 2.16)
  outline.renderOrder = 4
  rover.root.add(outline)
  world.add(rover.root)
  const path = new T.BufferGeometry().setFromPoints(samples.map((p) => new T.Vector3(p.x, p.y, p.z)))
  const track = new T.Line(path, new T.LineBasicMaterial({ color: 0xb8ff52 }))
  const dots = new T.Points(path, new T.PointsMaterial({ color: 0xc9ff87, size: 0.107 }))
  world.add(track, dots)
  const halo = new T.Mesh(
    new T.RingGeometry(1.5, 1.57, 56),
    new T.MeshBasicMaterial({ color: 0xff8e58, side: T.DoubleSide }),
  )
  halo.rotation.x = -Math.PI / 2
  halo.position.set(place.x, place.y - 0.08, place.z)
  world.add(halo)
  const draw = () => renderer.render(world, camera)
  camera.position.set(5.1, 5.9, 5.6)
  function show(index: number) {
    const p = samples[index] ?? samples[samples.length - 1]
    const offset = camera.position.clone().sub(orbit.target)
    rover.root.position.set(p.x, p.y, p.z)
    if (p.t === f.t && place.q) rover.root.quaternion.copy(place.q)
    else rover.root.rotation.set(0, p.yaw, 0)
    path.setDrawRange(0, index + 1)
    orbit.target.copy(rover.root.position)
    camera.position.copy(orbit.target).add(offset)
    orbit.update()
    draw()
    canvas.dataset.time = String(p.t)
    canvas.dataset.hulls = String(objects.length)
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas
    if (w === 0 || h === 0) return
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
    draw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  orbit.addEventListener("change", draw)
  resize()
  return {
    show,
    close() {
      observer.disconnect()
      orbit.removeEventListener("change", draw)
      orbit.dispose()
      const geometries = new Set<T.BufferGeometry>([cube, trunk, boxEdge, trunkEdge])
      const materials = new Set<T.Material>([...fill, ...edge])
      world.traverse((obj) => {
        if (obj instanceof T.Mesh || obj instanceof T.Line || obj instanceof T.Points) {
          geometries.add(obj.geometry)
          for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) materials.add(m)
        }
      })
      for (const g of geometries) g.dispose()
      for (const m of materials) m.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}

import * as T from "three"
import { Land } from "../terrain/land"
import { clamp, dist, mix, type Point } from "../core/math"
import type { Frame, MapFrame } from "../workers/frames"
import type { Chunk } from "../world/generate"
import type { Pose } from "../robot/interfaces"
import { Atmosphere } from "./sky"
import { Landscape } from "./landscape"
import { Rover } from "./rover"
import { Cameras, mountEye, type View } from "./camera"
import { Stations } from "./stations"
import { CAMERA, type Sensor } from "../vln/protocol"
import type { Quality } from "./batches"
import { pointCloud } from "../experiments/rgbd"
import type { LivePlan } from "../field/live-plan"

const asVector = (p: Point, h: number) => new T.Vector3(p.x, h, p.z)
const routeColor = 0xd2ff62
function release(o: T.Object3D) {
  o.traverse((obj) => {
    if (obj instanceof T.Mesh || obj instanceof T.Points || obj instanceof T.Line) {
      obj.geometry.dispose()
      for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) m.dispose()
    }
  })
  o.removeFromParent()
}
class Guides {
  root = new T.Group()
  dots = new T.InstancedMesh(
    new T.SphereGeometry(0.069, 7, 5),
    new T.MeshBasicMaterial({ color: routeColor }),
    156,
  )
  goal = new T.Mesh(
    new T.RingGeometry(0.63, 0.72, 42),
    new T.MeshBasicMaterial({ color: routeColor, side: T.DoubleSide }),
  )
  trail = new T.Line(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({ color: 0xe3ff95, transparent: true, opacity: 0.65 }),
  )
  constructor() {
    this.root.add(this.dots, this.goal, this.trail)
    this.goal.rotation.x = -Math.PI / 2
    this.dots.frustumCulled = false
    this.trail.geometry.setAttribute("position", new T.BufferAttribute(new Float32Array(480 * 3), 3))
    this.trail.frustumCulled = false
    this.trail.geometry.setDrawRange(0, 0)
  }
  update(f: Frame, land: Land, map?: MapFrame) {
    const mat = new T.Matrix4()
    let n = 0
    for (let i = 1; i < f.path.length; i++) {
      const a = f.path[i - 1],
        b = f.path[i]
      for (let u = 0; u < 1 && n < 156; u += 0.5) {
        const x = mix(a.x, b.x, u),
          z = mix(a.z, b.z, u)
        if (dist({ x, z }, f.pose) > 1.32)
          this.dots.setMatrixAt(n++, mat.makeTranslation(x, land.height(x, z) + 0.135, z))
      }
    }
    this.dots.count = n
    this.dots.instanceMatrix.needsUpdate = true
    this.goal.visible = !!f.goal
    if (f.goal) this.goal.position.copy(asVector(f.goal, land.height(f.goal.x, f.goal.z) + 0.18))
    if (map) {
      const trace = f.worldTrace ?? map.belief.slice(-100)
      const attr = this.trail.geometry.getAttribute("position")
      trace.forEach((p, i) => attr.setXYZ(i, p.x, land.height(p.x, p.z) + 0.08, p.z))
      attr.needsUpdate = true
      this.trail.geometry.setDrawRange(0, trace.length)
    }
  }
}
class CameraFeed {
  target = new T.WebGLRenderTarget(512, 288, {
    depthTexture: new T.DepthTexture(512, 288),
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
  })
  quad = new T.Scene()
  flat = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 2)
  material = new T.ShaderMaterial({
    uniforms: {
      rgb: { value: this.target.texture },
      range: { value: this.target.depthTexture },
      near: { value: 0.06 },
      far: { value: 340 },
      depth: { value: false },
      packDepth: { value: false },
      maxDepth: { value: 30 },
    },
    vertexShader: `varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader: `
   varying vec2 vUv;
   uniform sampler2D rgb,range;
   uniform float near,far,maxDepth;
   uniform bool depth,packDepth;
   void main(){
    float z=texture2D(range,vUv).r;
    float metres=near*far/(far-(far-near)*z);
    if(packDepth){
     float mm=metres>maxDepth?0.:floor(metres*1000.+.5);
     gl_FragColor=vec4(floor(mm/256.)/255.,mod(mm,256.)/255.,0.,1.);
     return;
    }
    float x=clamp(log(1.+metres)/log(31.),0.,1.);
    vec3 cold=vec3(.009,.021,.095),mid=vec3(.009,.48,.55),warm=vec3(.97,.91,.22);
    vec3 c=x<.55?mix(warm,mid,x/.55):mix(mid,cold,(x-.55)/.45);
    gl_FragColor=vec4(depth?c:texture2D(rgb,vUv).rgb,1.);
    #include <colorspace_fragment>
   }`,
  })
  constructor() {
    this.quad.add(new T.Mesh(new T.PlaneGeometry(2, 2), this.material))
  }
  // Read the same RGB and hardware depth attachments shown in the dashboard.
  // Pack axial depth into two channels to avoid requiring float render targets.
  read(r: T.WebGLRenderer, readColor = true, readDepth = true) {
    const { width, height } = this.target
    const bytes = new Uint8Array(width * height * 4)
    const rgb = new Uint8ClampedArray(readColor ? width * height * 3 : 0)
    const order = (i: number) => 4 * ((height - 1 - Math.floor(i / width)) * width + (i % width))
    const gamma = Array.from(
      { length: 256 },
      (_, n) => 255 * T.ColorManagement.workingToColorSpace(new T.Color(n / 255, 0, 0), T.SRGBColorSpace).r,
    )
    if (readColor) r.readRenderTargetPixels(this.target, 0, 0, width, height, bytes)
    for (let i = 0; readColor && i < width * height; i++) {
      const src = order(i)
      for (let c = 0; c < 3; c++) rgb[3 * i + c] = gamma[bytes[src + c]]
    }
    if (!readDepth) return { width, height, rgb: new Uint8Array(rgb.buffer), depth: new Uint16Array(0) }
    const packed = new T.WebGLRenderTarget(width, height, { depthBuffer: false })
    try {
      this.material.uniforms.packDepth.value = true
      r.setRenderTarget(packed)
      r.render(this.quad, this.flat)
      r.readRenderTargetPixels(packed, 0, 0, width, height, bytes)
      const depth = Uint16Array.from({ length: width * height }, (_, i) => {
        const src = order(i)
        return 256 * bytes[src] + bytes[src + 1]
      })
      return { width, height, rgb: new Uint8Array(rgb.buffer), depth }
    } finally {
      this.material.uniforms.packDepth.value = false
      r.setRenderTarget(null)
      packed.dispose()
    }
  }
  capture(r: T.WebGLRenderer) {
    const { width, height, rgb, depth } = this.read(r)
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext("2d")!,
      rgba = ctx.createImageData(width, height)
    for (let i = 0; i < width * height; i++) {
      for (let c = 0; c < 3; c++) rgba.data[4 * i + c] = rgb[3 * i + c]
      rgba.data[i * 4 + 3] = 255
    }
    ctx.putImageData(rgba, 0, 0)
    return { width, height, rgbPng: canvas.toDataURL(), axialDepthMm: Array.from(depth), rgba: rgba.data }
  }
  draw(r: T.WebGLRenderer, rect: DOMRect, area: DOMRect, depth: boolean) {
    const left = area.left - rect.left,
      bottom = rect.bottom - area.bottom
    if (!area.width) return
    r.setViewport(left, bottom, area.width, area.height)
    r.setScissor(left, bottom, area.width, area.height)
    r.setScissorTest(true)
    this.material.uniforms.depth.value = depth
    r.render(this.quad, this.flat)
    r.setScissorTest(false)
  }
  dispose() {
    release(this.quad)
    this.target.dispose()
  }
}

export class Scene {
  renderer: T.WebGLRenderer
  world = new T.Scene()
  cameras: Cameras
  rover = new Rover()
  guides = new Guides()
  feed = new CameraFeed()
  private fieldFeed?: CameraFeed
  private stations = new Stations()
  land?: Land
  landscape?: Landscape
  sky?: Atmosphere
  quality: Quality = "Medium"
  view: View = "Follow"
  lines = true
  private chunks: Chunk[] = []
  private frame?: Frame
  private previous?: Frame
  private received = 0
  private last = 0
  private next = 0
  private total = 0
  private sampleStart = 0
  private width = 0
  private height = 0
  private frameAt = 0
  private initialized = false
  private sensorFrame?: { time: number; data: Frame; matrix: number[] }
  private shadow = new T.Mesh(
    new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader:
        "varying vec2 v;void main(){v=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader:
        "varying vec2 v;void main(){float d=length(v);float a=1.-smoothstep(.28,1.,d);gl_FragColor=vec4(.045,.037,.026,a*.66);}",
    }),
  )
  constructor(
    private canvas: HTMLCanvasElement,
    private fps: (v: number, draws: number) => void,
    private error: (e: string) => void,
  ) {
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    })
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFSoftShadowMap
    this.world.add(this.rover.root, this.guides.root, this.shadow, this.stations.root)
    this.shadow.scale.set(1.52, 1, 1.92)
    this.cameras = new Cameras(canvas)
    this.canvas.addEventListener("webglcontextlost", this.lost)
    this.next = requestAnimationFrame(this.animate)
  }
  private lost = (e: Event) => {
    e.preventDefault()
    this.error("WebGL context lost. Reload to restore your last local checkpoint.")
  }
  private readCamera() {
    const packet = this.sensorFrame
    if (!packet || this.view !== "Sensors") throw Error("Wait for a camera frame")
    const { data: f, time, matrix } = packet
    return {
      seed: f.config.seed,
      startingBiome: f.config.biome,
      observationTime: f.t,
      cameraTime: time,
      observation: f.obs,
      cameraToWorldColumnMajor: matrix,
      verticalFovDegrees: this.cameras.eye.fov,
      invalidDepth: 0,
      depthLimitMm: 30000,
      origin: "top left, row major",
      ...this.feed.capture(this.renderer),
    }
  }
  capture() {
    const { rgba: _pixels, ...packet } = this.readCamera()
    return packet
  }
  // Use the physical mount, the exact pre-decision pose and the same world
  // objects as the console. A spectator's interpolated pose, orbit camera or
  // guide overlays must never become part of a controller observation.
  policyFrame(step: number, sensors: Sensor[]) {
    const f = this.frame
    if (!f?.field || f.field.step !== step || f.field.phase !== "thinking" || !this.sky || !this.landscape)
      throw Error("World and policy frame are not synchronized.")
    return this.renderPolicySensors(f, sensors)
  }
  // The continuous world pauses at every decision. The latest frame is the pre-action pose.
  livePolicyFrame(step: number, sensors: Sensor[]) {
    const f = this.frame
    if (
      !f?.liveVln ||
      f.liveVln.step !== step ||
      f.liveVln.phase !== "thinking" ||
      !this.sky ||
      !this.landscape
    )
      throw Error("World and live policy frame are not synchronized.")
    return this.renderPolicySensors(f, sensors)
  }
  private renderPolicySensors(f: Frame, sensors: Sensor[]) {
    const r = this.renderer,
      sky = this.sky
    if (!sensors.includes("rgb") && !sensors.includes("depth_mm")) return
    if (!sky) throw Error("The scene is not ready for the policy camera.")
    if (r.getContext().isContextLost()) throw Error("The RGB-D camera lost WebGL. Run stopped.")
    const { width, height, hfov_deg, max_depth_m } = CAMERA
    const feed = (this.fieldFeed ??= new CameraFeed())
    feed.target.setSize(width, height)
    feed.material.uniforms.maxDepth.value = max_depth_m
    const eye = new T.PerspectiveCamera(
      (2 * Math.atan((Math.tan((hfov_deg * Math.PI) / 360) * height) / width) * 180) / Math.PI,
      width / height,
      0.06,
      340,
    )
    mountEye(eye, f.pose)
    const pos = new T.Vector3().copy(f.pose)
    const night = sky.update(pos, eye, f.t, f.weather, f.obs.surface.biome)
    this.rover.update(f.pose, f.wheels, f.t, night)
    const guides = this.guides.root.visible,
      shadow = this.shadow.visible
    // PointsMaterial uses the *display* height and pixel ratio even for an
    // offscreen target. Preserve the weather footprint from the reference
    // 1440 x 960 capture (68 px toolbar) on every spectator display.
    const particles = sky.rain.material,
      displaySize = particles.size
    try {
      particles.size =
        (displaySize * (960 - 68)) / Math.max(1, r.getSize(new T.Vector2()).y * r.getPixelRatio())
      this.guides.root.visible = false
      this.shadow.visible = false
      r.setRenderTarget(feed.target)
      r.render(this.world, eye)
      return feed.read(r, sensors.includes("rgb"), sensors.includes("depth_mm"))
    } finally {
      particles.size = displaySize
      this.guides.root.visible = guides
      this.shadow.visible = shadow
      r.setRenderTarget(null)
    }
  }
  cloud() {
    const packet = this.readCamera()
    return { seed: packet.seed, cameraTime: packet.cameraTime, binary: pointCloud(packet, packet.rgba) }
  }
  private clearTerrain() {
    this.landscape?.dispose()
    if (this.sky) {
      for (const o of [
        this.sky.sky,
        this.sky.ridge,
        this.sky.rain,
        this.sky.light,
        this.sky.ambient,
        this.sky.light.target,
      ])
        release(o)
      this.sky.light.shadow.dispose()
    }
  }
  private build(f: Frame) {
    this.sensorFrame = undefined
    this.clearTerrain()
    this.land = new Land(f.config)
    this.landscape = new Landscape(this.land, this.quality)
    this.sky = new Atmosphere(this.world, f.config.seed)
    this.world.add(this.landscape.root)
    this.cameras.fresh = true
    this.renderer.shadowMap.enabled = this.quality === "High" || this.quality === "Medium"
    this.sky.light.shadow.mapSize.setScalar(this.quality === "High" ? 2048 : 1024)
    this.initialized = true
    this.width = 0
  }
  setQuality(value: Quality) {
    if (value !== this.quality) {
      this.quality = value
      this.initialized = false
      if (this.frame) this.receive(this.frame, undefined, this.chunks)
    }
  }
  private preview?: LivePlan
  previewPlan(plan?: LivePlan) {
    this.preview = plan
    if (this.frame && this.land) this.drawPlan(this.frame, false)
  }
  private drawPlan(f: Frame, reset: boolean, map?: MapFrame) {
    const draft = !f.field && f.paused && this.preview?.at === Math.round(f.t * 60) ? this.preview : undefined
    this.stations.update(f.field?.stations ?? draft?.stations ?? f.liveVln?.stations ?? [], this.land!, reset)
    this.guides.update(
      draft ? { ...f, goal: draft.goal, path: draft.reference?.points ?? [] } : f,
      this.land!,
      map,
    )
  }
  pickFloor(clientX: number, clientY: number): Point | undefined {
    if (!this.landscape || this.view === "Sensors") return
    const rect = this.canvas.getBoundingClientRect()
    const ray = new T.Raycaster()
    ray.setFromCamera(
      new T.Vector2(
        (2 * (clientX - rect.left)) / rect.width - 1,
        1 - (2 * (clientY - rect.top)) / rect.height,
      ),
      this.view === "First person" ? this.cameras.eye : this.cameras.main,
    )
    const hit = ray.intersectObjects([...this.landscape.floors.values()], false)[0]
    if (!hit) return
    return { x: hit.point.x, z: hit.point.z }
  }
  receive(f: Frame, map?: MapFrame, chunks?: Chunk[]) {
    const reset =
      !this.frame ||
      f.field?.key !== this.frame.field?.key ||
      this.frame.config.seed !== f.config.seed ||
      this.frame.config.biome !== f.config.biome ||
      this.frame.config.room !== f.config.room ||
      f.t < this.frame.t
    if (reset || !this.initialized) this.build(f)
    if (chunks) {
      this.chunks = chunks
      this.landscape!.sync(chunks, f.center)
    }
    this.landscape!.dynamic(f.movers, f.temporary)
    this.drawPlan(f, reset, map)
    this.previous = reset ? undefined : this.frame
    this.frame = f
    this.received = performance.now()
  }
  private animate = (now: number) => {
    this.next = requestAnimationFrame(this.animate)
    const f = this.frame
    if (!f || !this.landscape || !this.sky || !this.land) return
    const interval = this.quality === "Research" ? 200 : this.quality === "Low" ? 32 : 0
    if (now - this.frameAt < interval) return
    this.frameAt = now
    try {
      const r = this.renderer,
        rect = this.canvas.getBoundingClientRect()
      const w = Math.floor(rect.width),
        h = Math.floor(rect.height)
      if (w < 1 || h < 1) return
      if (w !== this.width || h !== this.height) {
        this.width = w
        this.height = h
        const limit =
          this.quality === "High"
            ? 1.8
            : this.quality === "Medium"
              ? 1.2
              : this.quality === "Low"
                ? 0.8
                : 0.58
        r.setPixelRatio(Math.min(window.devicePixelRatio, limit))
        r.setSize(w, h, false)
        this.cameras.main.aspect = w / h
        this.cameras.main.updateProjectionMatrix()
      }
      const before = this.previous ?? f
      const dt = clamp((now - this.last) / 1000, 0.001, 0.15)
      const frac = f.paused
        ? 1
        : clamp((now - this.received) / clamp(((f.t - before.t) * 1000) / f.speed, 42, 200))
      const time = mix(before.t, f.t, frac)
      const pos = new T.Vector3().copy(before.pose).lerp(f.pose, frac)
      const rot = new T.Quaternion().copy(before.pose.q).slerp(new T.Quaternion().copy(f.pose.q), frac)
      const a = new T.Vector3(0, 0, 1).applyQuaternion(rot)
      const pose: Pose = { ...f.pose, x: pos.x, y: pos.y, z: pos.z, q: rot, yaw: Math.atan2(a.x, a.z) }
      this.cameras.set(this.view)
      const camera = this.cameras.update(pose, time, dt, this.land, this.landscape.obstacles)
      const night = this.sky.update(pos, camera, time, f.weather, f.obs.surface.biome)
      this.rover.update(
        pose,
        f.wheels.map((wheel, i) => ({
          ...wheel,
          steering: mix(before.wheels[i].steering ?? 0, wheel.steering ?? 0, frac),
          spin: mix(before.wheels[i].spin, wheel.spin, frac),
        })),
        time,
        night,
      )
      this.shadow.position.set(pos.x, this.land.height(pos.x, pos.z) + 0.05, pos.z)
      this.shadow.quaternion.copy(rot)
      this.guides.root.visible = this.lines && this.view !== "First person"
      const eye = this.cameras.eye
      eye.aspect = this.view === "Sensors" ? 16 / 9 : w / h
      eye.updateProjectionMatrix()
      if (this.view === "Sensors") {
        this.guides.root.visible = false
        r.setRenderTarget(this.feed.target)
        r.render(this.world, eye)
        this.sensorFrame = { time, data: f, matrix: eye.matrixWorld.toArray() }
        r.setRenderTarget(null)
        this.guides.root.visible = this.lines
      }
      r.setViewport(0, 0, w, h)
      r.render(this.world, camera)
      const draws = r.info.render.calls
      if (this.view === "Sensors") {
        for (const id of ["rgb", "depth"]) {
          const el = document.getElementById("feed-" + id)
          if (el) this.feed.draw(r, rect, el.getBoundingClientRect(), id === "depth")
        }
        r.setViewport(0, 0, w, h)
      }
      if (!this.sampleStart) this.sampleStart = now
      this.total++
      this.last = now
      if (now - this.sampleStart >= 1000) {
        const fps = Math.round((this.total * 1000) / (now - this.sampleStart))
        this.fps(fps, draws)
        // Sample renderer counters together with the most recent worker frame.
        // Browser soak tests can read these without accessing simulator internals.
        this.canvas.dataset.runtime = JSON.stringify({
          t: f.t,
          seed: f.config.seed,
          quality: this.quality,
          speed: f.speed,
          fps,
          draws,
          ...r.info.memory,
          programs: r.info.programs?.length,
          ...f.counters,
          goals: f.metrics.goals,
          rollovers: f.metrics.rollovers,
          steering: f.wheels[0].steering ?? 0,
          collisions: f.metrics.collisions,
          distance: f.metrics.distance,
        })
        this.sampleStart = now
        this.total = 0
      }
    } catch (e) {
      cancelAnimationFrame(this.next)
      this.error("Rendering stopped · " + String(e))
    }
  }
  dispose() {
    cancelAnimationFrame(this.next)
    delete this.canvas.dataset.runtime
    this.canvas.removeEventListener("webglcontextlost", this.lost)
    this.cameras.orbit.dispose()
    this.clearTerrain()
    this.feed.dispose()
    this.fieldFeed?.dispose()
    this.stations.clear()
    this.guides.dots.dispose()
    release(this.world)
    this.renderer.dispose()
  }
}

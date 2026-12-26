import { Scene } from "../visualization/scene"
import type { View } from "../visualization/camera"
import { CAMERA, STEP, parseAction } from "../vln/protocol"
import { Agent as Station } from "../../examples/vln/field.mjs"
import { Agent as Odometry } from "../../examples/vln/odometry.mjs"
import type { Input, Output } from "./messages"
import type { LiveVlnStatus } from "../field/live"

export type ImagePair = NonNullable<ReturnType<Scene["livePolicyFrame"]>>
export type ViewState = {
  mode: Extract<Output, { type: "view" }>["mode"]
  status: LiveVlnStatus
  speed: number
  image?: ImagePair
}

export function openSession(
  canvas: HTMLCanvasElement,
  update: (view: ViewState) => void,
  notify: (m: Output) => void,
) {
  let policy: Station,
    image: ImagePair | undefined,
    disposed = false
  const fatal = () => {
    if (!disposed) notify({ type: "error" })
  }
  const worker = new Worker(new URL("./drive.worker.ts", import.meta.url), { type: "module" })
  let scene: Scene
  try {
    scene = new Scene(canvas, () => {}, fatal)
  } catch (error) {
    worker.terminate()
    throw error
  }
  if (localStorageQuality() === "Research") scene.setQuality("Research")
  else if (matchMedia("(max-width: 760px)").matches && navigator.hardwareConcurrency <= 4)
    scene.setQuality("Low")
  // Keep the rover and the target in frame on a portrait display. This only
  // changes the spectator's lens, never the on-board 160 x 96 camera.
  const fit = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect
    if (!width || !height) return
    const fov = (2 * Math.atan((Math.tan((23 * Math.PI) / 180) * height) / width) * 180) / Math.PI
    scene.cameras.main.fov = Math.max(55, Math.min(86, fov))
    scene.cameras.main.updateProjectionMatrix()
  })
  fit.observe(canvas)
  const send = (message: Input) => worker.postMessage(message)
  const stopHidden = () => {
    if (document.hidden) send({ type: "pause" })
  }
  document.addEventListener("visibilitychange", stopHidden)
  worker.onerror = fatal
  worker.onmessageerror = fatal
  worker.onmessage = ({ data: m }: MessageEvent<Output>) => {
    if (disposed) return
    if (m.type !== "view") {
      notify(m)
      return
    }
    try {
      const f = m.data
      const status = f.liveVln!
      scene.receive(f, undefined, m.chunks)
      if (m.observe) {
        if (status.step === 0) {
          policy = typeof status.choice === "object" ? new Odometry() : new Station()
          policy.on_instruction(status.instruction)
        }
        // The spectator camera, route, world pose, goal and scoring data
        // stay outside the policy packet. Only sample declared sensors.
        image = scene.livePolicyFrame(status.step, status.sensors)
        const obs = {
          ...m.observe,
          dt: STEP,
          ...(image
            ? {
                rgb: image.rgb,
                depth_mm: image.depth,
                width: image.width,
                height: image.height,
                hfov_deg: CAMERA.hfov_deg,
              }
            : {}),
        }
        const t = performance.now()
        const action = parseAction(policy.act(obs))
        send({ type: "decision", turn: status.turn, step: status.step, action, ms: performance.now() - t })
      }
      if (m.mode === "ready" || m.mode === "manual") image = undefined
      update({ mode: m.mode, status, speed: f.obs.speed, image })
      if (m.result || (m.observe && status.step === 0) || m.mode === "rollover") notify(m)
    } catch (e) {
      console.error(e)
      fatal()
    }
  }
  return {
    send,
    look(view: View, lines: boolean) {
      scene.view = view
      scene.lines = lines
    },
    pick(x: number, y: number) {
      return scene.pickFloor(x, y)
    },
    dispose() {
      if (disposed) return
      disposed = true
      fit.disconnect()
      document.removeEventListener("visibilitychange", stopHidden)
      worker.terminate()
      scene.dispose()
    },
  }
}

function localStorageQuality() {
  // The demo must also run when browser storage is blocked.
  try {
    return localStorage.getItem("quality")
  } catch {
    return null
  }
}
export type Session = ReturnType<typeof openSession>

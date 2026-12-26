import { render } from "./camera.ts"
import { CAMERA, MAX_STEPS, STEP, type Decision, type Packet, type SensorPacket } from "./protocol.ts"
import { makePacket } from "./inputs.ts"
import type { Depot } from "./depot"

function bytes(array: Uint8Array) {
  let result = ""
  for (let i = 0; i < array.length; i += 8192) result += String.fromCharCode(...array.subarray(i, i + 8192))
  return btoa(result)
}

// Reconstruct only the observation sent at the start of a decision. Steering,
// episode metrics and world coordinates stay out of the controller input.
export function atDecision(depot: Depot, instruction: string, d: Decision) {
  const { rgb, depth } = render(depot, d.pose, d.sensors?.includes("rgb"), d.sensors?.includes("depth_mm"))
  const { width, height, hfov_deg } = CAMERA
  const depthBuffer = new Uint8Array(depth.length * 2),
    view = new DataView(depthBuffer.buffer)
  depth.forEach((mm, i) => view.setUint16(i * 2, mm, true))
  const fields = {
    instruction,
    step: d.step,
    max_steps: MAX_STEPS,
    dt: STEP,
    ...d.motion,
    width,
    height,
    hfov_deg,
  }
  const packet: Packet = { ...fields, rgb: bytes(rgb), depth_mm: bytes(depthBuffer) }
  if (d.sensors) {
    const actual = makePacket(instruction, d.step, MAX_STEPS, d.motion, { ...packet, ...d.laser }, d.sensors)
    return { packet: actual, fields, rgb, depth }
  }
  return { packet, fields, rgb, depth }
}

export async function checkPacket(packet: SensorPacket, fingerprint?: string) {
  if (!fingerprint)
    throw Error("This report predates observation hashes. Record a new comparison to export verified frames.")
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(packet)))
  if (Array.from(new Uint8Array(hash), (c) => c.toString(16).padStart(2, "0")).join("") !== fingerprint)
    throw Error("Input hash differs at step " + packet.step + ". Export canceled.")
}

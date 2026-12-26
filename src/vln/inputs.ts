import {
  CAMERA,
  STEP,
  parseAction,
  type SensorPacket,
  type Sensor,
  type Laser,
  type Motion,
} from "./protocol.ts"

export function normalizeSensors(raw: unknown): Sensor[] {
  const items = typeof raw === "string" ? [raw] : raw
  if (!Array.isArray(items)) throw Error("Declare SENSORS as an array of rgb, depth_mm or lidar.")
  const names = items.map((item) => {
    const s = String(item).toLowerCase().trim()
    if (s === "rgb" || s === "lidar" || s === "depth_mm") return s
    if (s === "depth") return "depth_mm"
    throw Error("Unsupported sensor " + s + ". Available inputs are rgb, depth_mm and lidar.")
  })
  return (["rgb", "depth_mm", "lidar"] as const).filter((s) => names.includes(s))
}
export function makePacket(
  instruction: string,
  step: number,
  max_steps: number,
  motion: Motion,
  readings: Partial<Laser> & { rgb?: string; depth_mm?: string },
  sensors: Sensor[],
): SensorPacket {
  if (
    !motion ||
    !Number.isFinite(motion.speed) ||
    !Number.isFinite(motion.heading) ||
    typeof motion.collision !== "boolean"
  )
    throw Error("Invalid rover motion.")
  const previous = motion.previous === null ? null : parseAction(motion.previous)
  const packet: SensorPacket = {
    instruction,
    step,
    max_steps,
    dt: STEP,
    collision: motion.collision,
    speed: motion.speed,
    heading: motion.heading,
    previous,
  }
  const { width, height, hfov_deg } = CAMERA
  if (sensors.includes("rgb") || sensors.includes("depth_mm"))
    Object.assign(packet, { width, height, hfov_deg })
  for (const id of ["rgb", "depth_mm"] as const)
    if (sensors.includes(id)) {
      const value = readings[id]
      if (
        typeof value !== "string" ||
        value.length !== (width * height * (id === "rgb" ? 3 : 2) * 4) / 3 ||
        !/^[a-zA-Z0-9+/]+$/.test(value)
      )
        throw Error("Invalid " + id + " camera frame.")
      packet[id] = value
    }
  if (sensors.includes("lidar")) {
    const { lidar, lidar_angles, lidar_max_m } = readings
    if (
      !Array.isArray(lidar) ||
      !Array.isArray(lidar_angles) ||
      !lidar.length ||
      lidar.length > 108 ||
      lidar_angles.length !== lidar.length ||
      typeof lidar_max_m !== "number" ||
      !Number.isFinite(lidar_max_m) ||
      lidar_max_m <= 0 ||
      !lidar.every((x) => Number.isFinite(x) && x >= 0 && x <= lidar_max_m) ||
      !lidar_angles.every((a) => Number.isFinite(a) && Math.abs(a) <= Math.PI + 1e-6)
    )
      throw Error("Invalid LiDAR ranges or bearings.")
    Object.assign(packet, { lidar, lidar_angles, lidar_max_m })
  }
  return packet
}

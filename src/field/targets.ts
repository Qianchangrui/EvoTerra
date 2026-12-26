import { angle, dist, offset, toward, type Point } from "../core/math.ts"
import type { Simulation } from "../simulation/simulation"
import type { WorldMap } from "./planner"
import { gap, type Kind } from "../world/generate.ts"
import { type Landmark, type Paint, type Station, type Target } from "./types.ts"

// The operator selects a goal in the real streamed world. Only the visible
// markers and the instruction can affect policy input. Never send this list.
export function targetsFor(sim: Simulation, map: WorldMap, far = false, outOfView = false): Target[] {
  const start = sim.phy.pose(),
    obs = sim.objects.filter((o) => o.kind !== "arch")
  const pads: Station[] = []
  const valid = (p: Point, margin: number) => map.clear(p, margin, 0.38)
  for (const [index, color] of (["blue", "orange", "green"] as Paint[]).entries()) {
    const candidates: { point: Point; yaw: number; cost: number }[] = []
    const turn = sim.config.room ? [0, -0.3, 0.35][Math.abs(sim.config.seed) % 3] : 0
    // Leave a margin beyond the camera's 46 degree horizontal half-angle,
    // including the physical width of the nearest sign. Vary the search side.
    const desired = outOfView
      ? [1.96, -1.83, 2.87][index] * (sim.config.seed % 2 === 0 ? 1 : -1) + turn
      : [0.22, -0.48, 0.82][index] + turn
    for (let i = -24; i < 24; i++) {
      const a = (i * Math.PI) / 24,
        yaw = start.yaw + a
      if (outOfView && Math.abs(a) < 1.31) continue
      for (const length of far ? [28, 32, 36, 40, 44, 48, 52] : [9, 11.5, 14, 16.5, 7, 19.5, 23]) {
        const point = offset(start, yaw, length),
          board = offset(point, yaw, 2.4)
        if (
          !valid(point, 1.8) ||
          !valid(board, 1.2) ||
          pads.some((p) => dist(point, p) < 5 || Math.abs(angle(yaw - p.yaw)) < 0.33)
        )
          continue
        let blocked = 0
        for (let d = 1.5; d < length; d += 0.7) {
          const p = offset(start, yaw, d)
          if (!valid(p, 1.43)) blocked++
        }
        const cost =
          Math.abs(angle(a - desired)) * 6 +
          Math.abs(length - (far ? [36, 40, 44] : [11.5, 14, 16.5])[index]) * 0.5 +
          blocked * (far ? 0.25 : 1.45) +
          (outOfView ? 0 : Math.max(0, Math.abs(a) - 0.73) * 5)
        candidates.push({ point, yaw, cost })
      }
    }
    for (const pick of candidates.sort((a, b) => a.cost - b.cost).slice(0, 8)) {
      const pad: Station = { id: "pad-" + color, kind: "pad", color, ...pick.point, yaw: angle(pick.yaw) }
      if (map.plan(pad, null).distance !== null) {
        pads.push(pad)
        break
      }
    }
  }
  const natural: Landmark[] = []
  for (const o of obs
    .filter((o) => !o.motion && !o.until && gap(start, o) > 3.6 && gap(start, o) < 27)
    .sort((a, b) => gap(start, a) - gap(start, b))) {
    const bearing = angle(toward(start, o) - start.yaw)
    const side =
      Math.abs(bearing) > 2.3 ? "behind" : Math.abs(bearing) < 0.24 ? "ahead" : bearing > 0 ? "left" : "right"
    if (natural.some((t) => t.object === o.kind && t.side === side)) continue
    natural.push({ kind: "landmark", id: o.id, object: o.kind, x: o.x, z: o.z, w: o.w, d: o.d, side })
  }
  return [...pads, ...natural.slice(0, 14)]
}
const objects: Record<Kind, [string, string]> = {
  pine: ["pine", "松树"],
  boulder: ["boulder", "岩石"],
  log: ["fallen log", "倒木"],
  tower: ["building", "楼房"],
  shelf: ["shelf", "货架"],
  crate: ["crate", "货箱"],
  barrier: ["barrier", "护栏"],
  ruin: ["ruin", "遗迹"],
  truck: ["truck", "卡车"],
  gate: ["gate", "大门"],
  rubble: ["rubble", "碎石"],
  bridge: ["bridge", "桥"],
  arch: ["arch", "拱门"],
}
export const colorName: Record<Paint, string> = {
  blue: "蓝色",
  green: "绿色",
  orange: "橙色",
  purple: "紫色",
  yellow: "黄色",
}
const where = {
  ahead: ["straight ahead", "正前方"],
  behind: ["behind you", "后方"],
  left: ["on your left", "左侧"],
  right: ["on your right", "右侧"],
}
export function targetName(t: Target, zh: boolean) {
  if (t.kind === "pad") return zh ? colorName[t.color] + "停靠区" : t.color + " station"
  return zh ? where[t.side][1] + " · " + objectName(t)[1] : objectName(t)[0] + " " + where[t.side][0]
}
function objectName(t: Landmark) {
  if (!t.id.startsWith("room/")) return objects[t.object]
  if (t.id.includes("books")) return ["bookcase", "书架"]
  if (t.id.includes("table")) return ["work table", "工作台"]
  if (t.object === "crate") return ["sofa", "沙发"]
  return ["wall", "墙体"]
}
export function describe(target: Target | null, via: Station | null, zh = false) {
  if (!target) return ""
  if (target.kind === "landmark")
    return zh
      ? `驶向初始位置${where[target.side][1]}最近的${objectName(target)[1]}，停在旁边。`
      : `Drive to the nearest ${objectName(target)[0]} ${where[target.side][0]} at the start and stop beside it.`
  if (zh) return (via ? `先经过${targetName(via, true)}，再` : "") + `停在${targetName(target, true)}内。`
  return (
    (via ? `Visit the ${via.color} station first, then stop` : "Drive forward and stop") +
    ` on the pad at the ${target.color} station.`
  )
}

// This path intentionally takes no map, coordinates, route, distance or yaw
// as navigation inputs. Landmark qualifiers disambiguate repeated objects.
export function goalInstruction(
  target: Target | null,
  via: Station | null,
  zh: boolean,
  includeParking = false,
) {
  if (!target) return ""
  if (target.kind === "landmark") {
    const [en, cn] = objectName(target)
    return zh
      ? `找到出发时${where[target.side][1]}最近的${cn}，停在它旁边。`
      : `Find the closest ${en} ${where[target.side][0]} as you start and stop next to it.`
  }
  if (!via && !includeParking)
    return zh ? `找到这个${colorName[target.color]}板子` : `Find the ${target.color} sign.`
  if (zh) {
    const first = via ? `先经过${colorName[via.color]}板子前的圈，再` : ""
    return `${first}找到${colorName[target.color]}板子，停在它前面的圈里。`
  }
  const first = via ? `Pass through the circle in front of the ${via.color} sign, then find` : "Find"
  return `${first} the ${target.color} sign and stop in the circle in front of it.`
}

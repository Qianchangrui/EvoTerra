export type Point = { x: number; z: number }
export type Vec = Point & { y: number }
export type Quat = Vec & { w: number }
export const TAU = 2 * Math.PI
export const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(v, hi))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (v: number) => {
  const t = clamp(v)
  return t * t * (3 - 2 * t)
}
export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
export const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
export const toward = (a: Point, b: Point) => Math.atan2(b.x - a.x, b.z - a.z)
export const offset = (p: Point, yaw: number, d: number): Point => ({
  x: p.x + d * Math.sin(yaw),
  z: p.z + d * Math.cos(yaw),
})
export const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z
export const scale = (a: Vec, s: number): Vec => ({ x: a.x * s, y: a.y * s, z: a.z * s })
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
export function rotate(q: Quat, v: Vec): Vec {
  const a = 2 * (q.y * v.z - q.z * v.y),
    b = 2 * (q.z * v.x - q.x * v.z),
    c = 2 * (q.x * v.y - q.y * v.x)
  return {
    x: v.x + q.w * a + q.y * c - q.z * b,
    y: v.y + q.w * b + q.z * a - q.x * c,
    z: v.z + q.w * c + q.x * b - q.y * a,
  }
}
export const hash = (seed: number, x: number, z: number) => {
  let v = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca6b)
  v = Math.imul(v ^ (v >>> 16), 0x7feb352d)
  v = Math.imul(v ^ (v >>> 15), 0x846ca68b)
  return (v ^ (v >>> 16)) >>> 0
}
export function rng(seed: number) {
  let state = seed
  return () => hash((state = (state + 1) | 0), seed, 1) / 4294967296
}
export function noise(seed: number, x: number, z: number) {
  const i = Math.floor(x),
    j = Math.floor(z),
    u = smooth(x - i),
    v = smooth(z - j)
  return (
    mix(
      mix(hash(seed, i, j), hash(seed, i + 1, j), u),
      mix(hash(seed, i, j + 1), hash(seed, i + 1, j + 1), u),
      v,
    ) /
      2147483648 -
    1
  )
}
export function append<T>(arr: T[], item: T, limit: number) {
  arr.push(item)
  if (arr.length > limit) arr.splice(0, arr.length - limit)
}
export function clock(t: number) {
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, Math.floor(t) % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":")
}

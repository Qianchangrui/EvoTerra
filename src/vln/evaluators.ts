// Pure, serializable evaluation layer. A custom metric never changes the original Score or Grade
// records. Values are stored beside them so archived reports stay byte-identical when no metric is on.
import { angle, dist } from "../core/math.ts"
import { RADIUS } from "./protocol.ts"
import { routePoints } from "./score.ts"
import type { Bundle, Episode, Task } from "./protocol.ts"

export type CustomMetricValue = number | boolean | null
export type EvalPoint = { x: number; z: number }
export type EvalPose = EvalPoint & { yaw: number }
export type EvalGoal = { x: number; z: number; tolerance: number; yaw?: number }
export type EvalContext = {
  source: "depot" | "world" | "live"
  id: string
  instruction: string
  start: EvalPose
  final: EvalPose
  // Planar body trace after the start pose, one point per physics tick.
  track: EvalPoint[]
  goal: EvalGoal | null
  // Distances to the goal for [start, ...track], measured to the actual target footprint.
  trackGoalDist: number[]
  finalGoalDist: number | null
  reference: EvalPoint[] | null
  shortest: number | null
  reason: "stop" | "budget" | "rollover" | "live"
  travel: number
  collisions: number
  elapsed: number
  steps: number
  maxSteps: number
  energyWh: number | null
  meanLatencyMs: number
}
export type CustomMetricDef = {
  id: string
  name: string
  zhName: string
  unit: string
  direction: "higher" | "lower"
  kind: "preset" | "formula" | "script"
  formula?: string
  file?: string
  description: string
  zhDescription: string
  enabled: boolean
}

export const FORMULA_VARS = [
  "oe",
  "min_goal_dist",
  "ne",
  "final_goal_dist",
  "tolerance",
  "oe_yaw_deg",
  "stopped",
  "osr",
  "sr",
  "cfsr",
  "spl",
  "cls",
  "travel",
  "shortest",
  "collisions",
  "elapsed",
  "steps",
  "max_steps",
  "energy_wh",
  "latency_ms",
] as const

const deg = 180 / Math.PI
export function computeBaseVars(ctx: EvalContext): Record<string, number> {
  const goal = ctx.goal
  const dists = ctx.trackGoalDist
  const oe = goal && dists.length ? Math.min(...dists) : NaN
  const ne = goal && ctx.finalGoalDist !== null ? ctx.finalGoalDist : NaN
  const tolerance = goal?.tolerance ?? RADIUS
  const target = goal ? (goal.yaw ?? Math.atan2(goal.x - ctx.final.x, goal.z - ctx.final.z)) : NaN
  const yaw = goal ? Math.abs(angle(ctx.final.yaw - target)) * deg : NaN
  const stopped = ctx.reason === "stop" ? 1 : 0
  const osr = goal ? Number(oe <= tolerance) : NaN
  const sr = goal ? Number(stopped === 1 && ne <= tolerance) : NaN
  const cfsr = goal ? Number(sr === 1 && ctx.collisions === 0) : NaN
  const shortest = ctx.shortest ?? NaN
  const spl = goal && shortest > 0 ? (sr === 1 ? shortest / Math.max(shortest, ctx.travel) : 0) : NaN
  let cls = goal ? sr : NaN
  if (goal && ctx.reference?.length && shortest > 0) {
    const pts = [ctx.start, ...ctx.track]
    let sum = 0
    for (const r of ctx.reference) {
      let best = Infinity
      for (const p of pts) best = Math.min(best, dist(p, r))
      sum += Math.exp(-best / tolerance)
    }
    const coverage = sum / ctx.reference.length
    cls = coverage * (shortest / (shortest + Math.abs(shortest - ctx.travel)))
  }
  return {
    oe,
    min_goal_dist: oe,
    ne,
    final_goal_dist: ne,
    tolerance,
    oe_yaw_deg: yaw,
    stopped,
    osr,
    sr,
    cfsr,
    spl,
    cls,
    travel: ctx.travel,
    shortest,
    collisions: ctx.collisions,
    elapsed: ctx.elapsed,
    steps: ctx.steps,
    max_steps: ctx.maxSteps,
    energy_wh: ctx.energyWh ?? NaN,
    latency_ms: ctx.meanLatencyMs,
  }
}

const preset = (
  id: string,
  name: string,
  zhName: string,
  unit: string,
  direction: "higher" | "lower",
  formula: string,
  description: string,
  zhDescription: string,
): CustomMetricDef => ({
  id,
  name,
  zhName,
  unit,
  direction,
  kind: "preset",
  formula,
  description,
  zhDescription,
  enabled: false,
})
export const BUILTIN_EVALUATORS: CustomMetricDef[] = [
  preset(
    "oe",
    "OE · Oracle Error",
    "轨迹最近误差 (OE)",
    "m",
    "lower",
    "oe",
    "Smallest horizontal distance to the target at any point of the route.",
    "整条轨迹中离目标最近的水平距离（米），越小越好。",
  ),
  preset(
    "oe_yaw",
    "OE-Yaw · Orientation Error",
    "终点朝向误差 (OE-Yaw)",
    "deg",
    "lower",
    "oe_yaw_deg",
    "Absolute heading difference between the final pose and the target facing direction.",
    "终点车头朝向与目标朝向的角度差（度），越小越好。",
  ),
  preset(
    "osr",
    "OSR · Oracle Success Rate",
    "轨迹曾达率 (OSR)",
    "%",
    "higher",
    "osr",
    "1 when the route ever entered the target tolerance, otherwise 0.",
    "轨迹是否曾进入目标范围（是=1），越高越好。",
  ),
  preset(
    "ne",
    "NE · Navigation Error",
    "终点导航误差 (NE)",
    "m",
    "lower",
    "ne",
    "Horizontal distance between the stopping point and the target.",
    "终点离目标的水平距离（米），越小越好。",
  ),
  preset(
    "cls",
    "CLS · Coverage Length Score",
    "路径覆盖分 (CLS)",
    "",
    "higher",
    "cls",
    "Coverage of the reference path weighted by path-length agreement.",
    "对参考路径的覆盖程度，并按路程是否接近参考加权，越高越好。",
  ),
  preset(
    "cfsr",
    "CF-SR · Collision-Free Success",
    "零碰撞成功率 (CF-SR)",
    "%",
    "higher",
    "cfsr",
    "1 when the trial stopped inside the target without any new contact.",
    "成功停在目标范围内且全程零碰撞时为 1，越高越好。",
  ),
]

type Token = { t: "num" | "id" | "op"; v: string }
function tokens(src: string): Token[] {
  if (src.length > 300) throw Error("Formula is too long (300 characters maximum).")
  const out: Token[] = []
  const re = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(&&|\|\||==|!=|<=|>=|[<>+\-*/%!?:(),]))/iy
  let at = 0
  while (at < src.length) {
    if (/^\s*$/.test(src.slice(at))) break
    re.lastIndex = at
    const m = re.exec(src)
    if (!m) throw Error("Unexpected character in formula near: " + src.slice(at, at + 8))
    at = re.lastIndex
    if (m[1] !== undefined) out.push({ t: "num", v: m[1] })
    else if (m[2] !== undefined) out.push({ t: "id", v: m[2] })
    else out.push({ t: "op", v: m[3] })
  }
  return out
}
const functions: Record<string, (...a: number[]) => number> = {
  min: Math.min,
  max: Math.max,
  abs: Math.abs,
  exp: Math.exp,
  sqrt: Math.sqrt,
  round: Math.round,
  clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)),
}
// Safe recursive-descent evaluator. There is no eval, property access or assignment.
export function evaluateFormula(formula: string, vars: Record<string, number>): number | null {
  const list = tokens(formula)
  let i = 0
  const peek = (v?: string) => list[i] && list[i].t === "op" && (v === undefined || list[i].v === v)
  const take = (v: string) => {
    if (!peek(v)) throw Error("Expected '" + v + "' in formula.")
    i++
  }
  let depth = 0
  function ternary(): number {
    if (++depth > 40) throw Error("Formula is nested too deeply.")
    const cond = or()
    let result = cond
    if (peek("?")) {
      i++
      const a = ternary()
      take(":")
      const b = ternary()
      result = cond ? a : b
    }
    depth--
    return result
  }
  function or(): number {
    let v = and()
    while (peek("||")) {
      i++
      const r = and()
      v = Number(!!v || !!r)
    }
    return v
  }
  function and(): number {
    let v = eq()
    while (peek("&&")) {
      i++
      const r = eq()
      v = Number(!!v && !!r)
    }
    return v
  }
  function eq(): number {
    let v = rel()
    while (peek("==") || peek("!=")) {
      const op = list[i++].v,
        r = rel()
      v = Number(op === "==" ? v === r : v !== r)
    }
    return v
  }
  function rel(): number {
    let v = add()
    while (peek("<") || peek("<=") || peek(">") || peek(">=")) {
      const op = list[i++].v,
        r = add()
      v = Number(op === "<" ? v < r : op === "<=" ? v <= r : op === ">" ? v > r : v >= r)
    }
    return v
  }
  function add(): number {
    let v = mul()
    while (peek("+") || peek("-")) {
      const op = list[i++].v,
        r = mul()
      v = op === "+" ? v + r : v - r
    }
    return v
  }
  function mul(): number {
    let v = unary()
    while (peek("*") || peek("/") || peek("%")) {
      const op = list[i++].v,
        r = unary()
      v = op === "*" ? v * r : op === "/" ? v / r : v % r
    }
    return v
  }
  function unary(): number {
    if (peek("-")) {
      i++
      return -unary()
    }
    if (peek("!")) {
      i++
      return Number(!unary())
    }
    return primary()
  }
  function primary(): number {
    const token = list[i++]
    if (!token) throw Error("Formula ended unexpectedly.")
    if (token.t === "num") return Number(token.v)
    if (token.t === "id") {
      if (peek("(")) {
        i++
        const fn = functions[token.v]
        if (!fn) throw Error("Unknown function " + token.v)
        const args: number[] = []
        if (!peek(")")) {
          args.push(ternary())
          while (peek(",")) {
            i++
            args.push(ternary())
          }
        }
        take(")")
        return fn(...args)
      }
      if (!Object.hasOwn(vars, token.v)) throw Error("Unknown variable " + token.v)
      return vars[token.v]
    }
    if (token.v === "(") {
      const v = ternary()
      take(")")
      return v
    }
    throw Error("Unexpected '" + token.v + "' in formula.")
  }
  const value = ternary()
  if (i !== list.length) throw Error("Unexpected '" + list[i].v + "' in formula.")
  return Number.isFinite(value) ? value : null
}
export function validateFormula(formula: string) {
  const vars = Object.fromEntries(FORMULA_VARS.map((k) => [k, 1]))
  evaluateFormula(formula, vars)
}
export function evaluateDefinitions(defs: CustomMetricDef[], ctx: EvalContext) {
  const vars = computeBaseVars(ctx)
  const out: Record<string, CustomMetricValue> = {}
  for (const d of defs) {
    if (d.kind === "script" || !d.formula) continue
    try {
      out[d.id] = evaluateFormula(d.formula, vars)
    } catch {
      out[d.id] = null
    }
  }
  return out
}

const num = "(\\d+(?:\\.\\d+)?)"
const lowerOp = new RegExp("(?:<=|≤|<|小于等于|小于|不超过|低于|不大于|至多|within|under|below|at most)\\s*" + num, "i")
const higherOp = new RegExp("(?:>=|≥|>|大于等于|大于|不少于|至少|高于|above|over|at least)\\s*" + num, "i")
const byId = (id: string) => BUILTIN_EVALUATORS.find((d) => d.id === id)!
function slug(s: string) {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 24) || "metric"
  )
}
function hash(s: string) {
  let h = 2166136261
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return (h >>> 0).toString(36)
}
// Turns a short requirement in Chinese or English, or a plain formula, into one metric.
export function synthesizeEvaluatorFromPrompt(text: string, idHint?: string): CustomMetricDef {
  const t = text.trim()
  if (!t) throw Error("Describe the metric or type a formula.")
  if (t.length > 300) throw Error("Keep the requirement under 300 characters.")
  const exact = BUILTIN_EVALUATORS.find((d) => d.id === t.toLowerCase().replace(/[-\s]+/g, "_"))
  if (exact) return { ...exact, enabled: true }
  const known = new Set<string>(FORMULA_VARS)
  const asFormula = /^[A-Za-z0-9_\s+\-*/%().,<>=!&|?:]+$/.test(t) && /[A-Za-z_]/.test(t)
  if (asFormula) {
    const ids = t.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []
    if (ids.some((v) => known.has(v))) {
      validateFormula(t)
      const id = idHint ?? "f_" + hash(t)
      const boolean = /[<>=!&|]|\?/.test(t)
      return {
        id,
        name: t,
        zhName: t,
        unit: boolean ? "%" : "",
        direction: /(<|<=)/.test(t) && boolean ? "higher" : "lower",
        kind: "formula",
        formula: t,
        description: "Custom formula: " + t,
        zhDescription: "自定义公式：" + t,
        enabled: true,
      }
    }
  }
  const lower = t.toLowerCase()
  const small = lowerOp.exec(t),
    big = higherOp.exec(t)
  let variable: string, unit: string, label: string, zh: string, builtin: string | undefined
  if (/朝向|角度|航向|yaw|orientation|heading/i.test(t)) {
    variable = "oe_yaw_deg"
    unit = "deg"
    label = "Final heading error"
    zh = "终点朝向误差"
    builtin = "oe_yaw"
  } else if (/零碰撞|无碰撞|不碰撞|collision[- ]?free|cf-?sr/i.test(t)) {
    variable = "cfsr"
    unit = "%"
    label = "Collision-free success"
    zh = "零碰撞成功"
    builtin = "cfsr"
  } else if (/碰撞|接触|collision|contact/i.test(t)) {
    variable = "collisions"
    unit = ""
    label = "Contacts"
    zh = "碰撞次数"
  } else if (/时间|秒|耗时|duration|elapsed|\btime\b/i.test(t)) {
    variable = "elapsed"
    unit = "s"
    label = "Simulated time"
    zh = "仿真时间"
  } else if (/能耗|能量|energy/i.test(t)) {
    variable = "energy_wh"
    unit = "Wh"
    label = "Energy"
    zh = "能耗"
  } else if (/覆盖|\bcls\b/i.test(t)) {
    variable = "cls"
    unit = ""
    label = "Path coverage"
    zh = "路径覆盖"
    builtin = "cls"
  } else if (/效率|\bspl\b/i.test(t)) {
    variable = "spl"
    unit = ""
    label = "Path efficiency"
    zh = "路径效率"
  } else if (/步数|steps|decisions/i.test(t)) {
    variable = "steps"
    unit = ""
    label = "Decisions"
    zh = "决策步数"
  } else if (/延迟|latency/i.test(t)) {
    variable = "latency_ms"
    unit = "ms"
    label = "Latency"
    zh = "决策延迟"
  } else if (/曾达|\bosr\b|ever entered/i.test(t)) {
    variable = "osr"
    unit = "%"
    label = "Oracle success"
    zh = "曾到达目标"
    builtin = "osr"
  } else if (/路程|travel|path length/i.test(t)) {
    variable = "travel"
    unit = "m"
    label = "Travel"
    zh = "实走路程"
  } else if (/\bne\b|导航误差|终点误差|final (?:distance|error)|终点距离/i.test(t)) {
    variable = "ne"
    unit = "m"
    label = "Navigation error"
    zh = "终点导航误差"
    builtin = "ne"
  } else if (/\boe\b|oracle|最近|最小距离|closest|最接近/i.test(lower) || /oracle|最近|最小距离/.test(t)) {
    variable = "oe"
    unit = "m"
    label = "Oracle error"
    zh = "轨迹最近误差"
    builtin = "oe"
  } else throw Error("Could not map this requirement to a measurement. Type a formula such as: elapsed <= 20")
  const op = small ? "<=" : big ? ">=" : null
  const limit = Number((small ?? big)?.[1])
  if (op && Number.isFinite(limit)) {
    const formula = `(${variable} ${op} ${limit}) ? 1 : 0`
    validateFormula(formula)
    const sign = op === "<=" ? "≤" : "≥"
    return {
      id: idHint ?? `${slug(variable)}_${op === "<=" ? "le" : "ge"}_${String(limit).replace(".", "p")}`,
      name: `${label} ${sign} ${limit}${unit && unit !== "%" ? " " + unit : ""}`,
      zhName: `${zh} ${sign} ${limit}${unit && unit !== "%" ? " " + unit : ""}`,
      unit: "%",
      direction: "higher",
      kind: "formula",
      formula,
      description: `1 when ${variable} ${op} ${limit}, otherwise 0.`,
      zhDescription: `满足 ${variable} ${op} ${limit} 记 1，否则记 0。`,
      enabled: true,
    }
  }
  if (builtin) return { ...byId(builtin), enabled: true }
  const lowerBetter = !["spl", "osr", "cfsr", "cls"].includes(variable)
  return {
    id: idHint ?? slug(variable),
    name: label,
    zhName: zh,
    unit,
    direction: lowerBetter ? "lower" : "higher",
    kind: "formula",
    formula: variable,
    description: label + " (" + variable + ")",
    zhDescription: zh + "（" + variable + "）",
    enabled: true,
  }
}

export function formatCustomMetric(def: Pick<CustomMetricDef, "unit">, v: CustomMetricValue | undefined) {
  if (v === null || v === undefined) return "—"
  const n = typeof v === "boolean" ? Number(v) : v
  if (def.unit === "%") return (n * 100).toFixed(1) + "%"
  const text = Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")
  return def.unit ? text + " " + def.unit : text
}
export function meanCustom(values: (CustomMetricValue | undefined)[]) {
  const nums = values.flatMap((v) => (v === null || v === undefined ? [] : [Number(v)]))
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null
}

export function depotEvalContext(task: Task, e: Episode): EvalContext {
  const pts = routePoints(e)
  const goal = { x: task.goal.x, z: task.goal.z, tolerance: RADIUS, yaw: Math.PI }
  const track = pts.slice(1)
  const decisions = e.decisions.length
  return {
    source: "depot",
    id: task.id,
    instruction: task.instruction,
    start: { x: task.start.x, z: task.start.z, yaw: task.start.yaw },
    final: { x: e.final.x, z: e.final.z, yaw: e.final.yaw },
    track,
    goal,
    trackGoalDist: pts.map((p) => dist(p, goal)),
    finalGoalDist: dist(e.final, goal),
    reference: task.reference,
    shortest: task.shortest,
    reason: e.reason,
    travel: e.score.path,
    collisions: e.score.contacts,
    elapsed: e.score.seconds,
    steps: decisions,
    maxSteps: 72,
    energyWh: null,
    meanLatencyMs: e.score.meanMs,
  }
}

// Mean of each active metric per role. Absent when no custom metric is on.
export function customSummary(bundle: Bundle) {
  return (bundle.customMetrics ?? []).map((def) => {
    const mean = (role: "baseline" | "candidate") =>
      meanCustom(bundle.pairs.map((p) => p[role].customScores?.[def.id]))
    return { def, a: mean("baseline"), b: mean("candidate") }
  })
}

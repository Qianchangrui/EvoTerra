import { dist, type Point } from "../core/math.ts"
import {
  HZ,
  RADIUS,
  SAMPLE,
  type Bundle,
  type Task,
  type Route,
  type Score,
  type Role,
  type Episode,
} from "./protocol.ts"

export function routePoints(route: Route): Point[] {
  const { x, z } = route.decisions[0].pose
  const points = [{ x, z }]
  for (const step of route.decisions) for (const [x, z] of step.track) points.push({ x, z })
  return points
}

// Keep turns and the endpoint independent of the policy's decision frequency.
export function resample(points: Point[], spacing = SAMPLE) {
  if (!points.length || !(spacing > 0)) throw Error("Invalid polyline")
  const out = [points[0]]
  let carry = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      length = dist(a, b)
    if (length < 1e-10) continue
    let offset = spacing - carry
    while (offset <= length + 1e-10) {
      const fraction = Math.min(1, offset / length)
      out.push({ x: a.x + fraction * (b.x - a.x), z: a.z + fraction * (b.z - a.z) })
      offset += spacing
      if (out.length > 4096) throw Error("Trajectory is too long")
    }
    carry = Math.max(0, spacing + length - offset)
  }
  const last = points[points.length - 1]
  if (dist(last, out[out.length - 1]) > 1e-6) out.push(last)
  return out
}

// nDTW with planar distance, a uniform arc-length sample and O(reference length) storage.
export function agreement(reference: Point[], actual: Point[], radius = RADIUS) {
  const r = resample(reference),
    q = resample(actual),
    costs = new Float64Array(r.length + 1).fill(Infinity)
  costs[0] = 0
  for (const p of q) {
    let previous = costs[0]
    costs[0] = Infinity
    for (let j = 1; j <= r.length; j++) {
      const next = costs[j]
      costs[j] = dist(p, r[j - 1]) + Math.min(previous, costs[j - 1], next)
      previous = next
    }
  }
  return Math.exp(-costs[r.length] / (radius * r.length))
}

export function evaluate(task: Task, route: Route): Score {
  const points = routePoints(route)
  let closest = dist(points[0], task.goal),
    path = 0,
    crossed: number | null = null
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    path += dist(a, b)
    closest = Math.min(closest, dist(b, task.goal))
    if (task.gate !== null && crossed === null && a.z > 0 && b.z <= 0)
      crossed = a.x + ((b.x - a.x) * a.z) / (a.z - b.z)
  }
  const error = dist(route.final, task.goal)
  const entered = closest <= RADIUS
  const success = route.reason === "stop" && error <= RADIUS
  const gateOk = task.gate === null || (crossed !== null && Math.abs(crossed - task.gate) <= 3.03)
  const compliant = success && gateOk
  const spl = success ? task.shortest / Math.max(path, task.shortest) : 0
  const ndtw = agreement(task.reference, points)
  const decisions = route.decisions.length
  let contacts = 0,
    totalMs = 0,
    ticks = 0
  for (const d of route.decisions) {
    contacts += d.collisions
    totalMs += d.ms
    ticks += d.ticks
  }
  const outcome = compliant
    ? "complete"
    : route.reason === "rollover"
      ? "rollover"
      : success
        ? "wrong gate"
        : entered
          ? "missed stop"
          : route.reason === "budget"
            ? "no stop"
            : "stopped outside"
  return {
    success,
    compliant,
    entered,
    gateOk,
    crossed,
    error,
    closest,
    path,
    spl,
    ndtw,
    sdtw: success ? ndtw : 0,
    contacts,
    decisions,
    seconds: ticks / HZ,
    meanMs: totalMs / decisions,
    outcome,
  }
}

export const metrics = [
  [
    "isr",
    "Instruction success",
    "%",
    1,
    "Explicit stop at the requested bay and the first crossing through the named gate when instructed. Primary measure of task completion.",
    "按要求先过指定门，再在目标区内主动停下。无过门要求的任务只看停车。这是主指标。",
  ],
  [
    "sr",
    "Stop success · SR",
    "%",
    1,
    "Explicit STOP within 1.5 m after braking. Wrong gate choices can still reach the right door.",
    "制动后停在目标 1.5 米范围内的比例。走错门但停对位置也可能计入。",
  ],
  [
    "osr",
    "Ever reached · OSR",
    "%",
    1,
    "Entered the target radius at any physics tick. A gap above SR means some visits did not become correct stops.",
    "途中曾进入目标区的比例。它高于 SR 时，说明有些任务到过目标区却没停好。",
  ],
  [
    "spl",
    "Efficiency · SPL",
    "",
    1,
    "Rewards stopping at the correct bay without excess travel. Failures score zero. Compare with SR before attributing a change to route length.",
    "成功和路径效率的综合分。失败记零。先结合 SR 看，避免把成功率变化误解为少绕路。",
  ],
  [
    "error",
    "Final error · NE",
    "m",
    -1,
    "Mean horizontal distance from the final body center to the target center, including failures.",
    "所有任务停车点或终点到目标中心的平面距离，包含失败。判断还差多远。",
  ],
  [
    "ndtw",
    "Route match · nDTW",
    "",
    1,
    "Planar similarity to one instruction-specific reference. Another valid route may score lower.",
    "轨迹与一条符合指令的参考路线的相似度。其他可行路线也可能得分偏低。",
  ],
  [
    "sdtw",
    "Success-weighted DTW",
    "",
    1,
    "Route match with zero credit for a failed stop. Check instruction success for gate compliance.",
    "停车失败记零的轨迹相似度。是否按要求过门仍要看主指标。",
  ],
  [
    "gate",
    "Correct first gate",
    "%",
    1,
    "Fraction of gate tasks whose first forward crossing used the named opening. No crossing counts as a miss.",
    "仅在过门任务中统计首次通过正确门的比例。没有过门也记为失败。",
  ],
  [
    "both",
    "Both commands",
    "%",
    1,
    "Scenes where both different instructions were completed. Two episodes share the same initial view.",
    "同一初始画面的两条不同指令都完成的场景比例。可检查算法能否随指令改变路线。",
  ],
  [
    "path",
    "Mean path",
    "m",
    0,
    "Distance traveled including braking. An early failure may have a very short path.",
    "含制动的平均行驶距离。提前放弃也会使路程变短。",
  ],
  [
    "contacts",
    "Contacts / episode",
    "",
    -1,
    "Mean new collision onsets per episode. A robot pressing one wall continuously counts once.",
    "每轮平均新增碰撞次数。持续贴墙按一次接触计。",
  ],
  [
    "seconds",
    "Simulation time",
    "s",
    0,
    "Simulated drive time, including the braking phase. Early failure can reduce this value.",
    "含制动的平均仿真时长。更短也可能是提前失败。",
  ],
  [
    "steps",
    "Decisions",
    "",
    0,
    "Mean number of actions including STOP. Interpret together with completion.",
    "含停车指令的平均决策次数。需要和任务完成率一起看。",
  ],
  [
    "latency",
    "Decision latency",
    "ms",
    -1,
    "Mean per action including communication and decoding. Excludes rendering, startup and physics.",
    "每步平均响应耗时，含本机通信和解码，不含启动、渲染和物理仿真。",
  ],
  [
    "p95",
    "Decision p95",
    "ms",
    -1,
    "95th percentile per action. A large tail can cause a real-time controller to miss its deadlines.",
    "95% 的单步响应不超过该时间。可判断慢请求是否会拖累实时控制。",
  ],
] as const
export type Metric = (typeof metrics)[number][0]
export type Summary = Record<Metric, number>
export function summarize(bundle: Bundle, role: Role): Summary {
  const all = bundle.pairs.map((p) => p[role])
  const avg = (get: (e: Episode) => number) => all.reduce((s, e) => s + get(e), 0) / all.length
  const gates = bundle.pairs.filter((p) => p.task.gate !== null)
  const elapsed = all.flatMap((e) => e.decisions.map((d) => d.ms)).sort((a, b) => a - b)
  const scenes = new Set(bundle.pairs.map((p) => p.task.seed))
  let both = 0
  for (const seed of scenes)
    if (bundle.pairs.filter((p) => p.task.seed === seed).every((p) => p[role].score.compliant)) both++
  return {
    isr: avg((e) => +e.score.compliant),
    sr: avg((e) => +e.score.success),
    osr: avg((e) => +e.score.entered),
    spl: avg((e) => e.score.spl),
    error: avg((e) => e.score.error),
    ndtw: avg((e) => e.score.ndtw),
    sdtw: avg((e) => e.score.sdtw),
    gate: gates.filter((p) => p[role].score.gateOk).length / gates.length,
    both: both / scenes.size,
    path: avg((e) => e.score.path),
    contacts: avg((e) => e.score.contacts),
    steps: avg((e) => e.score.decisions),
    seconds: avg((e) => e.score.seconds),
    latency: elapsed.reduce((s, e) => s + e, 0) / elapsed.length,
    p95: elapsed[Math.ceil(0.95 * elapsed.length) - 1],
  }
}
export const pretty = (key: Metric, n: number, delta = false) => {
  if (!Number.isFinite(n)) return "—"
  const unit = metrics.find((row) => row[0] === key)![2]
  const num = unit === "%" ? n * 100 : n
  const str = num.toFixed(unit === "%" ? 1 : unit === "" && ["spl", "ndtw", "sdtw"].includes(key) ? 3 : 2)
  return (
    (delta && +str > 0 ? "+" : "") +
    (+str === 0 ? Math.abs(+str).toFixed(str.split(".")[1].length) : str) +
    (unit === "%" ? (delta ? " pp" : "%") : unit ? " " + unit : "")
  )
}
export function comparison(bundle: Bundle) {
  const a = summarize(bundle, "baseline"),
    b = summarize(bundle, "candidate"),
    pairs = bundle.pairs
  const wins = pairs.filter((p) => p.candidate.score.compliant && !p.baseline.score.compliant).length
  const losses = pairs.filter((p) => p.baseline.score.compliant && !p.candidate.score.compliant).length
  const diff = pairs.map((p) => Number(p.candidate.score.compliant) - Number(p.baseline.score.compliant))
  // Each independent resampling unit below contains both commands for one layout.
  const seeds = [...new Set(pairs.map((p) => p.task.seed))]
  const clusters = seeds.map((s) => {
    const rows = pairs.map((p, i) => ({ p, i })).filter((r) => r.p.task.seed === s)
    return rows.reduce((n, r) => n + diff[r.i], 0) / rows.length
  })
  const leaveOut = clusters.map((x) => (clusters.reduce((s, k) => s + k, 0) - x) / (clusters.length - 1))
  const byLayout = (["open", "shelves", "gates"] as const).map((layout) => {
    const rows = pairs.filter((p) => p.task.layout === layout)
    return {
      layout,
      n: rows.length,
      baseline: rows.filter((r) => r.baseline.score.compliant).length,
      candidate: rows.filter((r) => r.candidate.score.compliant).length,
    }
  })
  function phrases(role: Role) {
    let named = 0,
      relative = 0,
      lost = 0,
      gained = 0,
      identical = 0
    for (const seed of seeds) {
      const first = pairs.find((p) => p.task.seed === seed && p.task.phrase === "named")![role]
      const second = pairs.find((p) => p.task.seed === seed && p.task.phrase === "relative")![role]
      named += +first.score.compliant
      relative += +second.score.compliant
      if (first.score.compliant && !second.score.compliant) lost++
      if (!first.score.compliant && second.score.compliant) gained++
      if (
        JSON.stringify(first.decisions.map((d) => d.action)) ===
        JSON.stringify(second.decisions.map((d) => d.action))
      )
        identical++
    }
    return { named, relative, lost, gained, identical }
  }
  const wording =
    bundle.suite === "wording"
      ? { baseline: phrases("baseline"), candidate: phrases("candidate") }
      : undefined
  return {
    a,
    b,
    wins,
    losses,
    ties: pairs.length - wins - losses,
    n: pairs.length,
    scenes: seeds.length,
    low: Math.min(...leaveOut),
    high: Math.max(...leaveOut),
    byLayout,
    wording,
  }
}

export function interpret(bundle: Bundle, zh = false) {
  const { a, b, wins, losses, ties, n, scenes, low, high, byLayout, wording } = comparison(bundle)
  const gap = pretty("isr", b.isr - a.isr, true)
  const candidate = Math.round(b.isr * n),
    baseline = Math.round(a.isr * n)
  const visit = Math.round((b.osr - b.sr) * n),
    wrong = Math.round((b.sr - b.isr) * n),
    never = n - Math.round(b.osr * n)
  const wrongA = Math.round((a.sr - a.isr) * n)
  const observations = [
    zh
      ? `候选算法完成 ${candidate}/${n} 条指令，基线完成 ${baseline}/${n} 条。完成率相差 ${gap}。逐条比较，新增成功 ${wins} 条，退步 ${losses} 条，持平 ${ties} 条。`
      : `The candidate completed ${candidate}/${n} instructions and the baseline ${baseline}/${n} (${gap}). On matched commands the candidate gained ${wins}, lost ${losses} and tied ${ties}.`,
  ]
  if (wording) {
    const { baseline: x, candidate: y } = wording
    observations.push(
      zh
        ? `保持目标和场景不变，把直接点名换成空间描述，A 从 ${x.named}/${scenes} 变为 ${x.relative}/${scenes}，B 从 ${y.named}/${scenes} 变为 ${y.relative}/${scenes}。B 有 ${y.lost} 次由成功变为失败，${y.gained} 次由失败变为成功。`
        : `With the same goal, switching from named colors to spatial descriptions changed A from ${x.named}/${scenes} to ${x.relative}/${scenes}, and B from ${y.named}/${scenes} to ${y.relative}/${scenes}. B lost ${y.lost} and gained ${y.gained} successes.`,
    )
    observations.push(
      zh
        ? `B 在 ${y.identical} 个场景给出了完全相同的动作序列。结合成败和相机画面，检查它是否把参照物当成了目的地。行为差异本身不能确定模型内部原因。`
        : `B returned identical action sequences in ${y.identical} scenes. Inspect the frames and endpoints for confusion between the reference landmark and destination. Behavior alone does not establish the internal cause.`,
    )
  }
  if (never + visit + wrong > 0)
    observations.push(
      zh
        ? `B 有 ${never} 条没有进过目标区，${visit} 条到过却没有正确停车，${wrong} 条停对位置但没有按指令过门。`
        : `B never entered the goal on ${never} runs, visited without a correct stop on ${visit}, and parked at the right bay after missing the gate on ${wrong}.`,
    )
  if (a.sr === b.sr && wrongA !== wrong)
    observations.push(
      zh
        ? `两者都停对了 ${Math.round(a.sr * n)} 次。A 有 ${wrongA} 次停对位置却走错门，B 有 ${wrong} 次。只看停车成功率会漏掉这个差别。`
        : `Both parked correctly ${Math.round(a.sr * n)} times. A missed the requested gate on ${wrongA} of those arrivals and B on ${wrong}. Stop success alone hides that difference.`,
    )
  const joint = bundle.pairs.filter((p) => p.candidate.score.compliant && p.baseline.score.compliant)
  if (joint.length) {
    const metres =
      joint.reduce((s, p) => s + p.candidate.score.path - p.baseline.score.path, 0) / joint.length
    const detail = b.isr > a.isr && b.spl < a.spl
    observations.push(
      zh
        ? `仅比较双方都完成的 ${joint.length} 条指令，B 的平均路程变化为 ${pretty("path", metres, true)}。${detail ? "B 完成了更多指令，但 SPL 降低。SPL 的最短路允许走其他门。" : ""}`
        : `On the ${joint.length} commands both completed, B’s mean distance changed by ${pretty("path", metres, true)}.${detail ? " B completed more commands with lower SPL. SPL uses the shortest route through any gate." : ""}`,
    )
  }
  if (visit > 0)
    observations.push(
      zh
        ? "回放到过目标区的失败任务，核对何时发出 STOP 和制动后的位移，先排查停车策略。"
        : "Inspect the STOP decision and braking distance on missed stops before changing route planning.",
    )
  if (wrong > 0)
    observations.push(
      zh
        ? "比较同一场景两条指令的首次过门位置。只看最终距离会漏掉走错门的问题。"
        : "Compare the first crossing under each instruction. Final distance cannot catch a wrong-gate arrival.",
    )
  if (never > 0) {
    const worst = [...byLayout].sort((u, v) => u.candidate / u.n - v.candidate / v.n)[0]
    const area = zh ? { open: "开阔区", shelves: "货架区", gates: "过门顺序" }[worst.layout] : worst.layout
    observations.push(
      zh
        ? `优先检查“${area}”组（成功 ${worst.candidate}/${worst.n}）。用轨迹和相机回放区分看不到目标、选错方向和受阻。这些是待查原因。`
        : `Inspect ${area} first (${worst.candidate}/${worst.n} complete). Use the camera and path to distinguish loss of sight, steering error and blockage. These are hypotheses.`,
    )
  }
  if (never + visit + wrong === 0 && !joint.length)
    observations.push(
      zh
        ? "本组指令全部完成。基线没有完成任何一条指令，无法比较同时成功的路程。"
        : "All candidate commands passed. The baseline completed none, so no matched-success distance is available.",
    )
  const change = pretty("contacts", b.contacts - a.contacts, true)
  observations.push(
    zh
      ? `每轮碰撞变化 ${change}，决策耗时第 95 百分位为 ${pretty("p95", b.p95)}。${b.contacts > a.contacts ? "有额外碰撞，不能只看完成率。" : ""}耗时含本机通信，会随机器负载变化。`
      : `Change in contacts per run: ${change}. Candidate p95 response: ${pretty("p95", b.p95)}. ${b.contacts > a.contacts ? "Account for extra contacts alongside completion. " : ""}Latency includes local transport and varies with host load.`,
  )
  observations.push(
    Number.isFinite(low) && Number.isFinite(high)
      ? zh
        ? `共 ${scenes} 个合成场景，每个两条指令。逐个去掉一个场景后，完成率差值在 ${pretty("isr", low, true)} 到 ${pretty("isr", high, true)} 之间。这是敏感性检查，不能推断真实环境或公开榜单表现。`
        : `There are ${scenes} synthetic scenes with two commands each. Leaving one scene out gives completion differences of ${pretty("isr", low, true)} to ${pretty("isr", high, true)}. This sensitivity check cannot establish real-world or public leaderboard performance.`
      : zh
        ? `共 ${scenes} 个合成场景，无法做逐场景去除检查。这些结果不能推断真实环境或公开榜单表现。`
        : `There ${scenes === 1 ? "is" : "are"} ${scenes} synthetic scene${scenes === 1 ? "" : "s"}, too few for a leave-one-out check. These results cannot establish real-world or public leaderboard performance.`,
  )
  return observations
}

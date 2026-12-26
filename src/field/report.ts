import { roles } from "../vln/protocol.ts"
import { compareWorld, insight } from "./scoring.ts"
import { feedback, fmt, outcomes, pct, roundOf, summarize } from "./summary.ts"
import { sideLabel, type Round, type WorldResult } from "./types.ts"
import { formatCustomMetric } from "../vln/evaluators.ts"

export const escape = (s: unknown) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
type Value = string | number | boolean | null
function csv(lines: Value[][]) {
  const cell = (v: Value) =>
    v === null
      ? ""
      : typeof v === "boolean"
        ? String(+v)
        : typeof v === "number"
          ? String(v)
          : '"' + (/^\s*[=+\-@]/.test(v) ? "'" : "") + v.replaceAll('"', '""') + '"'
  return "\uFEFF" + lines.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n"
}
export function summaryCsv(rows: Round[]) {
  const includePrompt = rows.some((r) => r.prompt || r.outOfView)
  // Present only when a custom metric was switched on for these trials.
  const extra = [...new Map(rows.flatMap((r) => r.customMetrics ?? []).map((m) => [m.id, m])).values()]
  const records: Value[][] = [
    [
      "run",
      "sequence",
      "index",
      "mode",
      "utc",
      "setting",
      "biome",
      "initial_weather",
      "seed",
      "far",
      "role",
      "controller",
      "entry_sha256",
      "inputs",
      "goal",
      "instruction",
      "success",
      "entered",
      "via_passed",
      "outcome",
      "stopped",
      "parked",
      "error_m",
      "closest_m",
      "shortest_m",
      "distance_m",
      "spl",
      "ndtw",
      "contacts",
      "energy_Wh",
      "seconds",
      "steps",
      "mean_ms",
      "p95_ms",
      "chunk_crossings",
      "replans",
      "unavailable_paths",
      ...(includePrompt ? ["prompt_style", "signs_out_of_view"] : []),
      ...extra.map((m) => "custom_" + m.id),
    ],
  ]
  for (const r of rows)
    for (const k of roles) {
      const s = r[k]
      if (!s) continue
      records.push([
        r.id,
        r.sequence.id,
        r.sequence.index,
        r.sequence.mode,
        r.created,
        r.setting,
        r.biome,
        r.initialWeather,
        r.seed,
        r.far,
        sideLabel(k),
        s.name,
        s.sha256,
        s.inputs,
        r.goal,
        r.instruction,
        s.success,
        s.reached,
        s.via,
        s.outcome,
        s.stopped,
        s.parked,
        s.error,
        s.closest,
        s.shortest,
        s.meters,
        s.spl,
        s.ndtw,
        s.contacts,
        s.wh,
        s.seconds,
        s.steps,
        s.meanMs,
        s.p95Ms,
        s.crossings,
        s.replans,
        s.unavailable,
        ...(includePrompt ? [r.prompt ?? "", !!r.outOfView] : []),
        ...extra.map((m) => s.customScores?.[m.id] ?? null),
      ])
    }
  return csv(records)
}
export function decisionCsv(result: WorldResult) {
  const rows: Value[][] = [
    [
      "role",
      "step",
      "time_s",
      "x",
      "y",
      "z",
      "yaw_rad",
      "end_x",
      "end_z",
      "speed_cmd",
      "turn_cmd",
      "stop",
      "duration_ticks",
      "contacts",
      "weather",
      "biome",
      "active_event",
      "chunks_generated",
      "reference_m",
      "cells_expanded",
      "no_route",
      "latency_ms",
      "input_sha256",
      "rgb_sha256",
      "depth_sha256",
      "laser_beams",
    ],
  ]
  for (const k of roles) {
    const side = result[k]
    if (!side) continue
    for (const s of side.trip.steps) {
      const p = side.predictions[s.step]
      rows.push([
        sideLabel(k),
        s.step,
        s.time,
        s.pose.x,
        s.pose.y,
        s.pose.z,
        s.pose.yaw,
        s.end.x,
        s.end.z,
        s.action.speed,
        s.action.turn,
        s.action.stop,
        s.ticks,
        s.collisions,
        s.weather,
        s.biome,
        s.event,
        s.chunks,
        s.reference?.distance ?? null,
        s.reference?.expanded ?? null,
        s.reference?.blocked ?? "",
        p.ms,
        p.inputHash,
        p.rgbHash ?? "",
        p.depthHash ?? "",
        p.laser?.lidar.length ?? 0,
      ])
    }
  }
  return csv(rows)
}
export function table(headers: string[], rows: unknown[][]) {
  return (
    "<div class='scroll'><table><thead><tr>" +
    headers.map((k) => "<th>" + escape(k) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows.map((row) => "<tr>" + row.map((v) => "<td>" + escape(v) + "</td>").join("") + "</tr>").join("") +
    "</tbody></table></div>"
  )
}
export function page(title: string, body: string) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escape(title)}</title><style>
 *{box-sizing:border-box}body{margin:0;color:#183237;background:#eef4f3;font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif}main{max-width:1120px;margin:24px auto;padding:clamp(14px,4vw,45px);background:white;border-top:5px solid #08766c}small{color:#23716c;font-size:12px;letter-spacing:.09em;font-weight:bold}h1{font-size:clamp(23px,4vw,35px);line-height:1.22;margin:12px 0}h2{font-size:19px;margin:28px 0 8px}p{overflow-wrap:anywhere}blockquote{margin:18px 0;padding:16px 20px;border-left:4px solid #e5a648;background:#fff8e8;overflow-wrap:anywhere}.scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-size:13px;text-align:left;white-space:nowrap;font-variant-numeric:tabular-nums}td,th{padding:10px;border-bottom:1px solid #d4e1e1}th{color:#16645d;background:#eff7f5}svg{width:100%;max-height:440px;display:block;background:#122c31;border-radius:8px}li{margin-bottom:7px}.fine{font-size:13px;color:#526b71}section{break-inside:avoid}code{overflow-wrap:anywhere}@media print{body{background:#fff}main{margin:0;padding:0}.scroll{overflow:visible}table{font-size:10px;white-space:normal}td,th{padding:5px}svg{print-color-adjust:exact}}</style></head><body><main><small>EVOTERRA &nbsp; / &nbsp; VLN DRIVE &nbsp; / &nbsp; SIMULATION</small><h1>${escape(title)}</h1>${body}</main></body></html>`
}
export function scores(rows: Round[]) {
  const entries = roles.flatMap((k) => {
    const s = summarize(rows, k)
    return s.completed
      ? [
          [
            sideLabel(k),
            s.successes + "/" + s.scored,
            pct(s.sr),
            pct(s.osr),
            fmt(s.spl, 3),
            fmt(s.ndtw, 3),
            fmt(s.error),
            pct(s.contactRate),
            fmt(s.meanMs, 1),
            s.references,
            s.unscored,
          ],
        ]
      : []
  })
  return table(
    [
      "算法",
      "成功/有效",
      "SR",
      "曾到达率",
      "SPL",
      "nDTW",
      "终点误差 m",
      "有接触",
      "决策 ms",
      "有参考",
      "仅观察",
    ],
    entries,
  )
}
export const notes = `<h2>如何读这些数据 · Reading the scores</h2><ul>
<li><b>SR</b> 要求主动 STOP 且制动结束时在验收范围内。有途经点时须先经过。曾到达率只看是否进入过终点范围。两者差距大时，先排查停车时机和途经点。</li>
<li><b>终点误差</b> 按水平距离计算。停靠区看圆心，地标看物体边界。越小越准。</li>
<li><b>SPL</b> 成功时取初始栅格参考长度除以实际路程和参考长度中的较大值。失败计零。额外绕路会降低分数，路径受临时封路影响时应回看各步参考。</li>
<li><b>nDTW</b> 将两条轨迹按 0.5 米重采样，以目标半径为距离尺度，比较行进顺序和偏离程度。多条可行路线都能成功。</li>
<li>缺失参考值以横线显示，不参与相应均值。自由指令、取消和程序报错不计入 SR。有接触为发生碰撞的任务比例。决策耗时包含进程通信，加载时间单列。</li>
<li>成绩只代表本次仿真任务和实际传感器组合。连续任务继承上一轮车况，样本之间有关联。没有实体机器人测量。</li>
</ul>`
export function chart(r: WorldResult) {
  const xy = (points: { x: number; z: number }[]) => points.map((p) => p.x + "," + p.z).join(" ")
  const trace = (k: "candidate" | "baseline") =>
    r[k]?.trip.steps.flatMap((s) => s.track.map(([x, z]) => ({ x, z }))) ?? []
  const ref = r.candidate.trip.steps[0].reference?.points ?? [],
    a = trace("baseline"),
    b = trace("candidate")
  const points = [
    r.start,
    ...ref,
    ...a,
    ...b,
    ...[r.mission.goal, r.mission.via].flatMap((t) => (t ? [t] : [])),
  ]
  const xs = points.map((p) => p.x),
    zs = points.map((p) => p.z),
    x = Math.min(...xs) - 4,
    z = Math.min(...zs) - 4
  const w = Math.max(...xs) - x + 4,
    h = Math.max(...zs) - z + 4
  const line = (path: typeof ref, color: string, dash = "") =>
    `<polyline points="${xy(path)}" fill="none" stroke="${color}" stroke-width="${Math.max(0.16, Math.max(w, h) / 142)}" stroke-dasharray="${dash || "none"}" stroke-linejoin="round"/>`
  const obstacles = r.obstacles
    .filter((o) => o.kind !== "arch")
    .map(
      (o) =>
        `<rect x="${+o.x - o.w / 2}" y="${+o.z - o.d / 2}" width="${+o.w}" height="${+o.d}" fill="#476067"/>`,
    )
    .join("")
  const rings = [r.mission.goal, r.mission.via]
    .map((g, i) => {
      if (!g) return ""
      const radius = i ? 1.65 : r.tolerance!
      const shape =
        g.kind === "landmark" && g.object !== "pine"
          ? `rect x="${g.x - g.w / 2 - radius}" y="${g.z - g.d / 2 - radius}" width="${g.w + radius * 2}" height="${g.d + radius * 2}" rx="${radius}"`
          : `circle cx="${+g.x}" cy="${+g.z}" r="${radius + (g.kind === "landmark" ? g.w / 2 : 0)}"`
      return `<${shape} fill="none" stroke="#ffd47a" stroke-width=".17"/>`
    })
    .join("")
  return `<svg viewBox="${x} ${z} ${w} ${h}" role="img" aria-label="Reference and actual paths">${obstacles}${rings}${line(ref, "white", ".54 .34")}${line(a, "#e9a261")}${line(b, "#42edca")}<circle cx="${+r.start.x}" cy="${+r.start.z}" r=".38" fill="white"/><circle cx="${+r.candidate.trip.final.x}" cy="${+r.candidate.trip.final.z}" r=".35" fill="#42edca"/></svg>`
}
export function reportHtml(r: WorldResult) {
  const row = roundOf(r),
    config = r.grid
  const custom = r.customMetrics?.length
    ? `<h2>自定义评测 · Custom metrics</h2>` +
      table(
        ["指标 / Metric", ...roles.filter((k) => r[k]).map(sideLabel)],
        r.customMetrics.map((m) => [
          m.zhName + " · " + m.name,
          ...roles.filter((k) => r[k]).map((k) => formatCustomMetric(m, r[k]!.customScores?.[m.id])),
        ]),
      )
    : ""
  const legs = roles
    .flatMap((k) => {
      const s = r[k],
        m = row[k]
      if (!s || !m) return []
      return [
        `<section><h2>${sideLabel(k)} &nbsp; ${escape(m.name)} · ${outcomes[m.outcome]}</h2>
   <p>${escape(insight(s, true))}</p><p class="fine">${escape(insight(s, false))}</p>
   ${table(["输入", "参考 m", "实走 m", "最近 m", "接触", "仿真 s", "能耗 Wh", "步数", "P95 ms", "重算", "无路径"], [[m.inputs, fmt(m.shortest), fmt(m.meters), fmt(m.closest), m.contacts, fmt(m.seconds), fmt(m.wh, 3), m.steps, fmt(m.p95Ms, 1), m.replans, m.unavailable]])}
   <p class="fine">${escape(s.controller.runtime)} · ${escape(s.controller.sensorSource)} · ${escape(s.controller.instructionMode)} · 加载 ${fmt(s.controller.loadMs, 1)} ms · SHA-256 <code>${escape(m.sha256)}</code></p>
   ${
     s.trip.events.length
       ? table(
           ["时间 s", "环境变化"],
           s.trip.events.map((e) => [fmt(e.t), e.text]),
         )
       : ""
   }</section>`,
      ]
    })
    .join("")
  return page(
    "导航任务报告 · Navigation trial",
    `<p class="fine">${escape(r.id)} · ${escape(r.setting)} / ${escape(r.biome)} · ${escape(r.initialWeather)} · Seed ${r.seed} · ${escape(r.created)}</p>
 <blockquote>${escape(r.mission.instruction)}</blockquote><p>${escape(compareWorld(r, true))}</p>${scores([row])}${custom}
 <h2>参考与实际轨迹 · Routes</h2>${chart(r)}
 <p class="fine">白虚线为初始参考，青色为 B，橙色为 A。白点为出发点。灰色为起点已加载的障碍。图上标记对应 ${escape(row.goal || "未指定")}，验收距离 ${fmt(r.tolerance)} m。</p>
 <p class="fine">A* · 八邻域 · 网格 ${config.spacing} m · 车体中心净距 ${config.clearance} m · 最大坡度 ${config.maxSlopeRad} rad · 窗口余量 ${config.margin} m。按当前障碍求最短路，未预测未来运动。每步参考与真实车体位置保存在 world.json。</p>
 ${legs}${notes}`,
  )
}
export function seriesHtml(rows: Round[]) {
  if (!rows.length) throw Error("No completed tasks.")
  const list = rows.flatMap((r) =>
    roles.flatMap((k) =>
      r[k]
        ? [
            [
              r.sequence.index,
              sideLabel(k),
              r[k]!.name,
              r.setting,
              r.biome,
              r.seed,
              r.initialWeather,
              r.goal,
              outcomes[r[k]!.outcome],
              fmt(r[k]!.spl, 3),
              fmt(r[k]!.error),
              r[k]!.contacts,
            ],
          ]
        : [],
    ),
  )
  const groups = [...new Set(rows.map((r) => r.setting + " / " + r.biome))]
  const cohorts = [...new Set(rows.map((r) => r.setting))]
  const header =
    cohorts.length === 1 ? rows[0].sequence.id + " · " + rows[0].sequence.mode : cohorts.join(" / ")
  return page(
    "导航评测汇总 · Navigation series",
    `<p class="fine">${escape(header)} · ${rows.length} 次已归档</p>
 <p>${rows[0].baseline ? "A · " + escape(rows[0].baseline.name) + " · " + escape(rows[0].baseline.inputs) + "　" : ""} B · ${escape(rows[0].candidate.name)} · ${escape(rows[0].candidate.inputs)}</p>
 <p>${escape(feedback(rows, true))}</p><p class="fine">${escape(feedback(rows, false))}</p>${scores(rows)}
 ${cohorts
   .map((label) => {
     const part = rows.filter((r) => r.setting === label)
     return (
       "<h2>" +
       { room: "室内房间", world: "开放世界", changing: "无序世界" }[label] +
       " · " +
       escape(label) +
       "</h2><p>" +
       escape(feedback(part, true)) +
       "</p>" +
       scores(part)
     )
   })
   .join("")}
 ${groups.length > cohorts.length ? "<details><summary>逐场景与地形 · By terrain</summary>" + groups.map((label) => "<h2>" + escape(label) + "</h2>" + scores(rows.filter((r) => r.setting + " / " + r.biome === label))).join("") + "</details>" : ""}
 <h2>逐轮结果 · Tasks</h2>${table(["轮", "组", "算法", "场景", "环境", "种子", "天气", "目标", "结果", "SPL", "误差 m", "接触"], list)}${notes}`,
  )
}

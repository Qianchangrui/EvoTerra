import {
  CAMERA,
  CLEARANCE,
  HZ,
  MAX_STEPS,
  RADIUS,
  SAMPLE,
  STEP,
  STOP_TICKS,
  roles,
  type Bundle,
} from "./protocol"
import { comparison, interpret, metrics, pretty } from "./score"
import { customSummary, formatCustomMetric } from "./evaluators"

function csv(rows: (string | number | boolean | null)[][]) {
  const escape = (v: string | number | boolean | null) => {
    if (v === null) return ""
    if (typeof v !== "string") return typeof v === "boolean" ? String(+v) : String(v)
    const safe = /^\s*[=+@-]/.test(v) ? "'" + v : v
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  return rows.map((r) => r.map(escape).join(",")).join("\r\n") + "\r\n"
}
export function summaryCsv(bundle: Bundle) {
  const { a, b } = comparison(bundle)
  const custom = customSummary(bundle)
  return csv([
    [
      "metric",
      "baseline",
      "candidate",
      "candidate_minus_baseline",
      "unit",
      "preference",
      "meaning",
      "中文解读",
    ],
    ...metrics.map(([key, label, unit, direction, meaning, zh]) => [
      key,
      a[key],
      b[key],
      b[key] - a[key],
      unit === "%" ? "fraction" : unit || label,
      direction === 1 ? "higher" : direction === -1 ? "lower" : "context",
      meaning,
      zh,
    ]),
    ...custom.map(({ def, a, b }) => [
      "custom_" + def.id,
      a,
      b,
      a === null || b === null ? null : b - a,
      def.unit === "%" ? "fraction" : def.unit || def.name,
      def.direction,
      def.description,
      def.zhDescription,
    ]),
  ])
}
export function episodesCsv(bundle: Bundle) {
  const extra = bundle.customMetrics ?? []
  return csv([
    [
      "id",
      "scene_seed",
      "layout",
      "instruction",
      "role",
      "agent",
      "entry_sha256",
      "outcome",
      "reason",
      "instruction_success",
      "stop_success",
      "ever_entered",
      "correct_first_gate",
      "first_crossing_x",
      "final_error_m",
      "closest_m",
      "path_m",
      "shortest_m",
      "spl",
      "ndtw",
      "sdtw",
      "contacts",
      "actions",
      "sim_seconds",
      "mean_decision_ms",
      "initial_rgbd_sha256",
      ...extra.map((m) => "custom_" + m.id),
    ],
    ...bundle.pairs.flatMap((pair) =>
      roles.map((role) => {
        const t = pair.task,
          e = pair[role],
          s = e.score
        return [
          t.id,
          t.seed,
          t.layout,
          t.instruction,
          role,
          bundle.agents[role].name,
          bundle.agents[role].sha256,
          s.outcome,
          e.reason,
          s.compliant,
          s.success,
          s.entered,
          t.gate === null ? null : s.gateOk,
          s.crossed,
          s.error,
          s.closest,
          s.path,
          t.shortest,
          s.spl,
          s.ndtw,
          s.sdtw,
          s.contacts,
          s.decisions,
          s.seconds,
          s.meanMs,
          e.firstImage,
          ...extra.map((m) => e.customScores?.[m.id] ?? null),
        ]
      }),
    ),
  ])
}
export function pairedCsv(bundle: Bundle) {
  return csv([
    [
      "id",
      "scene_seed",
      "layout",
      "instruction",
      "baseline",
      "candidate",
      "result",
      "instruction_delta",
      "sr_delta",
      "spl_delta",
      "final_error_delta_m",
      "ndtw_delta",
      "contacts_delta",
      "path_delta_m",
      "mean_response_delta_ms",
    ],
    ...bundle.pairs.map(({ task, baseline, candidate }) => {
      const a = baseline.score,
        b = candidate.score,
        d = +b.compliant - +a.compliant
      return [
        task.id,
        task.seed,
        task.layout,
        task.instruction,
        a.outcome,
        b.outcome,
        d > 0 ? "win" : d < 0 ? "loss" : "tie",
        d,
        +b.success - +a.success,
        b.spl - a.spl,
        b.error - a.error,
        b.ndtw - a.ndtw,
        b.contacts - a.contacts,
        b.path - a.path,
        b.meanMs - a.meanMs,
      ]
    }),
  ])
}
export function decisionsJsonl(bundle: Bundle) {
  return (
    bundle.pairs
      .flatMap((p) =>
        roles.flatMap((role) =>
          p[role].decisions.map((d) => {
            const { step, pose, action, motion, ms, ticks, collisions, inputHash } = d
            return JSON.stringify({
              id: p.task.id,
              role,
              step,
              pose,
              action,
              motion,
              ms,
              ticks,
              collisions,
              inputHash,
              sensors: d.sensors,
              laser: d.laser,
            })
          }),
        ),
      )
      .join("\n") + "\n"
  )
}
export function manifest(data: Bundle) {
  const { pairs, ...meta } = data
  return {
    ...meta,
    camera: CAMERA,
    physicsHz: HZ,
    actionSeconds: STEP,
    stopSeconds: STOP_TICKS / HZ,
    maxSteps: MAX_STEPS,
    parkedRadiusM: RADIUS,
    referenceClearanceM: CLEARANCE,
    trajectorySamplingM: SAMPLE,
    tasks: pairs.map((p) => p.task),
  }
}
const esc = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
export function reportHtml(bundle: Bundle) {
  const { a, b, byLayout, n, scenes } = comparison(bundle)
  const rows = metrics
    .map(([key, label, , prefer, explain, zh]) => {
      const diff = b[key] - a[key],
        cls = prefer * diff > 1e-8 ? "up" : prefer * diff < -1e-8 ? "down" : ""
      return `<tr><th>${label}</th><td>${pretty(key, a[key])}</td><td>${pretty(key, b[key])}</td><td class="${cls}">${pretty(key, diff, true)}</td><td>${zh}<small>${explain}</small></td></tr>`
    })
    .join("")
  const customRows = customSummary(bundle)
    .map(
      ({ def, a, b }) =>
        `<tr><th>${esc(def.name)} · ${esc(def.zhName)}</th><td>${esc(formatCustomMetric(def, a))}</td><td>${esc(formatCustomMetric(def, b))}</td><td>${a === null || b === null ? "—" : esc(formatCustomMetric(def, b - a))}</td><td>${esc(def.zhDescription)}<small>${esc(def.description)}</small></td></tr>`,
    )
    .join("")
  const narrative = (zh: boolean) =>
    interpret(bundle, zh)
      .map((s) => "<p>" + esc(s) + "</p>")
      .join("")
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>EvoTerra · ${esc(bundle.run)}</title>
<style>
body{max-width:1120px;margin:36px auto 60px;padding:0 4vw;color:#162624;background:#f7f9f7;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif}
h1,h2{line-height:1.24;margin:26px 0 14px;letter-spacing:-.03em}
h1{font-size:clamp(24px,3.5vw,44px)}b,.up{color:#116e4b}.down{color:#a73d18}
p{margin:.5em 0} .box{padding:20px 24px;border:1px solid #d7e3dc;border-radius:14px;background:white} .scroll{overflow-x:auto}
table{border-collapse:collapse;font-size:13.5px;width:100%;min-width:710px}td,th{border-bottom:1px solid #dce4df;padding:10px;text-align:left;vertical-align:top}
thead{background:#1a302d;color:white}td:not(:last-child){white-space:nowrap}small,footer{display:block;color:#536662;overflow-wrap:anywhere} summary{cursor:pointer;color:#116e4b}
@media print{body{margin:0;padding:0;background:white;font-size:12px}table{font-size:10px;min-width:0}tr{break-inside:avoid}td,th{padding:4px}.scroll{overflow:visible}}
</style><body>
<b>EVOTERRA &nbsp; / &nbsp; VLN LAB &nbsp; / &nbsp; ${esc(bundle.suite.toUpperCase())}</b>
<h1>${esc(bundle.agents.candidate.name)} · 指令导航对照报告</h1>
<p>基线 A 为 ${esc(bundle.agents.baseline.name)}，候选 B 为 ${esc(bundle.agents.candidate.name)}。共 ${scenes} 个独立场景，${n} 条配对指令。每轮最多 ${MAX_STEPS} 次动作。停车容差 ${RADIUS} 米。</p>
<div class="box">${narrative(true)}<details><summary>English interpretation</summary>${narrative(false)}</details></div>
<h2>结果与用途 / Metrics</h2>
<p>差值为 B 减 A。pp 表示百分点。绿色表示该项更优，橙色表示该项退步。各项分开判断，无加权总分。</p>
<div class="scroll"><table><thead><tr><th>Metric</th><th>A 基线</th><th>B 候选</th><th>差值</th><th>如何使用 / Interpretation</th></tr></thead><tbody>${rows}${customRows}</tbody></table></div>
<h2>场景对照 / Task groups</h2>
<p>${byLayout.map((g) => `${g.layout} &nbsp; A ${g.baseline}/${g.n} → B ${g.candidate}/${g.n}`).join(" &nbsp; · &nbsp; ")}</p>
<div class="scroll"><table><thead><tr><th>Task</th><th>A</th><th>B</th><th>B error</th><th>Instruction</th></tr></thead><tbody>
${bundle.pairs.map(({ task, baseline, candidate }) => `<tr><th>${esc(task.id)}</th><td>${esc(baseline.score.outcome)}</td><td>${esc(candidate.score.outcome)}</td><td>${candidate.score.error.toFixed(2)} m</td><td>${esc(task.instruction)}</td></tr>`).join("")}
</tbody></table></div>
<h2>如何复查 / Audit</h2>
<p>在 VLN Lab 中选择 Import report，导入同一目录的 run.json 可以逐步看相机画面与轨迹。summary.csv 中百分比以 0–1 表示，paired.csv 给出每条指令的差异，episodes.csv 给出双方原始分数，actions.jsonl 记录每次决策。导出不包含模型权重。</p>
<footer>${esc(bundle.protocol)} · ${esc(bundle.run)} · ${esc(bundle.created)} · ${bundle.durationMs.toFixed(0)} ms · ${bundle.processMode} · ${bundle.timeoutMs} ms/decision
${roles.map((r) => `<div>${r} · ${esc(bundle.agents[r].name)} · ${esc(bundle.agents[r].runtime)} · entry SHA-256 ${esc(bundle.agents[r].sha256)}</div>`).join("")}
${roles.map((r) => bundle.agents[r].assets?.map((f) => `<div>${r} · ${esc(f.file)} · ${f.bytes} bytes · SHA-256 ${esc(f.sha256)}</div>`).join("")).join("")}
Synthetic depot only. No statistical significance or public leaderboard equivalence is implied.</footer>
</body></html>`
}

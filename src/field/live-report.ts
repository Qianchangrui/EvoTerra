import { strToU8, zipSync } from "fflate"
import type { LiveRecord, ExportFormat } from "./live"
import { download } from "../ui/format"
import type { Point } from "../core/math"

function totals(rows: LiveRecord[]) {
  const valid = rows.filter((r) => r.success !== null)
  const won = valid.filter((r) => r.success).length
  const spl = valid.flatMap((r) => (r.spl === null ? [] : [r.spl]))
  const decisions = rows.reduce((n, r) => n + r.decisions, 0)
  return {
    instructions: rows.length,
    scored: valid.length,
    succeeded: won,
    successRate: valid.length ? won / valid.length : null,
    excluded: rows.length - valid.length,
    splCount: spl.length,
    meanSpl: spl.length ? spl.reduce((s, x) => s + x, 0) / spl.length : null,
    travelM: rows.reduce((n, r) => n + r.travel, 0),
    simulationSeconds: rows.reduce((n, r) => n + r.elapsed, 0),
    contacts: rows.reduce((n, r) => n + r.collisions, 0),
    decisions,
    meanLatencyMs: decisions
      ? rows.reduce((n, r) => n + (r.meanLatencyMs ?? 0) * r.decisions, 0) / decisions
      : null,
  }
}
export function liveReport(rows: LiveRecord[], omitted = 0) {
  const groups = new Map<string, LiveRecord[]>()
  for (const row of rows) {
    const c = row.controller
    const key = JSON.stringify([c.name, c.sha256, c.assets, c.sensors])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(row)
  }
  return {
    schema: "evoterra-continuous-v1",
    created: new Date().toISOString(),
    omitted,
    units: { distance: "m", elapsed: "s", meanLatency: "ms", yaw: "rad", energy: "Wh", tickHz: 60 },
    criteria:
      "STOP after braking within tolerance. A rollover with a goal counts as failure. Unscored, interrupted, released, error and running turns are excluded. SPL uses the initial grid reference to the goal region.",
    total: totals(rows),
    policies: [...groups.values()].map((list) => ({ controller: list[0].controller, ...totals(list) })),
    rows,
  }
}
type Report = ReturnType<typeof liveReport>
function cell(value: unknown) {
  const s =
    typeof value === "string" && /^[\s\u0000-\u001f]*[=+@-]/.test(value) ? "'" + value : String(value ?? "")
  return '"' + s.replaceAll('"', '""') + '"'
}
export function liveCsv(report: Report) {
  const head = [
    "index",
    "turn",
    "policy",
    "entry_sha256",
    "assets_sha256",
    "sensors",
    "seed",
    "biome",
    "weather",
    "memory",
    "instruction",
    "start_tick",
    "end_tick",
    "start_x",
    "start_z",
    "final_x",
    "final_z",
    "goal",
    "goal_x",
    "goal_z",
    "tolerance_m",
    "end",
    "success",
    "spl",
    "reference_m",
    "travel_m",
    "final_error_m",
    "closest_m",
    "contacts",
    "simulation_s",
    "steps",
    "decisions",
    "latency_ms",
    "energy_wh",
    "custom_scores",
  ]
  const values = report.rows.map((r, i) => [
    i + 1,
    r.turn,
    r.controller.name,
    r.controller.sha256,
    r.controller.assets?.map((a) => a.sha256).join("|"),
    r.controller.sensors?.join("|"),
    r.seed,
    r.biome,
    r.weather,
    r.memory,
    r.instruction,
    r.startTick,
    r.endTick,
    r.start.x,
    r.start.z,
    r.final.x,
    r.final.z,
    r.goal?.label,
    r.goal?.x,
    r.goal?.z,
    r.goal?.tolerance,
    r.ended,
    r.success,
    r.spl,
    r.reference?.distance,
    r.travel,
    r.error,
    r.closest,
    r.collisions,
    r.elapsed,
    r.steps,
    r.decisions,
    r.meanLatencyMs,
    r.energyWh,
    JSON.stringify(r.customScores ?? {}),
  ])
  return "\uFEFF" + [head, ...values].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n"
}
function esc(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}
const fixed = (n: number | null | undefined, d = 2) => (n == null ? "—" : n.toFixed(d))
const percent = (n: number | null) => (n === null ? "—" : (n * 100).toFixed(1) + "%")
function route(r: LiveRecord[]) {
  return r
    .map((row) => {
      const ref = row.reference?.points ?? []
      const points = [...row.track, ...ref, row.start, row.final, ...(row.goal ? [row.goal] : [])]
      const xs = points.map((p) => p.x),
        zs = points.map((p) => p.z)
      const minX = Math.min(...xs),
        minZ = Math.min(...zs),
        w = Math.max(...xs) - minX,
        h = Math.max(...zs) - minZ
      const scale = Math.min(242 / (w + 4), 122 / (h + 4))
      const x = (p: Point) => fixed(144 + (p.x - minX - w / 2) * scale, 1),
        z = (p: Point) => fixed(84 + (p.z - minZ - h / 2) * scale, 1)
      const line = (path: Point[], color: string, dash = "") =>
        '<polyline points="' +
        path.map((p) => x(p) + "," + z(p)).join(" ") +
        '" stroke="' +
        color +
        '" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" ' +
        dash +
        "/>"
      const dot = (p: Point, color: string, size: number) =>
        '<circle cx="' + x(p) + '" cy="' + z(p) + '" r="' + size + '" fill="' + color + '"/>'
      return (
        '<svg viewBox="0 0 288 168" role="img" aria-label="XZ · trajectory">' +
        (row.goal
          ? dot(row.goal, "#98d65233", row.goal.tolerance * scale) + dot(row.goal, "#b7f16a", 3)
          : "") +
        line(ref, "#b7f16a", 'stroke-dasharray="5 4"') +
        line(row.track, "#64cce4") +
        dot(row.start, "#ffffff", 3) +
        dot(row.final, "#ffb878", 4) +
        "</svg>"
      )
    })
    .join("")
}
export function liveHtml(report: Report, zh = true) {
  const t = (en: string, cn: string) => (zh ? cn : en)
  const a = report.total,
    title = t("Continuous world report", "连续世界导航报告")
  const stat = (key: string, val: string) =>
    "<div><small>" + key + "</small><strong>" + val + "</strong></div>"
  const end = {
    stop: t("STOP", "主动停车"),
    interrupted: t("Replaced", "已换指令"),
    rollover: t("Rollover", "翻覆"),
    released: t("Released", "人工结束"),
    error: t("Error", "运行异常"),
    running: t("In progress", "进行中"),
  }
  return (
    '<!doctype html><html lang="' +
    (zh ? "zh-CN" : "en") +
    '"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>EvoTerra · ' +
    title +
    "</title><style>" +
    "body{margin:0;background:#0c1317;color:#edf5f1;font:15px/1.62 system-ui,sans-serif;font-variant-numeric:tabular-nums}main{max-width:1020px;margin:auto;padding:4vw}h1{font-size:clamp(27px,4vw,42px);margin:4px 0}h2{font-size:20px;margin:28px 0 10px}h3{margin:5px 0}small,p{color:#adbfbe}b,.pass{color:#b7f16a}.fail{color:#ffb878}strong{display:block;font-size:21px}section,article{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}section>div,article,details{background:#152126;border:1px solid #304145;border-radius:12px;padding:15px}article{grid-template-columns:275px minmax(0,1fr);align-items:center;margin:10px 0;gap:20px;break-inside:avoid}svg{background:#0f191e;border-radius:8px;width:100%;height:auto}article div,summary,code{overflow-wrap:anywhere}summary{cursor:pointer}details{margin:6px 0}code{font-size:12px}p{margin:6px 0 12px}header{margin-bottom:24px}em{font-style:normal;color:#64cce4}@media(max-width:660px){article{grid-template-columns:1fr}}@media print{body,section>div,article,details{background:white;color:#152126}small,p,b,.pass,em{color:#324d54}svg{print-color-adjust:exact}}" +
    "</style><main><header><b>EVOTERRA　/　VLN</b><h1>" +
    title +
    "</h1><small>" +
    esc(report.created) +
    " · " +
    t("Turns", "指令数") +
    " " +
    a.instructions +
    " · " +
    t("Earlier turns omitted", "更早记录未包含") +
    " " +
    report.omitted +
    "</small></header><section>" +
    stat(t("Success", "成功率"), percent(a.successRate)) +
    stat(t("Wins / scored", "成功 / 计分"), a.succeeded + " / " + a.scored) +
    stat("SPL · n=" + a.splCount, fixed(a.meanSpl, 3)) +
    stat(t("Travel", "总路程"), fixed(a.travelM, 1) + " m") +
    stat(t("Mean action", "平均决策耗时"), fixed(a.meanLatencyMs, 1) + " ms") +
    "</section><p>" +
    t(
      "Success requires STOP inside the arrival disk after braking. A rollover fails. Turns without a target and incomplete turns are excluded. SPL rewards short successful routes using the initial grid path. Distance and latency include all turns.",
      "成功要求算法主动 STOP，刹停后仍在目标范围内。带目标翻覆算失败，无目标和未完成的指令不计成功率。SPL 越高表示成功且少绕路，基准为出发时到目标范围的网格最短路。总路程和决策耗时包含所有指令。",
    ) +
    "</p><h2>" +
    t("By policy", "分算法统计") +
    "</h2><p>" +
    t(
      "Start poses and instructions can differ. Compare matched A/B runs in VLN Drive.",
      "各段起点和指令可能不同。严格对照请在 VLN Drive 中使用同一起点、目标和种子。",
    ) +
    "</p>" +
    report.policies
      .map(
        (g) =>
          "<details><summary><b>" +
          esc(g.controller.name) +
          "</b>　" +
          g.succeeded +
          " / " +
          g.scored +
          "　" +
          percent(g.successRate) +
          "　SPL " +
          fixed(g.meanSpl, 3) +
          "　" +
          fixed(g.meanLatencyMs, 1) +
          " ms</summary><p>" +
          esc(g.controller.sensors?.join(" + ") || t("Motion only", "仅里程计")) +
          " · " +
          t("Load", "加载") +
          " " +
          fixed(g.controller.loadMs, 0) +
          " ms</p><code>SHA-256 · " +
          esc(g.controller.sha256) +
          "</code>" +
          (g.controller.assets ?? [])
            .map((f) => "<br><code>" + esc(f.file) + " · " + f.bytes + " B · " + esc(f.sha256) + "</code>")
            .join("") +
          "</details>",
      )
      .join("") +
    "<h2>" +
    t("Instruction log", "逐条指令") +
    "</h2><p><em>" +
    t("Blue line · actual", "蓝线为实走轨迹") +
    "</em>　<b>" +
    t("Green dashes · initial reference", "绿虚线为起点参考路线") +
    "</b>　" +
    t(
      "White start · orange finish. NE is final error, OE is the closest approach. A low OE and high NE may mean the rover passed the goal.",
      "白点起步，橙点结束。NE 是停车或当前误差，OE 是途中最近距离。OE 很小但 NE 很大，可能经过目标却没有停对位置。",
    ) +
    "</p>" +
    report.rows
      .map(
        (r, i) =>
          "<article>" +
          route([r]) +
          "<div><small>#" +
          (i + 1) +
          " · " +
          esc(r.controller.name) +
          " · Seed " +
          r.seed +
          " · " +
          esc(r.biome) +
          " / " +
          esc(r.weather) +
          " · " +
          end[r.ended] +
          "</small><h3>" +
          esc(r.instruction) +
          '</h3><span class="' +
          (r.success === false ? "fail" : "pass") +
          '">' +
          (r.success === null
            ? t("Unscored", "未计分")
            : r.success
              ? t("Success", "成功")
              : t("Failed", "失败")) +
          "</span>　NE " +
          fixed(r.error) +
          " m　OE " +
          fixed(r.closest) +
          " m　SPL " +
          fixed(r.spl, 3) +
          "<br>" +
          t("Travel / reference", "实走 / 参考") +
          " " +
          fixed(r.travel) +
          " / " +
          fixed(r.reference?.distance) +
          " m　" +
          t("Tolerance", "容差") +
          " " +
          fixed(r.goal?.tolerance) +
          " m<br><small>" +
          fixed(r.elapsed) +
          " s · " +
          r.collisions +
          " " +
          t("contacts", "次碰撞") +
          " · " +
          r.decisions +
          " " +
          t("actions", "次决策") +
          " · " +
          fixed(r.meanLatencyMs, 1) +
          " ms</small></div></article>",
      )
      .join("") +
    "</main></html>"
  )
}
export function liveFiles(report: Report, zh: boolean) {
  return { json: JSON.stringify(report, null, 2), html: liveHtml(report, zh), csv: liveCsv(report) }
}
export function saveLiveReport(rows: LiveRecord[], omitted: number, zh: boolean, format: ExportFormat) {
  const report = liveReport(rows, omitted)
  const name = "evoterra-continuous-" + report.created.replace(/\D/g, "").slice(0, 17)
  const files = liveFiles(report, zh)
  if (format !== "zip") return download(files[format], name + "." + format)
  const zip = zipSync(
    {
      "report.html": strToU8(files.html),
      "turns.csv": strToU8(files.csv),
      "report.json": strToU8(files.json),
    },
    { level: 4 },
  )
  download(zip.slice().buffer, name + ".zip")
}

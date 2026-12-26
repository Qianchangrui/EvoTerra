import { unzipSync } from "fflate"
import { chart, escape, notes, page, scores, table } from "../../src/field/report.ts"
import { feedback, fmt, pct, outcomes, summarize } from "../../src/field/summary.ts"
import { insight } from "../../src/field/scoring.ts"
import type { Round, Setting, WorldResult } from "../../src/field/types.ts"
import { sceneIndex } from "../../src/field/types.ts"

const setting: Record<Setting, string> = { room: "室内房间", world: "开放世界", changing: "无序世界" }
const css = `
main{border:0;border-radius:14px;padding-top:32px;margin:18px auto}h1{font-size:29px}
.hero{background:#102e31;border-radius:15px;color:#eaf6f1;padding:24px 26px;margin:18px 0 23px}
.hero small{color:#90cbbf}.hero p{margin:12px 0 0;color:#cfe4df;font-size:14px}
.big{font-size:clamp(32px,5vw,46px);font-weight:650;line-height:1.25;letter-spacing:-1px;font-variant-numeric:tabular-nums}
.split{display:flex;flex-wrap:wrap;gap:12px 45px}.split>div{min-width:105px}
.cohorts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:12px;margin-bottom:20px}
.cohorts section{border:1px solid #dbe6e3;border-radius:12px;padding:15px 18px}.cohorts h2{margin:0 0 12px;font-size:17px}
.bar{display:flex;align-items:center;gap:10px;margin:6px 0;font-size:13px}.bar>i{flex:1;background:#e8efec;border-radius:6px;overflow:hidden}.bar i i{height:11px;display:block;background:#0c8977}.bar.a i i{background:#bf824a}
.bar>span{min-width:88px;text-align:right;font-variant-numeric:tabular-nums}.cohorts p{font-size:12px;color:#456560;margin:12px 0 0}h3{font-size:16px;margin:20px 0 8px}
details{margin:8px 0;border:1px solid #d8e3e0;border-radius:9px;padding:0 16px;break-inside:avoid}
details[open]{padding-bottom:16px;border-color:#86b6ad}summary{cursor:pointer;padding:12px 0;font-weight:600}summary>span{float:right;font-size:12px;color:#426760;font-weight:500}
.bad summary>span{color:#ac4a20}.fault{color:#994219;background:#fff1e4;padding:8px 12px;border-radius:8px}
.pair{display:grid;grid-template-columns:minmax(220px,1fr) 1.6fr;gap:17px;align-items:start}
.pair svg{height:270px}.pair p{font-size:14px;margin:6px 0}.shots{display:flex;gap:10px;flex-wrap:wrap;margin-top:10px}
.shots figure{margin:0;flex:1;min-width:105px;max-width:200px}.shots img{width:100%;border-radius:7px}.shots figcaption{font-size:12px;color:#526762}
#failed:checked~.trials details:not(.bad){display:none}#failed{accent-color:#007869}label{font-size:14px;cursor:pointer}.trials{margin-top:15px}
@media(max-width:760px){.pair{grid-template-columns:1fr}.pair svg{height:220px}summary>span{float:none;display:block}}
`
const metric = (label: string, value: string) =>
  `<div><small>${label}</small><div class="big">${value}</div></div>`
const caption = (inputs: string) => (inputs === "—" ? "指令与运动信息" : inputs)
const bar = (tag: string, s: ReturnType<typeof summarize>) =>
  `<div class="bar ${tag.toLowerCase()}"><b>${tag}</b><i><i style="width:${100 * (s.sr ?? 0)}%"></i></i><span>${s.successes}/${s.scored} · ${pct(s.sr)}</span></div>`
function detail(data: WorldResult, frames: () => Uint8Array) {
  const s = data.candidate,
    t = s.trip,
    g = s.grade
  const contact = t.steps.find((row) => row.collisions)
  const watch = new Set([0, contact?.step ?? Math.floor(t.steps.length / 2), t.steps.length - 1])
  const selected = [...watch].map((i) => "candidate/" + String(i).padStart(4, "0") + "-rgb.png")
  const pictures = s.controller.sensors?.includes("rgb")
    ? unzipSync(frames(), { filter: (f) => selected.includes(f.name) })
    : {}
  const images = [...watch]
    .map((i, k) => {
      const png = pictures[selected[k]]
      if (!png) return ""
      const label =
        i === 0 ? "起步" : contact?.step === i ? "接触前" : i === t.steps.length - 1 ? "最后决策前" : "行驶中"
      return `<figure><img loading="lazy" alt="${label}" src="data:image/png;base64,${Buffer.from(png).toString("base64")}"><figcaption>${label} · ${i + 1}</figcaption></figure>`
    })
    .join("")
  const a = data.baseline
  const reason =
    data.sequence.restarted === "rollover"
      ? "上轮翻覆后更换起点"
      : data.sequence.restarted === "no route"
        ? "上轮终点没有可用路线，重新选择起点"
        : data.source === "endpoint"
          ? "沿用 B 上轮终点"
          : "从本轮快照启动"
  const diagnostics = `${reason}。B 行驶 ${fmt(t.travel)} 米，参考 ${fmt(g.shortest)} 米。最近 ${fmt(g.closest)} 米，最后 ${fmt(g.error)} 米。参考路线重算 ${g.replans} 次，含初始计算共有 ${g.unavailable} 次未求得路线。`
  const outcome = (r: typeof s) => escape(outcomes[r.grade.outcome])
  const title =
    setting[data.setting] +
    " " +
    sceneIndex(data.sequence) +
    " · " +
    data.biome +
    " · " +
    data.seed +
    " · " +
    (data.mission.goal?.id ?? "自由")
  return `<details class="${g.success === false ? "bad" : "good"}"><summary>${escape(title)}
 <span>${a ? "A " + outcome(a) + "　" : ""}B ${outcome(s)}</span></summary>
 <blockquote>${escape(data.mission.instruction)}</blockquote>
 <div class="pair"><div>${chart(data)}<p class="fine">白虚线为参考。青色为 B，橙色为 A。</p></div>
 <div><p><b>${escape(insight(s, true))}</b></p><p>${escape(diagnostics)}</p>
 <p>接触 ${t.collisions} 次${contact ? "，首次在第 " + (contact.step + 1) + " 步" : ""}。环境事件记录 ${t.events.length} 条。B 的 SPL 为 ${fmt(g.spl, 3)}，nDTW 为 ${fmt(g.ndtw, 3)}。</p>
 <div class="shots">${images}</div></div></div><p class="fine"><code>${escape(data.id)}</code></p></details>`
}
export function comparisonPage(
  rows: Round[],
  load: (id: string) => WorldResult,
  frames: (id: string) => Uint8Array,
) {
  if (!rows.length) throw Error("No completed trials.")
  const a = summarize(rows, "baseline"),
    b = summarize(rows),
    paired = a.completed === b.completed
  const groups = [...new Set(rows.map((r) => r.setting))]
  const restart = rows.filter((r) => r.sequence.restarted)
  const controllers = rows[0]
  const desc = (v: Round["candidate"]) => escape(v.name) + " · " + escape(caption(v.inputs))
  const entries = groups
    .map((k) => {
      const items = rows.filter((r) => r.setting === k),
        ca = summarize(items, "baseline"),
        cb = summarize(items)
      return `<section><h2>${setting[k]}　<small>${k.toUpperCase()}</small></h2>
    ${bar("B", cb)}${ca.completed ? bar("A", ca) : ""}
    <p>B 平均 SPL ${fmt(cb.spl, 3)}　误差 ${fmt(cb.error)} m<br>曾到达 ${cb.reached} 次　有接触 ${pct(cb.contactRate)}</p></section>`
    })
    .join("")
  const left = rows.filter((r) => r.candidate.success === true && r.baseline?.success === false).length
  const right = rows.filter((r) => r.candidate.success === false && r.baseline?.success === true).length
  const both = rows.filter((r) => r.candidate.success && r.baseline?.success).length
  const neither = rows.filter((r) => r.candidate.success === false && r.baseline?.success === false).length
  const pairedNote = paired
    ? `<p>同一轮中双方均成功 ${both} 次，只有 B 成功 ${left} 次，只有 A 成功 ${right} 次，均失败 ${neither} 次。</p>`
    : ""
  const handoffs = rows.filter((r) => r.sequence.mode === "continuous" && sceneIndex(r.sequence) > 1).length
  const continuity = handoffs
    ? `<p class="fine">连续任务共享前一轮 B 的终点，观测之间有关联。${handoffs} 次轮间交接中，${restart.length} 次换了新起点。${restart.map((r) => "第 " + sceneIndex(r.sequence) + " 轮" + (r.sequence.restarted === "no route" ? "起点没有可用参考路线。" : "因上一轮翻覆而重启。")).join("")}</p>`
    : ""
  const sensorNote =
    paired && controllers.baseline?.inputs !== controllers.candidate.inputs
      ? "双方的输入组合不同，比较同时反映传感器与控制逻辑的差异。"
      : ""
  const contact = (k: "baseline" | "candidate") => rows.reduce((n, r) => n + (r[k]?.contacts ?? 0), 0)
  const byGroup = groups.flatMap((k) => {
    const trials = rows.filter((r) => r.setting === k)
    return (["candidate", "baseline"] as const).flatMap((role) => {
      const summary = summarize(trials, role)
      return summary.completed
        ? [
            [
              setting[k],
              role === "baseline" ? "A" : "B",
              summary.scored,
              summary.successes,
              pct(summary.sr),
              pct(summary.osr),
              fmt(summary.spl, 3),
              fmt(summary.ndtw, 3),
              fmt(summary.error),
              fmt(summary.meanMs, 2),
            ],
          ]
        : []
    })
  })
  const details = rows.length <= 100 ? rows : rows.slice(-100)
  const body = `<p>${controllers.baseline ? "A　" + desc(controllers.baseline) + "<br>" : ""}B　${desc(controllers.candidate)}</p>
 <div class="hero"><div class="split">${metric("B · 成功率", pct(b.sr))}${metric("B · 成功 / 有效", b.successes + " / " + b.scored)}
 ${paired ? metric("A · 成功率", pct(a.sr)) : metric("B · 曾到达率", pct(b.osr))}${metric("B · 平均 SPL", fmt(b.spl, 3))}</div>
 ${pairedNote}<p>接触障碍物的次数合计为 ${paired ? "A " + contact("baseline") + " 次，" : ""}B ${contact("candidate")} 次。</p></div>
 <div class="cohorts">${entries}</div>
 <p>${escape(feedback(rows, true))}</p>${continuity}<p class="fine">${sensorNote}每轮仅提供一条开场指令。场景与车位相同，动态事件可能因动作不同而分化。成绩限于所选任务与仿真设置。</p>
 <h2>分场景比较</h2>${table(["场景", "算法", "任务", "成功", "SR", "曾到达率", "SPL", "nDTW", "误差 m", "决策 ms"], byGroup)}
 <details><summary>整体数据与指标说明</summary>${scores(rows)}${notes}</details>
 <h2>逐轮复盘</h2><p class="fine">展开一行可查看初始最短路线、实际轨迹和该轮记录。${rows.length > 100 ? "此处显示最近 100 轮，CSV 保留全部成绩。" : ""}</p>
 <input type="checkbox" id="failed"> <label for="failed">只显示 B 失败的任务（${b.scored - b.successes}）</label>
 <div class="trials">${details.map((row) => detail(load(row.id), () => frames(row.id))).join("")}</div>`
  return page("VLN 导航评测 · " + rows.length + " 轮", body)
    .replace("</style>", css + "</style>")
    .replace("default-src 'none';", "default-src 'none'; img-src data:;")
}

import { useState } from "react"
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Download,
  FileText,
  Package,
  TriangleAlert,
  X,
} from "lucide-react"
import type { WorldClient } from "./client"
import { feedback, fmt, outcomes, pct, roundOf, summarize, longestFailures } from "./summary"
import { compareWorld, insight } from "./scoring"
import { formatCustomMetric, meanCustom } from "../vln/evaluators"
import { type SideStats, type Round } from "./types"
export function Totals({ rows, zh }: { rows: Round[]; zh: boolean }) {
  const b = summarize(rows),
    a = summarize(rows, "baseline")
  if (!rows.length) return null
  const groups = [...new Set(rows.map((r) => r.setting))]
  const restarts = rows.filter((r) => r.sequence.restarted).length
  const custom = [...new Map(rows.flatMap((r) => r.customMetrics ?? []).map((m) => [m.id, m])).values()]
  const mismatch = rows.some((r) => r.baseline && r.candidate.inputs !== r.baseline.inputs)
  return (
    <div className="fd-box" data-testid="world-totals">
      <div className="fd-row">
        <b>{zh ? "累计成功率" : "Success so far"}</b>
        <span>
          {rows.length} {zh ? "轮已完成" : "complete"}
        </span>
      </div>
      <div className="fd-metrics">
        {[...(a.completed ? [{ s: a, k: "A" }] : []), { s: b, k: "B" }].map(({ s, k }) => (
          <div key={k}>
            <span>
              {k} · {s.successes} / {s.scored}
            </span>
            <b>{pct(s.sr)}</b>
          </div>
        ))}
        <div>
          <span>{zh ? "B 曾到达率" : "B entered"}</span>
          <b>{pct(b.osr)}</b>
        </div>
        <div>
          <span>B · SPL</span>
          <b>{fmt(b.spl, 3)}</b>
        </div>
      </div>
      <p>{feedback(rows, zh)}</p>
      {custom.length > 0 && (
        <div className="fd-metrics" data-testid="world-custom-totals">
          {custom.map((m) => {
            const mean = (k: "baseline" | "candidate") => meanCustom(rows.map((r) => r[k]?.customScores?.[m.id]))
            const a = mean("baseline"),
              b = mean("candidate")
            return (
              <div key={m.id}>
                <span>{zh ? m.zhName : m.name}</span>
                <b>
                  {a !== null && "A " + formatCustomMetric(m, a) + " · "}B {b === null ? "—" : formatCustomMetric(m, b)}
                </b>
              </div>
            )
          })}
        </div>
      )}
      {mismatch && (
        <p>
          {zh
            ? "双方传感器不同，结果同时受输入和控制策略影响。"
            : "The sensors differ. Both the inputs and the policy affect this comparison."}
        </p>
      )}
      {restarts > 0 && (
        <p>
          {zh
            ? `因上轮翻覆或无法规划，已更换 ${restarts} 次起点。`
            : `Restarted ${restarts} time(s) after rollover or unavailable routes.`}
        </p>
      )}
      {groups.length > 1 && (
        <div className="fd-groups">
          {groups.map((group) => {
            const trials = rows.filter((r) => r.setting === group)
            const a = summarize(trials, "baseline"),
              b = summarize(trials)
            return (
              <div key={group}>
                <b>{zh ? { room: "室内房间", world: "开放世界", changing: "无序世界" }[group] : group}</b>
                <span>{a.completed ? "A " + pct(a.sr) : ""}</span>
                <span>
                  B {b.successes}/{b.scored} · {pct(b.sr)}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function TrialGrid({ client }: { client: WorldClient }) {
  const { rows, result, failedSequence, zh } = client.snapshot()
  const failures = rows.filter((row) => row.candidate.success === false)
  const sequence = rows[0]?.sequence.id
  const only = failures.length > 0 && failedSequence === sequence
  const list = only ? failures : rows
  const [start, setStart] = useState<number>()
  const size = 24
  const position = list.findIndex((row) => row.id === result?.id)
  const offset = start ?? Math.floor((position < 0 ? list.length - 1 : position) / size) * size
  if (rows.length < 2) return null
  const streak = longestFailures(rows)
  const range = (a: number, b: number) => (a === b ? String(a) : `${a}–${b}`)
  const t = (en: string, cn: string) => (zh ? cn : en)
  return (
    <div className="fd-trials" data-testid="world-trials">
      <div className="fd-row">
        <b>{t("B · Trial outcomes", "B · 逐轮结果")}</b>
        {failures.length > 0 && (
          <button
            data-testid="world-failed-only"
            className={"fd-inline" + (only ? " on" : "")}
            aria-pressed={only}
            onClick={() => {
              setStart(only || result?.candidate.grade.success === false ? undefined : 0)
              client.filterFailures(only ? undefined : sequence)
            }}
          >
            {only ? t("Show all", "显示全部") : t("Failures only", "只看失败")} ·{" "}
            {only ? rows.length : failures.length}
          </button>
        )}
      </div>
      {streak && streak.length > 1 && (
        <button
          className="fd-streak"
          data-testid="world-streak"
          onClick={() => void client.history(streak.first.id)}
        >
          <span>
            {t("Longest run of failures in one scene", "同一场景最长连续失败")} · {streak.length}
          </span>
          <b>
            {range(streak.first.sequence.index, streak.last.sequence.index)} <ArrowUpRight />
          </b>
        </button>
      )}
      <div className="fd-stepgrid" role="group" aria-label={t("Open a trial", "选择一轮复盘")}>
        {list.slice(offset, offset + size).map((row) => {
          const { success, outcome } = row.candidate
          const n = row.sequence.index
          const label =
            t("Trial " + n, "第 " + n + " 轮") +
            " · " +
            (zh ? { room: "室内", world: "开放", changing: "无序" }[row.setting] : row.setting) +
            " · " +
            (zh ? outcomes[outcome] : outcome)
          return (
            <button
              key={row.id}
              data-trial={n}
              title={label}
              aria-label={label}
              aria-current={row.id === result?.id ? "true" : undefined}
              className={success === null ? "free" : success ? "done" : "miss"}
              onClick={() => void client.history(row.id)}
            >
              {n}
              {success === null ? "–" : success ? <Check /> : <X />}
            </button>
          )
        })}
      </div>
      {list.length > size && (
        <div className="fd-row">
          <button className="fd-inline" disabled={!offset} onClick={() => setStart(offset - size)}>
            {t("Previous", "上一页")}
          </button>
          <span>
            {range(offset + 1, Math.min(list.length, offset + size))} / {list.length}
          </span>
          <button
            className="fd-inline"
            disabled={offset + size >= list.length}
            onClick={() => setStart(offset + size)}
          >
            {t("Next", "下一页")}
          </button>
        </div>
      )}
    </div>
  )
}
export function Results({ client,continuous }: { client: WorldClient;continuous:()=>void }) {
  const { result: r, rows, historic, imported, zh } = client.snapshot()
  if (!r) return null
  const t = (en: string, cn: string) => (zh ? cn : en)
  const { candidate: b, baseline: a } = roundOf(r)
  const metrics: [string, (s: SideStats) => string, string][] = [
    [
      t("Outcome", "判定"),
      (s) => (zh ? outcomes[s.outcome] : s.outcome),
      t(
        "Requires a stop inside the goal after any required visit.",
        "到达指定范围并主动停车，有途经点时须先经过。",
      ),
    ],
    [
      t("Entered", "曾到达"),
      (s) => (s.reached == null ? "—" : s.reached ? t("Yes", "是") : t("No", "否")),
      t("Did the rover ever enter the finish zone?", "只看是否曾进入终点范围。"),
    ],
    [
      t("Final error", "终点误差"),
      (s) => fmt(s.error),
      t(
        "Horizontal distance from the pad center or landmark edge, m.",
        "离目标中心或地标边缘的水平距离，单位米。",
      ),
    ],
    [
      t("Closest", "最近距离"),
      (s) => fmt(s.closest),
      t("Minimum goal distance, m.", "全程最接近目标时的距离，单位米。"),
    ],
    [
      t("Grid route", "参考路程"),
      (s) => fmt(s.shortest),
      t("Initial shortest grid path to the goal zone, m.", "初始栅格到目标范围的最短参考距离，单位米。"),
    ],
    [
      t("Travel", "实走路程"),
      (s) => fmt(s.meters),
      t("Tick-level horizontal travel, m.", "按每个物理步累加的水平路程，单位米。"),
    ],
    [
      "SPL",
      (s) => fmt(s.spl, 3),
      t(
        "Success weighted by path efficiency. Failed attempts score zero.",
        "成功且路径短时得分高，失败记零。",
      ),
    ],
    [
      "nDTW",
      (s) => fmt(s.ndtw, 3),
      t(
        "Similarity to the initial reference. Other valid routes may score lower.",
        "相对初始参考路线的轨迹相似度。其他可行路线也可能得分低。",
      ),
    ],
    [
      t("Contacts", "接触次数"),
      (s) => String(s.contacts),
      t("New solid contact episodes.", "从未接触到接触障碍物的次数。"),
    ],
    [
      t("Replans", "重算次数"),
      (s) => String(s.replans),
      t("Reference updates after the start.", "仅评测端重算参考路线的次数。"),
    ],
    [
      t("Blocked", "无解次数"),
      (s) => String(s.unavailable),
      t("No valid path under the grid constraints.", "给定栅格约束下找不到路线的次数。"),
    ],
    [t("Steps", "决策步数"), (s) => String(s.steps), t("Includes STOP.", "包含停车动作。")],
    [
      t("Sim time · s", "仿真秒数"),
      (s) => fmt(s.seconds, 1),
      t("Excludes model waits.", "不包含等待模型的时间。"),
    ],
    [
      t("Mean · ms", "平均耗时 ms"),
      (s) => fmt(s.meanMs, 1),
      t("Includes host communication.", "含本地进程通信，单次决策平均耗时。"),
    ],
    [
      "P95 · ms",
      (s) => fmt(s.p95Ms, 1),
      t("95th percentile of action latency.", "95% 的决策耗时不超过此值。"),
    ],
    [
      t("Energy · Wh", "能耗 Wh"),
      (s) => fmt(s.wh, 3),
      t("Simulated rover power model.", "仿真能耗模型估计值。"),
    ],
  ]
  const passed = b.success === true
  for (const m of r.customMetrics ?? [])
    metrics.push([
      zh ? m.zhName : m.name,
      (s) => formatCustomMetric(m, s.customScores?.[m.id]),
      zh ? m.zhDescription : m.description,
    ])
  return (
    <>
      <div className={"fd-verdict" + (passed ? " ok" : "")} data-testid="world-outcome" data-id={r.id}>
        <div>
          {passed ? <CheckCircle2 /> : <TriangleAlert />}
          <b>{zh ? outcomes[b.outcome] : b.outcome}</b>
          <span>
            {r.seed} · {r.biome}
          </span>
        </div>
        <p>{insight(r.candidate, zh)}</p>
        {a && <p>{compareWorld(r, zh)}</p>}
      </div>
      {rows.length > 1 && <Totals rows={rows} zh={zh} />}
      <TrialGrid client={client} />
      <section className="fd-part">
        <div className="fd-row">
          <h3>
            {t("Trial", "本轮结果")} · {r.sequence.index}
          </h3>
          <span>{t("Distance in metres", "距离单位为米")}</span>
        </div>
        <p className="fd-prompt">{r.mission.instruction}</p>
        {r.mission.prompt && (
          <p>
            {
              {
                goal: t("Goal only", "自然找物"),
                route: t("Route directions", "按路线走"),
                custom: t("Custom", "自定义指令"),
              }[r.mission.prompt]
            }
            {r.outOfView && t(" · Signs outside starting view", " · 标牌在初始视野外")}
            {r.mission.goal?.kind === "pad" &&
              r.tolerance != null &&
              t(
                ` · STOP within ${r.tolerance} m of the center`,
                ` · 主动停车，距圆心不超过 ${r.tolerance} 米`,
              )}
          </p>
        )}
        {[a, b].map(
          (side, i) =>
            side && (
              <p key={i} className="fd-policy-name">
                {i ? "B" : "A"} · {side.name} /{" "}
                {side.inputs === "—" ? t("Text + motion", "指令与运动信息") : side.inputs}
              </p>
            ),
        )}
        <table>
          <thead>
            <tr>
              <th>{t("Metric", "指标")}</th>
              {a && <th>A</th>}
              <th>B</th>
            </tr>
          </thead>
          <tbody>
            {metrics.map(([title, fn, explain]) => (
              <tr key={title} title={explain}>
                <td>{title}</td>
                {a && <td>{fn(a)}</td>}
                <td>{fn(b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <details>
          <summary>{t("How to read these numbers", "这些数据有什么用")}</summary>
          {metrics.slice(0, 9).map(([title, , note]) => (
            <p key={title}>
              <b>{title}</b>　{note}
            </p>
          ))}
          <p>
            {t(
              "Initial reference uses a 0.75 m grid, 1.40 m clearance and a 0.55 rad slope limit. No prediction of moving objects.",
              "评测端将地图划成 0.75 米栅格，要求车体中心净距 1.40 米、坡度不超过 0.55 弧度。每次按当下障碍求解。",
            )}
          </p>
        </details>
      </section>
      <section className="fd-part">
        {!imported ? (
          <>
            <h3>{t("Results on this computer", "本地结果")}</h3>
            <div className="fd-downloads">
              <button onClick={() => client.download("report.html")}>
                <FileText />
                {t("Report", "本轮报告")}
              </button>
              <button onClick={() => client.download("summary.csv")}>
                <Download />
                CSV
              </button>
              <button onClick={() => client.download("world.json")}>
                <Download />
                JSON
              </button>
              <button onClick={() => client.download("decisions.csv")}>
                <Download />
                {t("Actions", "逐步动作")}
              </button>
              <button onClick={() => client.download("frames.zip")}>
                <Download />
                {t("Inputs", "输入帧")}
              </button>
              <button onClick={() => client.download("series.html")}>
                <FileText />
                {t("Series", "多轮汇总")}
              </button>
              <button onClick={() => client.download("series.csv")}>
                <Download />
                {t("All rows", "全批 CSV")}
              </button>
              <button onClick={() => client.download("series.json")}>
                <Download />
                {t("All scores", "全批 JSON")}
              </button>
            </div>
            {rows.length > 1 && (
              <button
                className="fd-secondary"
                data-testid="world-download"
                onClick={() => client.download("all.zip")}
              >
                <Package />
                {t("Selected trial ZIP", "本轮完整数据包")} · {r.sequence.index}
              </button>
            )}
            <p className="fd-path">experiments/runs/world/{r.id}/</p>
          </>
        ) : (
          <>
            <p className="fd-path">{r.id}</p>
            <button className="fd-secondary" onClick={() => client.download("frames.zip")}>
              <Download />
              {t("Recorded inputs", "下载原始输入帧")}
            </button>
          </>
        )}
        {rows.length > 1 && (
          <label>
            {t("Review a trial", "查看其他轮次")}
            <select aria-label="Review trial" value={r.id} onChange={(e) => client.history(e.target.value)}>
              {rows.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.sequence.index} ·{" "}
                  {zh ? { room: "室内", world: "开放", changing: "无序" }[row.setting] : row.setting} ·{" "}
                  {row.biome} · {zh ? outcomes[row.candidate.outcome] : row.candidate.outcome}
                </option>
              ))}
            </select>
          </label>
        )}
        {!historic && r.candidate.trip.reason !== "rollover" && (
          <button className="fd-secondary" data-testid="drive-continue-here" onClick={continuous}>
            <ArrowUpRight/>
            {t("Continue from here with a new instruction","从终点进入连续世界，发送下一句")}
          </button>
        )}
        {!historic && r.candidate.trip.reason !== "rollover" && (
          <button className="fd-plain" onClick={() => client.returnToWorld(true)}>
            <ArrowUpRight />
            {t("Explore from the finish", "从终点继续自主探索")}
          </button>
        )}
      </section>
    </>
  )
}
export function ResultActions({ client }: { client: WorldClient }) {
  const { zh, historic, rows, packing } = client.snapshot()
  return (
    <>
      <button className="fd-secondary" onClick={() => client.reset()}>
        {zh ? (historic ? "关闭复盘" : "再测一次") : historic ? "Close" : "Retest"}
      </button>
      {rows.length > 1 ? (
        <button
          className="fd-primary"
          data-testid="world-series-zip"
          disabled={packing}
          onClick={() => client.download("series.zip")}
        >
          <Package />
          {packing
            ? zh
              ? "正在打包…"
              : "Packing…"
            : zh
              ? `全部 ${rows.length} 轮与报告`
              : `All trials + report (${rows.length})`}
        </button>
      ) : (
        <button
          className="fd-primary"
          data-testid="world-download"
          onClick={() => client.download("all.zip")}
        >
          <Package />
          {zh ? "单轮数据包" : "Download bundle"}
        </button>
      )}
    </>
  )
}

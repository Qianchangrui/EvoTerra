import { useMemo, useRef, useState } from "react"
import { ArrowDownToLine, ChevronRight, FileText, Info, ListFilter, Route } from "lucide-react"
import { labels } from "./depot"
import type { Bundle } from "./protocol"
import { comparison, interpret, metrics, pretty, type Metric } from "./score"
import { Replay } from "./Replay"
import { exportsByName, names, save, wording } from "./view"
import { customSummary, formatCustomMetric } from "./evaluators"

const primary = ["isr", "sr", "spl", "ndtw"] as const
const display = {
  isr: "Instruction success",
  sr: "Stop success · SR",
  spl: "Efficiency · SPL",
  ndtw: "Route match · nDTW",
}
function sign(x: number) {
  return x > 1e-8 ? "better" : x < -1e-8 ? "worse" : ""
}
export function Results({
  data,
  source,
  zh,
}: {
  data: Bundle
  source: "example" | "file" | "local"
  zh: boolean
}) {
  const t = wording(zh)
  const results = useMemo(() => comparison(data), [data])
  const { a, b, byLayout, wins, losses, ties } = results
  const [metric, choose] = useState<Metric>("isr")
  const [index, select] = useState(() =>
    Math.max(
      0,
      data.pairs.findIndex((p) =>
        data.suite === "wording"
          ? p.task.phrase === "relative" && !p.candidate.score.compliant
          : p.baseline.score.compliant !== p.candidate.score.compliant,
      ),
    ),
  )
  const [phrases, setPhrases] = useState(data.suite === "wording")
  const [filter, setFilter] = useState("all")
  const [file, change] = useState("report.html")
  const replay = useRef<HTMLDivElement>(null)
  const active = metrics.find((m) => m[0] === metric)!
  const narrative = useMemo(() => interpret(data, zh), [data, zh])
  const roleNames = data.agents
  const rows = data.pairs
    .map((p, i) => ({ ...p, i }))
    .filter(
      (p) =>
        filter === "all" ||
        (filter === "failure" && !p.candidate.score.compliant) ||
        (filter === "changed" && p.candidate.score.compliant !== p.baseline.score.compliant),
    )
  const example = source === "example"
  function exportFile() {
    save(exportsByName[file](data), file === "run.json" ? file : data.run + "-" + file)
  }
  return (
    <div className="v-results">
      <div className="v-results-head">
        <div>
          <div className="v-eyebrow">
            {example
              ? t("Recorded example", "示例实测")
              : source === "file"
                ? t("Imported report", "导入报告")
                : t("Saved run", "已保存的运行")}{" "}
            · {zh ? names[data.suite] : data.suite} · {results.n} {t("commands", "条指令")}
          </div>
          <div className="v-names">
            <span>
              <b className="v-a">A</b> {roleNames.baseline.name}
            </span>
            <small>vs</small>
            <span>
              <b className="v-b">B</b> {roleNames.candidate.name}
            </span>
          </div>
        </div>
        <div className="v-control v-export">
          <select aria-label="Export format" value={file} onChange={(e) => change(e.target.value)}>
            {Object.keys(exportsByName).map((k) => (
              <option value={k} key={k}>
                {k === "report.html" ? t("Report · HTML", "中文报告 · HTML") : k}
              </option>
            ))}
          </select>
          <button aria-label="Export selected report" title={t("Download", "下载")} onClick={exportFile}>
            <ArrowDownToLine />
          </button>
        </div>
      </div>
      <div className="v-metrics">
        {primary.map((key) => {
          const diff = b[key] - a[key]
          return (
            <button
              className={"v-kpi" + (key === metric ? " active" : "")}
              key={key}
              aria-pressed={key === metric}
              onClick={() => choose(key)}
            >
              <span>
                {zh
                  ? names[key] + (key !== "isr" ? " · " + (key === "ndtw" ? "nDTW" : key.toUpperCase()) : "")
                  : display[key]}
              </span>
              <strong>{pretty(key, b[key])}</strong>
              <div>
                <small>A {pretty(key, a[key])}</small>
                <span className={sign(diff)}>{pretty(key, diff, true)}</span>
              </div>
            </button>
          )
        })}
      </div>
      <div className="v-explain">
        <Info />
        <span>{zh ? active[5] : active[4]}</span>
      </div>
      {data.customMetrics?.length ? (
        <div className="v-metrics" data-testid="custom-metrics">
          {customSummary(data).map(({ def, a: base, b: cand }) => (
            <div className="v-kpi" key={def.id}>
              <span>{zh ? def.zhName : def.name}</span>
              <strong>{formatCustomMetric(def, cand)}</strong>
              <div>
                <small>A {formatCustomMetric(def, base)}</small>
                <span>
                  {def.direction === "lower" ? t("lower is better", "越低越好") : t("higher is better", "越高越好")}
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      <div className="v-feature" ref={replay}>
        <Replay
          key={index}
          bundle={data}
          index={index}
          select={select}
          zh={zh}
          phrases={phrases}
          setPhrases={setPhrases}
        />
        <article className="v-panel v-diagnosis">
          <div className="v-row">
            <strong>{t("What changed", "数据解读")}</strong>
            <FileText />
          </div>
          <div className="v-balance">
            {[
              [wins, t("Gained", "新增成功")],
              [losses, t("Lost", "退步")],
              [ties, t("Tied", "持平")],
            ].map(([value, label], i) => (
              <div key={label}>
                <b className={["better", "worse", ""][i]}>{value}</b>
                <small>{label}</small>
              </div>
            ))}
          </div>
          <div className="v-copy">
            {narrative.slice(0, 2).map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </div>
          {results.wording && (
            <div className="v-phrases">
              <div>
                <small>{t("Candidate · B", "候选算法 B")}</small>
                <small>{t("Named", "直接点名")}</small>
                <small>{t("Spatial", "空间描述")}</small>
              </div>
              <div>
                <span>{t("Completed", "已完成")}</span>
                <b>
                  {results.wording.candidate.named}/{results.scenes}
                </b>
                <b>
                  {results.wording.candidate.relative}/{results.scenes}
                </b>
              </div>
            </div>
          )}
          <div className="v-groups">
            {byLayout.map((group) => (
              <div key={group.layout}>
                <div>
                  <span>{zh ? names[group.layout] : labels[group.layout]}</span>
                  <span>
                    <b className="v-a">
                      {group.baseline}/{group.n}
                    </b>{" "}
                    ·{" "}
                    <b className="v-b">
                      {group.candidate}/{group.n}
                    </b>
                  </span>
                </div>
                <i>
                  <b style={{ width: (100 * group.baseline) / group.n + "%" }} />
                </i>
                <i>
                  <b style={{ width: (100 * group.candidate) / group.n + "%" }} />
                </i>
              </div>
            ))}
          </div>
          <details className="v-findings" open={false}>
            <summary>{t("Interpretation & caveats", "建议与结果边界")}</summary>
            {narrative.slice(2).map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </details>
          <small>
            {t(
              "Synthetic depot. Use the same split to compare agents. Confirm transfer on unseen scenes.",
              "这是合成仓库中的局部对照。跨场景结论需要另外验证。",
            )}
          </small>
        </article>
      </div>
      <article className="v-panel">
        <div className="v-row">
          <strong>{t("Paired commands", "逐条指令对比")}</strong>
          <div className="v-control">
            <ListFilter />
            <select aria-label="Filter commands" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">{t("All commands", "全部指令")}</option>
              <option value="failure">{t("B failures", "B 失败")}</option>
              <option value="changed">{t("Different outcomes", "成功与否不同")}</option>
            </select>
          </div>
        </div>
        <div className="v-overflow">
          <table>
            <thead>
              <tr>
                <th>{t("Instruction", "指令")}</th>
                <th>A</th>
                <th>B</th>
                <th>B · NE</th>
                <th>B · SPL</th>
                <th>{t("Replay", "回放")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ task, baseline, candidate, i }) => (
                <tr key={task.id} className={index === i ? "v-chosen" : ""}>
                  <td>
                    <span>{task.instruction}</span>
                    <small>
                      {task.id} · {zh ? names[task.layout] : labels[task.layout]}
                      {task.phrase && " · " + (zh ? names[task.phrase] : task.phrase)}
                    </small>
                  </td>
                  {[baseline, candidate].map(({ score: s }, j) => (
                    <td key={j} className={s.compliant ? "better" : "worse"}>
                      {zh ? names[s.outcome] : s.outcome}
                    </td>
                  ))}
                  <td>{candidate.score.error.toFixed(2)} m</td>
                  <td>{candidate.score.spl.toFixed(3)}</td>
                  <td>
                    <button
                      aria-label={"Replay " + task.id}
                      onClick={() => {
                        setPhrases(false)
                        select(i)
                        replay.current?.scrollIntoView({ behavior: "smooth", block: "start" })
                      }}
                    >
                      <Route />
                      <ChevronRight />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && (
          <div className="v-none">{t("No commands match this filter.", "当前筛选条件下没有指令。")}</div>
        )}
      </article>
      <article className="v-panel">
        <div className="v-row">
          <strong>{t("All measurements", "全部指标与用途")}</strong>
          <small>{t("Δ = B − A · pp = percentage points", "差值为 B − A · pp 表示百分点")}</small>
        </div>
        <div className="v-overflow">
          <table className="v-all">
            <thead>
              <tr>
                <th>{t("Metric", "指标")}</th>
                <th>A</th>
                <th>B</th>
                <th>Δ</th>
                <th>{t("How to use it", "如何使用这项数据")}</th>
              </tr>
            </thead>
            <tbody>
              {metrics.map(([key, label, , prefer, meaning, cn]) => (
                <tr key={key}>
                  <th>
                    {zh ? names[key] : label} {prefer === 1 ? "↑" : prefer === -1 ? "↓" : ""}
                    {zh && <small>{label}</small>}
                  </th>
                  <td>{pretty(key, a[key])}</td>
                  <td>{pretty(key, b[key])}</td>
                  <td className={sign((b[key] - a[key]) * prefer)}>{pretty(key, b[key] - a[key], true)}</td>
                  <td>{zh ? cn : meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
      <details className="v-panel v-provenance">
        <summary>
          {t("Protocol and run identity", "评测协议和运行记录")} · {data.protocol}
        </summary>
        <p>
          {data.created} · {(data.durationMs / 1000).toFixed(2)} s · {data.processMode} · {data.timeoutMs} ms
          · {data.run}
        </p>
        {(["baseline", "candidate"] as const).map((k) => (
          <p key={k}>
            {data.agents[k].name} · {data.agents[k].runtime} · SHA-256 {data.agents[k].sha256}
          </p>
        ))}
        {(["baseline", "candidate"] as const).map((k) =>
          data.agents[k].assets?.map((f) => (
            <p key={k + f.file}>
              {k === "baseline" ? "A" : "B"} · {f.file} · {f.bytes} bytes · SHA-256 {f.sha256}
            </p>
          )),
        )}
        <p>
          {t(
            "Only files declared in vln.json are fingerprinted alongside each entry. Record any other weights and dependencies separately.",
            "除入口外，只记录 vln.json 列出的文件指纹。其他权重和依赖版本请另行保存。",
          )}
        </p>
      </details>
    </div>
  )
}

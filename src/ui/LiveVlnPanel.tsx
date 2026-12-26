import { useEffect, useState, useSyncExternalStore } from "react"
import {
  Infinity as Infinite,
  Crosshair,
  Download,
  Send,
  X,
  Upload,
  Settings2,
  RotateCcw,
  ChartNoAxesCombined,
  ChevronDown,
} from "lucide-react"
import type { Frame } from "../workers/frames"
import type { LiveVlnClient } from "../field/live-client"
import type { ExportFormat, GoalChoice } from "../field/live"
import { sensorsText } from "../field/summary"
import { UploadPolicy } from "../vln/UploadPolicy"
import { formatCustomMetric } from "../vln/evaluators"
import { fileSize } from "../vln/package"
import "./continuous.css"

const issues = {
  blocked: ["Choose flatter ground away from obstacles.", "这个位置太陡或离障碍太近，请重新点选。"],
  close: ["Choose a point more than 1.65 m away.", "目标已经在车身 1.65 米以内，请选远一点。"],
  range: ["Choose a point within 156 m.", "请在 156 米内点选目标。"],
  missing: ["No matching sign in this area.", "当前位置找不到合适的标牌，请换个目标。"],
  unreachable: ["No clear route to this point. Try another.", "当前没有可通行的参考路线，请换个点。"],
  start: ["The starting pose is blocked.", "车位受限，请先让小车驶离障碍。"],
}
const num = (n: number | null | undefined, d = 1) =>
  n == null ? "—" : (Math.abs(n) < 0.5 * 10 ** -d ? 0 : n).toFixed(d)
export function LiveVlnPanel({ client, f, onPick }: { client: LiveVlnClient; f: Frame; onPick: () => void }) {
  const s = useSyncExternalStore(client.subscribe, client.snapshot)
  const t = (en: string, cn: string) => (s.zh ? cn : en)
  const live = f.liveVln
  const { picking, plan, busy, controller, records, uploadOpen } = s
  const running = !!live && live.phase !== "idle"
  const [compact, fold] = useState(false)
  useEffect(() => {
    if (running && window.matchMedia("(max-width:650px)").matches) fold(true)
    if (!running) fold(false)
  }, [running])
  const completed = records.filter((r) => r.success !== null)
  const passed = completed.filter((r) => r.success).length
  const last = records.at(-1)
  const resultGoal = plan ? plan.goal : live?.goal
  const metrics = (s.menu?.evaluators ?? []).filter(
    (e) => e.enabled && live?.customScores && e.id in live.customScores,
  )
  const modelBytes = controller?.assets?.reduce((n, a) => n + a.bytes, 0) ?? 0
  const point = typeof s.goalChoice === "object"
  const current = point ? "point" : (s.goalChoice as string)
  const problem = plan?.issue ? issues[plan.issue][Number(s.zh)] : s.error
  const arrived =
    !plan && live?.ended === "stop" && !!live.goal && live.error !== null && live.error <= live.goal.tolerance
  const disabled =
    !!busy ||
    !s.instruction.trim() ||
    !s.menu ||
    picking ||
    s.planning ||
    !!plan?.issue ||
    live?.ended === "rollover" ||
    arrived
  return (
    <section
      className={"panel live-vln" + (picking ? " picking" : "") + (compact ? " minimized" : "")}
      aria-label="Live VLN"
      data-testid="live-vln"
    >
      <div className="cap">
        <Infinite />
        <h2>{t("Continuous world", "连续世界")}</h2>
        <button
          className="live-fold"
          aria-expanded={!compact}
          title={compact ? t("Expand controls", "展开面板") : t("Minimize controls", "收起面板")}
          onClick={() => fold(!compact)}
        >
          <ChevronDown />
        </button>
        <button title={t("Custom metrics", "自定义评测")} onClick={() => client.update({ evalOpen: true })}>
          <Settings2 />
        </button>
        <button
          title={t("Return to exploration", "返回探索")}
          aria-label="Close continuous world"
          disabled={busy === "stopping"}
          onClick={() => void client.stop()}
        >
          <X />
        </button>
      </div>
      <div className="content">
        <div className="live-line">
          <span className={"live-tag" + (running && !f.paused ? " on" : "")} data-testid="live-phase">
            {busy === "starting"
              ? t("Loading model", "加载模型中")
              : busy === "prompting"
                ? t("Changing prompt", "切换指令中")
                : busy === "stopping"
                  ? t("Ending session", "结束中")
                  : live?.ended === "rollover"
                    ? t("Rollover", "已翻覆")
                    : live?.phase === "idle"
                      ? t("Waiting for a prompt", "等待下一句")
                      : !live
                        ? t("Ready", "待启动")
                        : f.paused
                          ? t("Paused", "已暂停")
                          : live.phase === "driving"
                            ? t("Driving", "行驶中")
                            : t("Inferring", "推理中")}
          </span>
          <span>
            {compact && live ? num(live.travel) + " m" : "Seed " + f.config.seed} ·{" "}
            {live ? t("Turn ", "第 ") + live.turn + t("", " 段") : t("Same rover", "同一辆车")}
          </span>
        </div>
        {!controller ? (
          <div className="live-line">
            <select
              aria-label="Continuous policy"
              disabled={!!busy}
              value={s.controllerId}
              onChange={(e) => client.setPolicy(e.target.value)}
            >
              {s.menu?.agents.map((a) => (
                <option value={a.id} key={a.id}>
                  {a.example ? "" : t("Local · ", "我的 · ")}
                  {a.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="live-btn"
              data-testid="live-upload"
              disabled={!!busy}
              aria-expanded={uploadOpen}
              onClick={() => client.update({ uploadOpen: !uploadOpen, error: "" })}
            >
              <Upload />
              {t("Import", "导入")}
            </button>
          </div>
        ) : (
          <div className="live-line">
            <b>{controller.name}</b>
            <small>
              {controller.sensors?.length ? sensorsText(controller.sensors) : t("Motion only", "仅里程计")}
              {modelBytes > 0 ? " · " + fileSize(modelBytes) : ""}
            </small>
          </div>
        )}
        {uploadOpen && !controller && (
          <UploadPolicy
            token={s.menu?.token}
            selectedId={s.controllerId}
            zh={s.zh}
            onUploaded={(u, agents) => client.applyUploaded(u, agents)}
            onRemoved={(agents) => client.applyRemoved(agents)}
          />
        )}
        {live && (
          <div className="live-metrics">
            <div>
              <small>{t("Distance", "本段路程")}</small>
              <strong>{num(live.travel)} m</strong>
            </div>
            <div>
              <small>{t("Contacts", "碰撞")}</small>
              <strong>{live.collisions}</strong>
            </div>
            <div>
              <small>{t("Last action", "决策耗时")}</small>
              <strong>{num(s.lastMs, 0)} ms</strong>
            </div>
            <div>
              <small>{t("Steps", "决策步")}</small>
              <strong>
                {live.step}
                {live.action?.stop ? " · STOP" : ""}
              </strong>
            </div>
            <div>
              <small>NE · {t("Now", "当前")}</small>
              <strong>{num(live.error)} m</strong>
            </div>
            <div>
              <small>OE · {t("Best", "最近")}</small>
              <strong data-testid="live-oe">{num(live.closest)} m</strong>
            </div>
            {metrics.map((m) => (
              <div key={m.id}>
                <small>{s.zh ? m.zhName : m.name}</small>
                <strong>{formatCustomMetric(m, live.customScores![m.id])}</strong>
              </div>
            ))}
          </div>
        )}
        <div className="live-line live-label">
          <b>{t("Target", "参考目标")}</b>
          <small>{t("Referee only", "仅评测端可见坐标")}</small>
        </div>
        <div className="live-line">
          <select
            aria-label="Live reference goal"
            value={current}
            disabled={!!busy || picking}
            onChange={(e) => client.setGoal(e.target.value as GoalChoice)}
          >
            <option value="blue">{t("Blue sign", "蓝色板子")}</option>
            <option value="orange">{t("Orange sign", "橙色板子")}</option>
            <option value="green">{t("Green sign", "绿色板子")}</option>
            <option value="nearest">{t("Nearest station", "最近停靠区")}</option>
            <option value="ahead">{t("15 m ahead", "车头前方 15 m")}</option>
            <option value="none">{t("No goal · unscored", "自由指令 · 不计分")}</option>
            {point && <option value="point">{t("Picked point", "自选位置")}</option>}
          </select>
          <button
            type="button"
            className="live-btn pick-btn"
            data-testid="live-pick"
            disabled={!!busy}
            aria-pressed={picking}
            onClick={picking ? () => client.cancelPick() : onPick}
          >
            <Crosshair />
            {picking ? t("Cancel", "取消选点") : t("Pick point", "鼠标选点")}
          </button>
        </div>
        {problem && (
          <p className="live-error" role="alert">
            {problem}
          </p>
        )}
        {arrived && !picking && (
          <p className="live-help">
            {t(
              "Arrived. Pick the next target or choose No goal.",
              "已到达。请换个目标、重新选点或选「自由指令」。",
            )}
          </p>
        )}
        {(point || current === "ahead") && ["field", "rover"].includes(s.controllerId) && (
          <p className="live-error">
            {t(
              "This demo searches for signs. Use Prompt + odometry for a ground point.",
              "当前示例会寻找标牌。按地面选点行驶请选 Prompt + odometry。",
            )}
          </p>
        )}
        {!point && current !== "ahead" && current !== "none" && s.controllerId === "odometry" && (
          <p className="live-error">
            {t(
              "Odometry cannot see signs. Choose Station RGB-D for visual search.",
              "里程计看不到标牌。找物请用 Station RGB-D 等视觉算法。",
            )}
          </p>
        )}
        {picking ? (
          <p className="live-help">
            {t(
              "Click the terrain or the local map. Esc cancels.",
              "在三维地面或左下地图点一下。按 Esc 取消。",
            )}
          </p>
        ) : resultGoal && !plan?.issue ? (
          <div className="live-line live-help" data-testid="live-goal">
            <span>
              {point
                ? "X " + num(resultGoal.x) + " · Z " + num(resultGoal.z)
                : t("Tolerance ", "停车半径 ") + num(resultGoal.tolerance, 2) + " m"}
            </span>
            <span>
              {t("Ref. ", "参考 ")}
              {num(plan ? plan.reference?.distance : live?.shortest)} m
            </span>
          </div>
        ) : null}
        <label className="live-field">
          <span className="live-line live-label">
            <b>{t("One instruction", "一句话指令")}</b>
            <small>{s.instruction.length} / 800</small>
          </span>
          <textarea
            aria-label="Live instruction"
            rows={2}
            maxLength={800}
            disabled={!!busy || s.planning}
            value={s.instruction}
            spellCheck={false}
            onChange={(e) => client.update({ instruction: e.target.value })}
          />
        </label>
        {!live && (
          <p className="live-help">
            {point || current === "ahead"
              ? t(
                  "The grid route is phrased as a single instruction. Try Prompt + odometry.",
                  "用参考路线生成一句话，推荐使用 Prompt + odometry。",
                )
              : t(
                  "The rover receives the instruction once. After STOP, send another from the same pose.",
                  "小车只接收一次提示词。停车后发送下一句，从原地继续。",
                )}
          </p>
        )}
        {live && (
          <label className="live-check">
            <input
              type="checkbox"
              disabled={!!busy}
              checked={s.resetOnPrompt}
              onChange={(e) => client.update({ resetOnPrompt: e.target.checked })}
            />
            {t("Reset model memory on send", "发送下一句时重置模型记忆")}
          </label>
        )}
        <div className="live-line">
          <button
            type="button"
            className="live-send"
            data-testid="live-send"
            disabled={disabled}
            onClick={() => void client.sendPrompt()}
          >
            <Send />
            {live
              ? running
                ? t("Replace instruction", "替换当前指令")
                : t("Send next instruction", "发送下一句")
              : t("Start driving", "发送指令并启动")}
          </button>
          {(live || busy === "starting") && (
            <button
              type="button"
              className="live-btn"
              data-testid="live-release"
              disabled={busy === "stopping"}
              onClick={() => void client.stop(false)}
            >
              <RotateCcw />
              {busy === "starting" ? t("Cancel", "取消") : t("End", "结束")}
            </button>
          )}
        </div>
        {live && running && f.paused && !busy && (
          <button
            type="button"
            className="live-btn"
            data-testid="live-resume"
            onClick={() => client.resume(live)}
          >
            {t("Resume the current instruction", "放弃修改，继续原指令")}
          </button>
        )}
        <div className="live-reports">
          <div className="live-line">
            <b>
              <ChartNoAxesCombined />
              {t("Session", "本页记录")} · {records.length}
            </b>
            <span data-testid="live-success">
              {t("Success ", "成功 ")}
              {passed} / {completed.length}
              {completed.length ? " · " + Math.round((100 * passed) / completed.length) + "%" : ""}
            </span>
          </div>
          {last && (
            <details>
              <summary>
                {t("Latest", "上一段")} ·{" "}
                {last.success === null
                  ? t("Unscored", "未计分")
                  : last.success
                    ? t("Success", "成功")
                    : t("Failed", "未成功")}{" "}
                · NE {num(last.error)} m <ChevronDown />
              </summary>
              {records
                .slice(-5)
                .reverse()
                .map((r, i) => (
                  <p key={i}>
                    #{records.length - i} {r.instruction} · {r.ended} · {num(r.travel)} m
                  </p>
                ))}
            </details>
          )}
          <div className="live-line">
            <select
              aria-label="Continuous report format"
              value={s.format}
              onChange={(e) => client.update({ format: e.target.value as ExportFormat })}
            >
              <option value="zip">{t("All · ZIP", "全部 · ZIP")}</option>
              <option value="html">HTML</option>
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
            </select>
            <button
              className="live-btn"
              type="button"
              data-testid="live-export"
              disabled={!live && !records.length}
              onClick={() => client.exportReport()}
            >
              <Download />
              {t("Export report", "导出报告")}
            </button>
          </div>
          <small>
            {s.omitted ? t("Showing the latest 200 turns. ", "仅保留最近 200 段。") : ""}
            {t(
              "Export before reloading. ZIP includes HTML, CSV and JSON.",
              "刷新前请导出。ZIP 含图文报告、CSV 和 JSON。",
            )}
          </small>
        </div>
      </div>
    </section>
  )
}

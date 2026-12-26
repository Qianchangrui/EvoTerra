import { useSyncExternalStore } from "react"
import { Bot, Send } from "lucide-react"
import type { Frame } from "../workers/frames"
import type { LiveVlnClient } from "../field/live-client"
import type { GoalChoice } from "../field/live"
import { sensorsText } from "../field/summary"
import { UploadPolicy } from "../vln/UploadPolicy"
import { formatCustomMetric } from "../vln/evaluators"

const chips: [string, string][] = [
  ["Drive to the blue station and stop.", "开到蓝色停靠区并停下。"],
  ["Go around the obstacle ahead and keep exploring.", "绕开前方障碍，继续探索。"],
  ["Stop and wait for the next instruction.", "原地停车，等待下一条指令。"],
]
const num = (v: number | null | undefined, n = 2) => (v === null || v === undefined ? "—" : v.toFixed(n))
// Prompt bar and live readout for a policy that drives the continuous world.
export function LiveVlnPanel({ client, f }: { client: LiveVlnClient; f: Frame }) {
  const s = useSyncExternalStore(client.subscribe, client.snapshot)
  const live = f.liveVln
  const t = (en: string, cn: string) => (s.zh ? cn : en)
  if (!live && !s.uploadOpen && !s.error && s.busy !== "starting") return null
  const metrics = (s.menu?.evaluators ?? []).filter((m) => m.enabled && live?.customScores && m.id in live.customScores)
  return (
    <section className="panel live-vln" aria-label="Live VLN" data-testid="live-vln">
      <div className="cap">
        <Bot />
        <h2>{t("VLN in the live world", "连续世界 VLN")}</h2>
      </div>
      <div className="content">
        {s.uploadOpen && (
          <UploadPolicy
            token={s.menu?.token}
            selectedId={s.controllerId}
            zh={s.zh}
            onUploaded={(u, agents) => client.applyUploaded(u, agents)}
            onRemoved={(agents) => client.applyRemoved(agents)}
            onError={(m) => client.update({ error: m })}
          />
        )}
        {s.busy === "starting" && <p>{t("Loading the policy…", "正在加载算法…")}</p>}
        {s.error && (
          <p role="alert" style={{ color: "#ffc3a3" }}>
            {s.error}
          </p>
        )}
        {live && (
          <>
            <div className="row">
              <span>{live.name}</span>
              <b>{sensorsText(live.sensors)}</b>
            </div>
            <div className="row">
              <span>{t("State", "状态")}</span>
              <b data-testid="live-phase">
                {live.ended === "rollover"
                  ? t("Rolled over", "已翻覆")
                  : live.phase === "idle"
                    ? t("Waiting for a prompt", "等待新指令")
                    : live.phase === "thinking"
                      ? t("Inferring", "推理中")
                      : t("Driving", "行驶中")}{" "}
                · {live.step}
              </b>
            </div>
            <div className="row">
              <span>{t("Action", "动作")}</span>
              <b>
                {live.action
                  ? live.action.stop
                    ? "STOP"
                    : num(live.action.speed) + " m/s · " + num(live.action.turn) + " rad/s"
                  : "—"}
              </b>
            </div>
            <div className="row">
              <span>{t("Latency", "本步耗时")}</span>
              <b>{s.lastMs === null ? "—" : s.lastMs.toFixed(0) + " ms"}</b>
            </div>
            <div className="row">
              <span>{t("Travel · contacts", "路程 · 接触")}</span>
              <b>
                {num(live.travel, 1)} m · {live.collisions}
              </b>
            </div>
          </>
        )}
        <label className="live-field">
          <span>{t("Reference target (for metrics only)", "参考目标（仅用于指标）")}</span>
          <select
            aria-label="Live reference goal"
            value={s.goalChoice}
            onChange={(e) => client.setGoal(e.target.value as GoalChoice)}
          >
            <option value="none">{t("None", "无参考目标")}</option>
            <option value="ahead">{t("15 m ahead", "车头前方 15 m")}</option>
            <option value="nearest">{t("Nearest station or landmark", "最近停靠区或地标")}</option>
          </select>
        </label>
        {live?.goal && (
          <>
            <div className="row">
              <span>{t("Goal", "目标")}</span>
              <b>{live.goal.label}</b>
            </div>
            <div className="row">
              <span>OE · {t("closest", "最近")}</span>
              <b data-testid="live-oe">{num(live.closest)} m</b>
            </div>
            <div className="row">
              <span>NE · {t("now", "当前")}</span>
              <b>{num(live.error)} m</b>
            </div>
            <div className="row">
              <span>OE-Yaw</span>
              <b>{num(live.yawErrorDeg, 1)}°</b>
            </div>
          </>
        )}
        {metrics.map((m) => (
          <div className="row" key={m.id}>
            <span>{s.zh ? m.zhName : m.name}</span>
            <b>{formatCustomMetric(m, live!.customScores![m.id])}</b>
          </div>
        ))}
        <label className="live-field">
          <span>{t("Instruction", "实时提示词")}</span>
          <textarea
            aria-label="Live instruction"
            rows={3}
            maxLength={800}
            value={s.instruction}
            spellCheck={false}
            onChange={(e) => client.update({ instruction: e.target.value })}
          />
        </label>
        <div className="live-chips">
          {chips.map(([en, cn]) => (
            <button key={en} type="button" onClick={() => client.update({ instruction: s.zh ? cn : en })}>
              {s.zh ? cn : en}
            </button>
          ))}
        </div>
        <label className="live-check">
          <input
            type="checkbox"
            checked={s.resetOnPrompt}
            onChange={(e) => client.update({ resetOnPrompt: e.target.checked })}
          />
          {t("Reset model memory with the new prompt", "发送时重置模型记忆")}
        </label>
        <button
          type="button"
          className="live-send"
          data-testid="live-send"
          disabled={!s.instruction.trim() || s.busy !== "" || s.controllerId === "" || s.controllerId === "D* Lite" || s.controllerId === "A*"}
          onClick={() => void client.sendPrompt()}
        >
          <Send />
          {live ? t("Send prompt", "发送指令") : t("Start with this prompt", "用此提示词启动")}
        </button>
        {live && (
          <button type="button" onClick={() => void client.selectController("")}>
            {t("Back to autonomy", "回到自主探索")}
          </button>
        )}
      </div>
    </section>
  )
}

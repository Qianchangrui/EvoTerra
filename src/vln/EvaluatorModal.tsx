import { useEffect, useRef, useState } from "react"
import { Trash2, Upload, Wand2, X } from "lucide-react"
import { synthesizeEvaluatorFromPrompt, type CustomMetricDef } from "./evaluators"
import { post } from "./UploadPolicy"
import "./upload.css"

type Props = {
  token?: string
  zh: boolean
  evaluators: CustomMetricDef[]
  onClose: () => void
  onChange: (next: CustomMetricDef[]) => void
}
const base64 = (bytes: Uint8Array) => {
  let text = ""
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}
// Mounted only while open. Switch on OE and other metrics, describe a new one, or upload a script.
export function EvaluatorModal({ token, zh, evaluators, onClose, onChange }: Props) {
  const t = (en: string, cn: string) => (zh ? cn : en)
  const [text, setText] = useState(""),
    [draft, setDraft] = useState<CustomMetricDef>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false)
  const script = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose()
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [onClose])
  async function call(path: string, body: unknown) {
    if (!token) return setError(t("The local runner is not connected.", "本地运行器未连接。"))
    setBusy(true)
    setError("")
    try {
      const result = await post<{ evaluators: CustomMetricDef[] }>("evaluators/" + path, token, body)
      onChange(result.evaluators)
      return result
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  function parse() {
    setError("")
    try {
      setDraft(synthesizeEvaluatorFromPrompt(text))
    } catch (e) {
      setDraft(undefined)
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const builtin = draft?.kind === "preset"
  const set = (part: Partial<CustomMetricDef>) => setDraft((d) => (d ? { ...d, ...part } : d))
  return (
    <div
      className="vevm-veil"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <section className="vevm" role="dialog" aria-label="Custom evaluation" data-testid="evaluator-modal">
        <header>
          <h2>{t("Custom evaluation", "自定义评测")}</h2>
          <button type="button" aria-label="Close custom evaluation" onClick={onClose}>
            <X />
          </button>
        </header>
        <p>
          {t(
            "Switch on extra metrics such as OE, or describe your own. They are computed beside the standard scores and appear in results, CSV and reports.",
            "打开 OE 等扩展指标，或用一句话描述你自己的指标。它们与标准成绩并列计算，并出现在结果、CSV 和报告里。",
          )}
        </p>
        {error && (
          <p className="vevm-error" role="alert">
            {error}
          </p>
        )}
        <h3>{t("1 · Metrics", "1 · 评测指标")}</h3>
        <ul>
          {evaluators.map((m) => (
            <li key={m.id}>
              <label>
                <input
                  type="checkbox"
                  checked={m.enabled}
                  disabled={busy}
                  onChange={(e) => void call("toggle", { id: m.id, enabled: e.target.checked })}
                />
                <span>
                  <b>{zh ? m.zhName : m.name}</b>
                  <small>
                    {zh ? m.zhDescription : m.description}
                    {m.unit ? " · " + m.unit : ""} · {m.direction === "lower" ? t("lower is better", "越低越好") : t("higher is better", "越高越好")}
                  </small>
                </span>
              </label>
              {m.kind !== "preset" && (
                <button
                  type="button"
                  className="vevm-danger"
                  aria-label={"Delete " + m.id}
                  disabled={busy}
                  onClick={() => void call("delete", { id: m.id })}
                >
                  <Trash2 />
                </button>
              )}
            </li>
          ))}
        </ul>
        <h3>{t("2 · Describe a metric or type a formula", "2 · 提需求或写公式")}</h3>
        <div className="vevm-line">
          <input
            type="text"
            value={text}
            maxLength={300}
            aria-label="Metric requirement"
            placeholder={t(
              "OE · final heading error <= 15 · collision-free · elapsed <= 20",
              "例如：OE、终点朝向误差 <= 15、零碰撞，或公式 elapsed <= 20",
            )}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && parse()}
          />
          <button type="button" onClick={parse} disabled={!text.trim()}>
            <Wand2 />
            {t("Parse", "解析")}
          </button>
        </div>
        {draft && (
          <>
            <div className="vevm-grid">
              <label>
                id
                <input
                  type="text"
                  value={draft.id}
                  disabled={builtin}
                  onChange={(e) => set({ id: e.target.value.toLowerCase() })}
                />
              </label>
              <label>
                {t("Unit", "单位")}
                <input type="text" value={draft.unit} disabled={builtin} onChange={(e) => set({ unit: e.target.value })} />
              </label>
              <label>
                {t("English name", "英文名")}
                <input type="text" value={draft.name} disabled={builtin} onChange={(e) => set({ name: e.target.value })} />
              </label>
              <label>
                {t("Chinese name", "中文名")}
                <input type="text" value={draft.zhName} disabled={builtin} onChange={(e) => set({ zhName: e.target.value })} />
              </label>
              <label className="vevm-wide">
                {t("Formula", "公式")}
                <input
                  type="text"
                  value={draft.formula ?? ""}
                  disabled={builtin}
                  onChange={(e) => set({ formula: e.target.value })}
                />
              </label>
              <label>
                {t("Better when", "越…越好")}
                <select
                  value={draft.direction}
                  disabled={builtin}
                  onChange={(e) => set({ direction: e.target.value as "higher" | "lower" })}
                >
                  <option value="lower">{t("lower", "越低")}</option>
                  <option value="higher">{t("higher", "越高")}</option>
                </select>
              </label>
            </div>
            {builtin && (
              <p className="vevm-note">
                {t("This is a built-in metric. It will be switched on.", "这是内置指标，将直接启用。")}
              </p>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const done = await call("save", {
                  def: { ...draft, description: draft.description || draft.name, zhDescription: draft.zhDescription || draft.zhName },
                })
                if (done) {
                  setDraft(undefined)
                  setText("")
                }
              }}
            >
              {t("Save and enable", "保存并启用")}
            </button>
          </>
        )}
        <h3>{t("3 · Upload an evaluator script", "3 · 上传评测脚本")}</h3>
        <p>
          {t(
            "A .py or .mjs file that defines evaluate(ctx) and returns {metric_id: number}. Optional METRICS lists ids and names.",
            "上传 .py 或 .mjs，定义 evaluate(ctx) 并返回 {指标id: 数值}。可选 METRICS 列表声明 id 与名称。",
          )}
        </p>
        <button type="button" disabled={busy} onClick={() => script.current?.click()}>
          <Upload />
          {t("Upload script", "上传脚本")}
        </button>
        <input
          ref={script}
          hidden
          type="file"
          accept=".py,.mjs,.js"
          aria-label="Upload evaluator script"
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ""
            if (f) await call("upload", { filename: f.name, contentBase64: base64(new Uint8Array(await f.arrayBuffer())) })
          }}
        />
      </section>
    </div>
  )
}

import demo from "../../experiments/evidence/vln/demo.json.gz?url"
import evaluationDemo from "../../experiments/evidence/vln/evaluation.json.gz?url"
import wordingDemo from "../../experiments/evidence/vln/wording.json.gz?url"
import type { Action, Bundle, Episode, Menu, Pair } from "./protocol"
import { MAX_FILE, validateBundle } from "./validate"
import { summaryCsv, episodesCsv, pairedCsv, reportHtml, decisionsJsonl, manifest } from "./export"
import { atDecision, checkPacket } from "./observation"
import type { Depot } from "./depot"

export const wording = (zh: boolean) => (en: string, cn: string) => (zh ? cn : en)
export const names: Record<string, string> = {
  complete: "指令完成",
  "missed stop": "到过未停好",
  "no stop": "未停车",
  "wrong gate": "走错门",
  "stopped outside": "停在目标区外",
  rollover: "翻车",
  open: "开阔区",
  shelves: "货架区",
  gates: "按序过门",
  quick: "快速检查",
  development: "开发集",
  evaluation: "评测集",
  wording: "表达变化",
  custom: "自定义指令集",
  relative: "空间描述",
  named: "直接点名",
  isr: "指令完成率",
  sr: "停车成功率",
  osr: "曾到达率",
  spl: "路径效率",
  ndtw: "轨迹相似度",
  sdtw: "成功加权轨迹相似度",
  gate: "首次过门正确率",
  both: "两条指令均完成",
  path: "平均路程",
  contacts: "每轮碰撞次数",
  seconds: "平均仿真时长",
  steps: "平均决策次数",
  latency: "决策耗时均值",
  p95: "决策耗时 P95",
  error: "终点误差",
}
export async function request<T>(path: string, post?: { token: string; body: unknown }): Promise<T> {
  const response = await fetch("./__vln/" + path, {
    method: post ? "POST" : "GET",
    cache: "no-store",
    headers: {
      "x-evoterra-lab": "1",
      ...(post ? { "Content-type": "application/json", "x-evoterra-session": post.token } : {}),
    },
    body: post ? JSON.stringify(post.body) : undefined,
  })
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw Error("Start the local VLN runner with npm run dev.")
  const result = await response.json()
  if (!response.ok) throw Error(result.error ?? response.statusText)
  return result
}
export async function session() {
  const result = await request<Menu & { mode?: string }>("session")
  return result.mode === "viewer" ? null : result
}
export type Example = "quick" | "wording" | "evaluation"
export async function demoBundle(example: Example = "quick") {
  const response = await fetch({ wording: wordingDemo, evaluation: evaluationDemo, quick: demo }[example])
  if (!response.ok || !response.body) throw Error("The example report is unavailable.")
  return loadFile(await response.blob())
}
export async function loadFile(file: Blob) {
  if (file.size > MAX_FILE) throw Error("Choose a single run.json smaller than 24 MiB.")
  try {
    const header = new Uint8Array(await file.slice(0, 2).arrayBuffer())
    if (header[0] !== 0x1f || header[1] !== 0x8b) return validateBundle(JSON.parse(await file.text()))
    const reader = file.stream().pipeThrough(new DecompressionStream("gzip")).getReader()
    let size = 0
    const decoder = new TextDecoder(),
      text: string[] = []
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_FILE) throw Error("Expanded report exceeds 24 MiB.")
        text.push(decoder.decode(value, { stream: true }))
      }
      text.push(decoder.decode())
      return validateBundle(JSON.parse(text.join("")))
    } finally {
      await reader.cancel().catch(() => {})
    }
  } catch (e) {
    throw Error(
      e instanceof SyntaxError ? "Select the original run.json file." : String((e as Error).message),
    )
  }
}
export function save(content: string, name: string) {
  const type = name.endsWith("csv")
    ? "text/csv"
    : name.endsWith("html")
      ? "text/html"
      : name.endsWith("py")
        ? "text/plain"
        : "application/json"
  downloadBlob(
    new Blob([name.endsWith("csv") ? "\ufeff" : "", content], { type: type + ";charset=utf-8" }),
    name,
  )
}
export function downloadBlob(file: Blob, name: string) {
  const url = URL.createObjectURL(file)
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
export const exportsByName: Record<string, (b: Bundle) => string> = {
  "report.html": reportHtml,
  "summary.csv": summaryCsv,
  "paired.csv": pairedCsv,
  "episodes.csv": episodesCsv,
  "run.json": (b) => JSON.stringify(b),
  "actions.jsonl": decisionsJsonl,
  "config.json": (b) => JSON.stringify(manifest(b), null, 2),
}
export function actionText(a: Action | undefined, zh: boolean) {
  if (!a) return zh ? "终点" : "Final"
  if (a.stop) return "STOP"
  return a.speed.toFixed(1) + " m/s  ·  " + a.turn.toFixed(2) + " rad/s"
}
export async function saveInput(depot: Depot, pair: Pair, e: Episode, step: number, which: string) {
  const d = e.decisions[step]
  if (!d) return
  const { packet } = atDecision(depot, pair.task.instruction, d)
  await checkPacket(packet, d.inputHash)
  save(JSON.stringify(packet), pair.task.id + "-" + which + "-" + step + ".json")
}

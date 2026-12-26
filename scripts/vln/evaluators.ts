import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import {
  BUILTIN_EVALUATORS,
  evaluateDefinitions,
  validateFormula,
  type CustomMetricDef,
  type CustomMetricValue,
  type EvalContext,
} from "../../src/vln/evaluators.ts"
import { bridgeFolder, pythonPath, root } from "./discovery.ts"
import { sanitizeName } from "./upload.ts"

export const evaluatorsFolder = resolve(root, "algorithms", "evaluators")
type State = { enabled: string[]; formulas: CustomMetricDef[]; scripts: CustomMetricDef[] }
const idPattern = /^[a-z][a-z0-9_]{0,31}$/
const stateFile = (dir: string) => join(dir, "state.json")
function read(dir: string): State {
  const file = stateFile(dir)
  if (!existsSync(file)) return { enabled: [], formulas: [], scripts: [] }
  const s = JSON.parse(readFileSync(file, "utf8"))
  return {
    enabled: Array.isArray(s.enabled) ? s.enabled.filter((v: unknown) => typeof v === "string") : [],
    formulas: Array.isArray(s.formulas) ? s.formulas : [],
    scripts: Array.isArray(s.scripts) ? s.scripts : [],
  }
}
function write(dir: string, s: State) {
  mkdirSync(dir, { recursive: true })
  const temp = stateFile(dir) + ".tmp"
  writeFileSync(temp, JSON.stringify(s, null, 2))
  renameSync(temp, stateFile(dir))
}
export function listEvaluators(dir = evaluatorsFolder): CustomMetricDef[] {
  const s = read(dir)
  const on = new Set(s.enabled)
  return [
    ...BUILTIN_EVALUATORS.map((d) => ({ ...d, enabled: on.has(d.id) })),
    ...s.formulas.map((d) => ({ ...d, enabled: on.has(d.id) })),
    ...s.scripts.map((d) => ({ ...d, enabled: on.has(d.id) })),
  ]
}
export const enabledEvaluators = (dir = evaluatorsFolder) => listEvaluators(dir).filter((d) => d.enabled)
export function toggleEvaluator(id: string, enabled: boolean, dir = evaluatorsFolder) {
  if (!listEvaluators(dir).some((d) => d.id === id)) throw Error("Unknown evaluator.")
  const s = read(dir)
  s.enabled = s.enabled.filter((v) => v !== id)
  if (enabled) s.enabled.push(id)
  write(dir, s)
  return listEvaluators(dir)
}
const text = (v: unknown, max: number, label: string) => {
  if (typeof v !== "string" || !v.trim() || v.length > max || /[\x00-\x1f]/.test(v))
    throw Error("Invalid " + label + ".")
  return v.trim()
}
export function saveFormulaEvaluator(def: CustomMetricDef, dir = evaluatorsFolder) {
  if (BUILTIN_EVALUATORS.some((d) => d.id === def.id)) return toggleEvaluator(def.id, true, dir)
  if (!idPattern.test(String(def.id))) throw Error("Use an id such as oe_15 (lowercase letters, digits and _).")
  const formula = text(def.formula, 300, "formula")
  validateFormula(formula)
  const s = read(dir)
  if (s.scripts.some((d) => d.id === def.id)) throw Error("That id belongs to an uploaded script.")
  const clean: CustomMetricDef = {
    id: def.id,
    name: text(def.name, 80, "name"),
    zhName: text(def.zhName ?? def.name, 80, "Chinese name"),
    unit: typeof def.unit === "string" ? def.unit.slice(0, 12) : "",
    direction: def.direction === "higher" ? "higher" : "lower",
    kind: "formula",
    formula,
    description: text(def.description ?? def.name, 300, "description"),
    zhDescription: text(def.zhDescription ?? def.description ?? def.name, 300, "Chinese description"),
    enabled: true,
  }
  s.formulas = [...s.formulas.filter((d) => d.id !== clean.id), clean]
  s.enabled = [...s.enabled.filter((v) => v !== clean.id), clean.id]
  write(dir, s)
  return listEvaluators(dir)
}
async function run(file: string, mode: "meta" | "run", input: unknown, timeoutMs: number) {
  const python = file.endsWith(".py")
  const command = python ? pythonPath() : process.execPath
  if (!command) throw Error("Set EVOTERRA_PYTHON to run a Python evaluator.")
  const child = spawn(command, [join(bridgeFolder, python ? "eval_host.py" : "eval_host.mjs"), file, mode], {
    cwd: resolve(file, ".."),
    windowsHide: true,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
  })
  let out = "",
    err = ""
  child.stdout.setEncoding("utf8").on("data", (s) => {
    out += s
    if (out.length > 8 * 1024 * 1024) child.kill()
  })
  child.stderr.setEncoding("utf8").on("data", (s) => (err = (err + s).slice(-600)))
  const done = new Promise<void>((ok, bad) => {
    const timer = setTimeout(() => {
      child.kill()
      bad(Error("Evaluator timed out after " + timeoutMs + " ms."))
    }, timeoutMs)
    child.once("error", (e) => {
      clearTimeout(timer)
      bad(e)
    })
    child.once("close", () => {
      clearTimeout(timer)
      ok()
    })
  })
  child.stdin.on("error", () => {})
  child.stdin.end(input === undefined ? "" : JSON.stringify(input))
  await done
  let reply: { error?: string; metrics?: unknown[]; scores?: Record<string, CustomMetricValue>[] }
  try {
    reply = JSON.parse(out)
  } catch {
    throw Error("Evaluator failed. " + err.slice(-300))
  }
  if (reply.error) throw Error(reply.error)
  return reply
}
export async function uploadScriptEvaluator(
  payload: { filename: string; contentBase64: string },
  dir = evaluatorsFolder,
) {
  const raw = sanitizeName(payload.filename)
  const ext = /\.(py|mjs|js)$/i.exec(raw)?.[1].toLowerCase()
  if (!ext) throw Error("Upload a .py or .mjs evaluator that defines evaluate(ctx).")
  const name = ext === "js" ? raw.slice(0, -2) + "mjs" : raw
  const data = Buffer.from(String(payload.contentBase64), "base64")
  if (!data.length || data.length > 1024 * 1024) throw Error("Evaluator scripts must be 1 MiB or smaller.")
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  const previous = existsSync(file) ? readFileSync(file) : undefined
  writeFileSync(file, data)
  try {
    const meta = await run(file, "meta", undefined, 15000)
    const base = name
      .replace(/\.(py|mjs)$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^[^a-z]+|_+$/g, "")
      .slice(0, 24)
    const declared = (meta.metrics ?? []) as Record<string, unknown>[]
    const rows = declared.length ? declared : [{ id: base || "script" }]
    const s = read(dir)
    const defs: CustomMetricDef[] = rows.slice(0, 16).map((m) => {
      const id = String(m.id ?? "")
      if (!idPattern.test(id) || BUILTIN_EVALUATORS.some((d) => d.id === id) || s.formulas.some((d) => d.id === id))
        throw Error("Invalid or duplicate metric id in " + name + ": " + id)
      const title = String(m.name ?? id).slice(0, 80)
      return {
        id,
        name: title,
        zhName: String(m.zhName ?? title).slice(0, 80),
        unit: String(m.unit ?? "").slice(0, 12),
        direction: m.direction === "higher" ? "higher" : "lower",
        kind: "script",
        file: name,
        description: String(m.description ?? "Uploaded evaluator " + name).slice(0, 300),
        zhDescription: String(m.zhDescription ?? m.description ?? "上传的评测脚本 " + name).slice(0, 300),
        enabled: true,
      }
    })
    const ids = new Set(defs.map((d) => d.id))
    if (s.scripts.some((d) => ids.has(d.id) && d.file !== name)) throw Error("A metric id is already used by another script.")
    s.scripts = [...s.scripts.filter((d) => d.file !== name), ...defs]
    s.enabled = [...s.enabled.filter((v) => !ids.has(v)), ...ids]
    write(dir, s)
    return listEvaluators(dir)
  } catch (e) {
    if (previous) writeFileSync(file, previous)
    else rmSync(file, { force: true })
    throw e
  }
}
export function deleteEvaluator(id: string, dir = evaluatorsFolder) {
  if (BUILTIN_EVALUATORS.some((d) => d.id === id)) throw Error("Built-in metrics can be switched off, not deleted.")
  const s = read(dir)
  const script = s.scripts.find((d) => d.id === id)
  if (script?.file) {
    for (const d of s.scripts.filter((x) => x.file === script.file)) s.enabled = s.enabled.filter((v) => v !== d.id)
    s.scripts = s.scripts.filter((d) => d.file !== script.file)
    rmSync(join(dir, sanitizeName(script.file)), { force: true })
  } else if (s.formulas.some((d) => d.id === id)) {
    s.formulas = s.formulas.filter((d) => d.id !== id)
    s.enabled = s.enabled.filter((v) => v !== id)
  } else throw Error("Unknown evaluator.")
  write(dir, s)
  return listEvaluators(dir)
}
// Presets and formulas run in-process. Script evaluators run in a bounded child process.
export async function evaluateContexts(
  contexts: EvalContext[],
  defs = enabledEvaluators(),
  dir = evaluatorsFolder,
  timeoutMs = 8000,
) {
  const rows = contexts.map((ctx) => evaluateDefinitions(defs, ctx))
  const files = [...new Set(defs.filter((d) => d.kind === "script" && d.file).map((d) => d.file!))]
  for (const file of files) {
    const allowed = new Set(defs.filter((d) => d.file === file).map((d) => d.id))
    const reply = await run(join(dir, sanitizeName(file)), "run", contexts, timeoutMs)
    const scores = reply.scores ?? []
    if (scores.length !== contexts.length) throw Error("The evaluator " + file + " returned the wrong number of rows.")
    scores.forEach((row, i) => {
      for (const [k, v] of Object.entries(row ?? {}))
        if (allowed.has(k) && (v === null || typeof v === "number" || typeof v === "boolean")) rows[i][k] = v
    })
    for (const row of rows) for (const id of allowed) row[id] ??= null
  }
  return rows
}

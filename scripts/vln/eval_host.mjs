import { pathToFileURL } from "node:url"
import { Console } from "node:console"
import { readFileSync } from "node:fs"
const write = (value) => process.stdout.write(JSON.stringify(value))
globalThis.console = new Console(process.stderr, process.stderr)
const clean = (v) =>
  typeof v === "number" ? (Number.isFinite(v) ? v : null) : typeof v === "boolean" || v === null || typeof v === "string" ? v : null
try {
  const [, , path, mode] = process.argv
  const mod = await import(pathToFileURL(path).href)
  const evaluate = mod.evaluate ?? mod.default
  if (typeof evaluate !== "function") throw Error("Export evaluate(ctx) returning a dictionary of metric values.")
  if (mode === "meta") write({ metrics: Array.isArray(mod.METRICS) ? mod.METRICS : [] })
  else {
    const contexts = JSON.parse(readFileSync(0, "utf8"))
    const scores = []
    for (const c of contexts) {
      const row = (await evaluate(c)) ?? {}
      scores.push(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, clean(v)])))
    }
    write({ scores })
  }
} catch (error) {
  console.error(error)
  write({ error: String(error).slice(0, 1000) })
  process.exitCode = 1
}

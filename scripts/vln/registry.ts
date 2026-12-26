import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { randomBytes } from "node:crypto"
import { MAX_FILE } from "../../src/vln/protocol.ts"
import { digest, results } from "./discovery.ts"
export const runName = /^vln-[0-9]{8}T[0-9]{9}Z-[a-f0-9]{8}$/
export function newId() {
  return "vln-" + new Date().toISOString().replace(/[-:.]/g, "") + "-" + randomBytes(4).toString("hex")
}
export function regular(path: string, limit: number) {
  const item = lstatSync(path)
  if (!item.isFile() || item.size > limit) throw Error("Invalid report file.")
  return readFileSync(path)
}
function directory(id: string) {
  if (!runName.test(id) || !lstatSync(join(results, id)).isDirectory()) throw Error("Invalid run.")
  return join(results, id)
}
export function listRuns() {
  if (!existsSync(results) || !lstatSync(results).isDirectory()) return []
  return readdirSync(results)
    .filter((id) => runName.test(id))
    .sort()
    .reverse()
    .flatMap((id) => {
      try {
        const meta = JSON.parse(regular(join(directory(id), "complete.json"), 8192).toString())
        if (meta.run === id && typeof meta.title === "string")
          return [{ id, title: meta.title.slice(0, 550) }]
      } catch {
        /* Failed and interrupted evaluations do not enter the report menu. */
      }
      return []
    })
    .slice(0, 100)
}
export function getReport(id: string) {
  const dir = directory(id)
  const marker = JSON.parse(regular(join(dir, "complete.json"), 8192).toString())
  const bytes = regular(join(dir, "run.json"), MAX_FILE)
  if (marker.run !== id || digest(bytes) !== marker.hashes["run.json"])
    throw Error("Report content has changed.")
  return bytes
}

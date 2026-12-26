import { createHash } from "node:crypto"
import { createReadStream, existsSync, lstatSync, readFileSync } from "node:fs"
import { basename, join } from "node:path"
import type { ModelFile } from "../../src/vln/protocol"
import { agentDir, type Algorithm } from "./discovery.ts"

// Only selected controllers with an explicit manifest opt into reading weight files.
// Discovery never scans a user's checkpoints or imports model code.
export function manifestFiles(dir: string) {
  const manifest = join(dir, "vln.json")
  if (!existsSync(manifest)) return
  const info = lstatSync(manifest)
  if (!info.isFile() || info.size > 16384) throw Error("Expected a regular vln.json up to 16 KiB.")
  const config = JSON.parse(readFileSync(manifest, "utf8").replace(/^\uFEFF/, ""))
  const list: unknown[] = config?.files
  if (!Array.isArray(list) || list.length < 1 || list.length > 64 || new Set(list).size !== list.length)
    throw Error('Use {"files":["weights.bin","config.json"]} in vln.json with 1 to 64 unique files.')
  return list.map((file) => {
    if (typeof file !== "string" || file.length > 300 || /[\x00-\x1f\\:]/.test(file))
      throw Error("Invalid file in vln.json. Use relative paths with forward slashes.")
    let path = dir
    for (const component of file.split("/")) {
      if (!component || component === "." || component === ".." || /[ .]$/.test(component))
        throw Error("Expected a relative file inside the model folder.")
      path = join(path, component)
      if (lstatSync(path).isSymbolicLink()) throw Error("Links are not supported in vln.json.")
    }
    const stat = lstatSync(path)
    if (!stat.isFile()) throw Error("A vln.json entry is not a regular file.")
    return { file, path, stat }
  })
}
export async function modelFiles(agent: Algorithm, signal: AbortSignal): Promise<ModelFile[] | undefined> {
  if (agent.example || !/^agent\.(py|mjs)$/i.test(basename(agent.path))) return
  const files = manifestFiles(agentDir(agent))
  if (!files) return
  const records: ModelFile[] = []
  for (const { file, path, stat } of files) {
    signal.throwIfAborted()
    const hash = createHash("sha256")
    let bytes = 0
    for await (const part of createReadStream(path, { signal, highWaterMark: 1024 * 1024 })) {
      bytes += part.length
      hash.update(part)
    }
    if (bytes !== stat.size) throw Error("A tracked file changed while reading it.")
    records.push({ file, bytes, sha256: hash.digest("hex") })
  }
  return records
}

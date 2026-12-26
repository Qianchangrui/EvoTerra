import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import {
  CODE_BYTES,
  FILE_BYTES,
  FOLDER_BYTES,
  FOLDER_FILES,
  PART_BYTES,
  type ImportPlan,
} from "../../src/vln/package.ts"
import { manifestFiles } from "./assets.ts"
import { folder, listAlgorithms, publicInfo } from "./discovery.ts"
import { sanitizeName, type UploadResult } from "./upload.ts"

type Transfer = ImportPlan & {
  id: string
  dir: string
  index: number
  offset: number
  timer?: ReturnType<typeof setTimeout>
}
function validate(plan: ImportPlan): ImportPlan {
  const folderName = sanitizeName(plan?.folderName)
  if (!Array.isArray(plan?.files) || !plan.files.length || plan.files.length > FOLDER_FILES)
    throw Error("Select one entry and at most 64 assets plus an optional vln.json.")
  const used = new Set<string>()
  let bytes = 0,
    entries = 0
  const files = plan.files.map((source) => {
    if (typeof source?.path !== "string" || source.path.length > 300) throw Error("Invalid model path.")
    let path = source.path
    for (const name of path.split("/"))
      if (name !== "__init__.py" && name !== sanitizeName(name))
        throw Error("Use plain, relative model paths.")
    if (path === "agent.js") path = "agent.mjs"
    if (/^agent\.(py|mjs)$/.test(path)) entries++
    const key = path.toLowerCase()
    if ([...used].some((p) => key === p || p.startsWith(key + "/") || key.startsWith(p + "/")))
      throw Error("A model path is repeated or conflicts with a directory.")
    used.add(key)
    const size = source.bytes
    const limit = key === "vln.json" ? 16384 : /^agent\.(py|mjs)$/.test(key) ? CODE_BYTES : FILE_BYTES
    if (!Number.isSafeInteger(size) || size < 0 || size > limit)
      throw Error("Invalid or oversized model file: " + path)
    bytes += size
    return { path, bytes: size }
  })
  if (bytes > FOLDER_BYTES) throw Error("Model folders are limited to 64 GiB.")
  if (entries !== 1) throw Error("Put exactly one agent.py or agent.mjs in the model folder root.")
  if (files.length - 1 - Number(used.has("vln.json")) > 64) throw Error("Use at most 64 model assets.")
  return { folderName, files }
}

// Each instance belongs to one loopback runner. The caller never chooses a
// destination path or write offset once the plan has been accepted.
export class FolderTransfer {
  private current?: Transfer
  constructor(private root = folder) {
    this.root = resolve(root)
  }
  private touch(t: Transfer) {
    clearTimeout(t.timer)
    t.timer = setTimeout(() => this.cancel(t.id), 10 * 60 * 1000).unref()
  }
  private require(id: string) {
    if (!this.current || this.current.id !== id)
      throw Error("The model import has expired. Please select the folder again.")
    return this.current
  }
  start(plan: ImportPlan) {
    if (this.current) throw Error("Another model import is in progress.")
    const { folderName, files } = validate(plan)
    mkdirSync(this.root, { recursive: true })
    if (existsSync(join(this.root, folderName)))
      throw Error("Model already exists. Use a new folder name to keep both copies.")
    const disk = statfsSync(this.root)
    if (disk.bsize * disk.bavail < files.reduce((n, f) => n + f.bytes, 0))
      throw Error(
        "Insufficient free space for this model. You can also place it directly under algorithms/vln/.",
      )
    const id = randomUUID()
    const dir = mkdtempSync(join(this.root, ".upload-"))
    this.current = { id, folderName, files, dir, index: 0, offset: 0 }
    this.touch(this.current)
    return { id, partBytes: PART_BYTES }
  }
  async part(id: string, index: number, offset: number, source: AsyncIterable<Uint8Array>) {
    const t = this.require(id)
    const f = t.files[index]
    if (!f || t.index !== index || t.offset !== offset) throw Error("Unexpected model part or offset.")
    const size = Math.min(PART_BYTES, f.bytes - offset)
    const data = Buffer.alloc(size)
    let received = 0
    for await (const chunk of source) {
      if (received + chunk.length > size) throw Error("Oversized model part.")
      data.set(chunk, received)
      received += chunk.length
    }
    if (received !== size) throw Error("Incomplete model part.")
    // Cancellation or a duplicate request may have arrived during the read.
    if (this.require(id) !== t || t.index !== index || t.offset !== offset) throw Error("Stale model part.")
    const path = join(t.dir, f.path)
    if (!offset) mkdirSync(dirname(path), { recursive: true })
    try {
      writeFileSync(path, data, { flag: offset === 0 ? "wx" : "a" })
    } catch (err) {
      this.cancel(id)
      throw err
    }
    t.offset += size
    if (t.offset === f.bytes) {
      t.index++
      t.offset = 0
    }
    this.touch(t)
    return { index: t.index, offset: t.offset }
  }
  finish(id: string): UploadResult {
    const t = this.require(id)
    if (t.index !== t.files.length) throw Error("Model transfer is incomplete.")
    const target = join(this.root, t.folderName)
    try {
      const assets = t.files
        .map((f) => f.path)
        .filter((p) => !/^agent\.(py|mjs)$/.test(p) && p !== "vln.json")
      if (!existsSync(join(t.dir, "vln.json")) && assets.length)
        writeFileSync(join(t.dir, "vln.json"), JSON.stringify({ files: assets.sort() }), { flag: "wx" })
      manifestFiles(t.dir)
      if (existsSync(target)) throw Error("Model already exists. The existing folder was preserved.")
      renameSync(t.dir, target)
      try {
        const agents = listAlgorithms(this.root).map(publicInfo)
        const uploaded = agents.find((a) => a.id === "local/" + t.folderName)
        if (!uploaded) throw Error("Model entry was not recognized.")
        return { uploaded, agents }
      } catch (e) {
        renameSync(target, t.dir)
        throw e
      }
    } finally {
      this.cancel(id)
    }
  }
  cancel(id: string) {
    if (!this.current || this.current.id !== id) return false
    const t = this.current
    this.current = undefined
    clearTimeout(t.timer)
    rmSync(t.dir, { recursive: true, force: true })
    return true
  }
  close() {
    if (this.current) this.cancel(this.current.id)
  }
}

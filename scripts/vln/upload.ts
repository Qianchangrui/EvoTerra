import { existsSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { unzipSync } from "fflate"
import type { Registered } from "../../src/vln/protocol.ts"
import { folder, listAlgorithms, publicInfo } from "./discovery.ts"

export const MAX_SINGLE = 32 * 1024 * 1024
export const MAX_TOTAL = 96 * 1024 * 1024
export const MAX_FILES = 64
export type UploadPayload =
  | { kind: "single"; filename: string; contentBase64: string; overwrite?: boolean }
  | { kind: "archive"; folderName: string; zipBase64: string; overwrite?: boolean }
  | { kind: "folder"; folderName: string; files: { path: string; contentBase64: string }[]; overwrite?: boolean }
export type UploadResult = { uploaded: Registered; agents: Registered[] }

export function sanitizeName(raw: unknown): string {
  if (typeof raw !== "string") throw Error("Use a plain file or folder name.")
  const name = raw.normalize("NFC").trim()
  if (
    !name ||
    name.length > 80 ||
    name.startsWith(".") ||
    name.startsWith("__") ||
    /[\\/:*?"<>|\x00-\x1f]/.test(name) ||
    /[ .]$/.test(name) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(name)
  )
    throw Error("Use a plain file or folder name without separators, colons or leading dots.")
  return name
}
function decode(base64: unknown, limit: number) {
  if (typeof base64 !== "string") throw Error("Missing file content.")
  if (base64.length > Math.ceil((limit * 4) / 3) + 8) throw Error("A file is too large.")
  const data = Buffer.from(base64, "base64")
  if (data.length > limit) throw Error("A file is too large.")
  return new Uint8Array(data)
}
const junk = (component: string) =>
  component === "__MACOSX" ||
  component === ".DS_Store" ||
  component === "__pycache__" ||
  component === ".git" ||
  component.endsWith(".pyc")

// Normalizes untrusted relative paths, drops OS junk and returns regular files only.
export function normalizeEntries(entries: { path: string; data: Uint8Array }[]) {
  const out = new Map<string, Uint8Array>()
  let total = 0
  for (const { path, data } of entries) {
    const raw = String(path).replaceAll("\\", "/").replace(/^\.\//, "")
    if (!raw || raw.endsWith("/")) continue
    if (raw.startsWith("/") || /[\x00-\x1f:]/.test(raw)) throw Error("Unsafe path in upload: " + raw.slice(0, 80))
    const parts = raw.split("/")
    for (const part of parts)
      if (!part || part === "." || part === ".." || part.length > 120 || /[ .]$/.test(part))
        throw Error("Unsafe path in upload: " + raw.slice(0, 80))
    if (parts.some(junk)) continue
    if (out.has(parts.join("/"))) throw Error("Duplicate file in upload: " + raw.slice(0, 80))
    total += data.length
    if (out.size + 1 > MAX_FILES + 1 || total > MAX_TOTAL) throw Error("The upload has too many or too large files.")
    out.set(parts.join("/"), data)
  }
  if (!out.size) throw Error("The upload contains no usable files.")
  const names = [...out.keys()]
  if (names.every((n) => n.includes("/")) && new Set(names.map((n) => n.split("/")[0])).size === 1) {
    const stripped = new Map<string, Uint8Array>()
    for (const [name, data] of out) stripped.set(name.slice(name.indexOf("/") + 1), data)
    return stripped
  }
  return out
}
function arrange(files: Map<string, Uint8Array>) {
  const entries = ["agent.py", "agent.mjs", "agent.js"].filter((n) => files.has(n))
  if (files.size === 1 && !entries.length) {
    const [only] = [...files.keys()]
    const m = /\.(py|mjs|js)$/i.exec(only)
    if (m) {
      files.set(m[1].toLowerCase() === "py" ? "agent.py" : "agent.mjs", files.get(only)!)
      files.delete(only)
      entries.push(m[1].toLowerCase() === "py" ? "agent.py" : "agent.mjs")
    }
  }
  if (entries.length > 1) throw Error("Keep exactly one of agent.py or agent.mjs at the folder root.")
  if (!entries.length) throw Error("A model folder needs agent.py or agent.mjs at its root.")
  if (entries[0] === "agent.js") {
    files.set("agent.mjs", files.get("agent.js")!)
    files.delete("agent.js")
  }
  if (files.size > MAX_FILES) throw Error("A model folder can have at most " + MAX_FILES + " files.")
  if (!files.has("vln.json") && files.size > 1 && files.size - 1 <= MAX_FILES) {
    const others = [...files.keys()].filter((n) => !/^agent\.(py|mjs)$/.test(n) && n !== "vln.json").sort()
    if (others.length && others.length <= MAX_FILES)
      files.set("vln.json", new TextEncoder().encode(JSON.stringify({ files: others })))
  }
  return files
}
function place(staging: string, files: Map<string, Uint8Array>) {
  for (const [name, data] of files) {
    const target = join(staging, ...name.split("/"))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, data, { flag: "wx" })
  }
}

export function uploadPolicy(payload: UploadPayload, dir = folder): UploadResult {
  if (!payload || typeof payload !== "object") throw Error("Invalid upload.")
  mkdirSync(dir, { recursive: true })
  const root = resolve(dir)
  const staging = mkdtempSync(join(root, ".upload-"))
  try {
    let name: string
    if (payload.kind === "single") {
      const raw = sanitizeName(payload.filename)
      const ext = /\.(py|mjs|js)$/i.exec(raw)?.[1].toLowerCase()
      if (!ext) throw Error("Upload a .py, .mjs or .js policy, a .zip, or a model folder.")
      name = ext === "js" ? raw.slice(0, -2) + "mjs" : raw.slice(0, -ext.length) + ext
      writeFileSync(join(staging, name), decode(payload.contentBase64, MAX_SINGLE), { flag: "wx" })
    } else {
      name = sanitizeName(String(payload.folderName).replace(/\.zip$/i, ""))
      let entries: { path: string; data: Uint8Array }[]
      if (payload.kind === "archive") {
        let size = 0
        const raw = unzipSync(decode(payload.zipBase64, MAX_TOTAL), {
          filter: (entry) => {
            size += entry.originalSize
            if (size > MAX_TOTAL) throw Error("The archive expands to more than 96 MiB.")
            return !entry.name.endsWith("/")
          },
        })
        entries = Object.entries(raw).map(([path, data]) => ({ path, data }))
      } else if (payload.kind === "folder") {
        if (!Array.isArray(payload.files) || payload.files.length > MAX_FILES * 4) throw Error("Too many files.")
        entries = payload.files.map((f) => ({ path: f.path, data: decode(f.contentBase64, MAX_SINGLE) }))
      } else throw Error("Unknown upload kind.")
      place(staging, arrange(normalizeEntries(entries)))
    }
    const target = join(root, name)
    if (dirname(resolve(target)) !== root) throw Error("Unsafe destination.")
    if (existsSync(target)) {
      if (!payload.overwrite) throw Error("“" + name + "” already exists. Choose another name or replace it.")
      rmSync(target, { recursive: true, force: true })
    }
    const found = payload.kind === "single" ? join(staging, name) : staging
    renameSync(found, target)
    const agents = listAlgorithms(dir)
    const uploaded = agents.find((a) => !a.example && a.id === "local/" + name)
    if (!uploaded) {
      rmSync(target, { recursive: true, force: true })
      throw Error("The upload was not recognized as a policy entry.")
    }
    return { uploaded: publicInfo(uploaded), agents: agents.map(publicInfo) }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

export function deletePolicy(id: string, dir = folder) {
  if (typeof id !== "string" || !id.startsWith("local/")) throw Error("Only your uploaded policies can be removed.")
  const name = sanitizeName(id.slice("local/".length))
  const root = resolve(dir),
    target = resolve(root, name)
  if (dirname(target) !== root) throw Error("Unsafe destination.")
  if (!existsSync(target) || lstatSync(target).isSymbolicLink()) throw Error("Policy not found.")
  rmSync(target, { recursive: true, force: true })
  return { agents: listAlgorithms(dir).map(publicInfo) }
}

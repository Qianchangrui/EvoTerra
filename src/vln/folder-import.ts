import { FILE_BYTES, FOLDER_BYTES, FOLDER_FILES, PART_BYTES, type ImportPlan } from "./package"
import type { Registered } from "./protocol"

type UploadResult = { uploaded: Registered; agents: Registered[] }
type Files = { f: File; path: string }[]
export type ImportProgress = { name: string; sent: number; total: number; finishing: boolean }

export async function transferModel(
  token: string,
  name: string,
  files: Files,
  signal: AbortSignal,
  progress: (value: ImportProgress) => void,
  zh: boolean,
) {
  const plan: ImportPlan = {
    folderName: name,
    files: files.map(({ path, f }) => ({ path: path.slice(name.length + 1), bytes: f.size })),
  }
  if (files.some(({ path }) => !path.startsWith(name + "/")))
    throw Error(zh ? "请一次选择一个模型目录。" : "Choose one model folder.")
  const total = files.reduce((n, x) => n + x.f.size, 0)
  if (files.length > FOLDER_FILES || total > FOLDER_BYTES || files.some((x) => x.f.size > FILE_BYTES))
    throw Error(
      zh
        ? "最多 64 个模型资源，每个 32 GiB，整包 64 GiB。"
        : "Use up to 64 assets, 32 GiB per file and 64 GiB total.",
    )
  const headers = { "x-evoterra-lab": "1", "x-evoterra-session": token }
  async function json<T>(op: string, data: unknown) {
    const res = await fetch("./__vln/upload/" + op, {
      method: "POST",
      cache: "no-store",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(data),
      keepalive: op === "cancel",
    })
    const value = await res.json()
    if (!res.ok) throw Error(value.error ?? res.statusText)
    return value as T
  }
  let sent = 0
  progress({ name, sent, total, finishing: false })
  const { id, partBytes } = await json<{ id: string; partBytes: number }>("start", plan)
  try {
    if (partBytes !== PART_BYTES) throw Error("Refresh to update the model importer.")
    for (const [index, { f }] of files.entries()) {
      let offset = 0
      do {
        signal.throwIfAborted()
        const end = Math.min(offset + partBytes, f.size)
        const res = await fetch("./__vln/upload/part", {
          method: "POST",
          cache: "no-store",
          signal,
          headers: {
            ...headers,
            "Content-Type": "application/octet-stream",
            "x-evoterra-transfer": id,
            "x-evoterra-index": String(index),
            "x-evoterra-offset": String(offset),
          },
          body: f.slice(offset, end),
        })
        const ack = await res.json()
        if (!res.ok) throw Error(ack.error ?? res.statusText)
        if (ack.index !== (end === f.size ? index + 1 : index) || ack.offset !== (end === f.size ? 0 : end))
          throw Error("Unexpected model transfer acknowledgement.")
        sent += end - offset
        offset = end
        progress({ name: f.name, sent, total, finishing: false })
      } while (offset < f.size)
    }
    signal.throwIfAborted()
    progress({ name, sent, total, finishing: true })
    return await json<UploadResult>("finish", { id })
  } catch (e) {
    await json("cancel", { id }).catch(() => {})
    throw e
  }
}

import { useEffect, useRef, useState } from "react"
import { type ImportProgress, transferModel } from "./folder-import"
import { CODE_BYTES, fileSize } from "./package"
import { FolderUp, Trash2, Upload } from "lucide-react"
import type { Registered } from "./protocol"
import "./upload.css"

type Props = {
  token?: string
  selectedId?: string
  zh: boolean
  onUploaded: (uploaded: Registered, agents: Registered[]) => void
  onRemoved?: (agents: Registered[]) => void
  onError?: (message: string) => void
}
function base64(bytes: Uint8Array) {
  let text = ""
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}
const encode = async (file: Blob) => base64(new Uint8Array(await file.arrayBuffer()))
const skip = /(^|\/)(__pycache__|\.[^/]+|node_modules|__MACOSX)(\/|$)|\.pyc$/
export async function post<T>(path: string, token: string, body: unknown): Promise<T> {
  const response = await fetch("./__vln/" + path, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json", "x-evoterra-lab": "1", "x-evoterra-session": token },
    body: JSON.stringify(body),
  })
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error("Start the local VLN runner with npm run dev.")
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? response.statusText)
  return result
}
// One upload box for every surface. A finished upload reaches the parent with the new
// registry, so the policy appears in its list, is selected and can run at once.
export function UploadPolicy({ token, selectedId, zh, onUploaded, onRemoved, onError }: Props) {
  const t = (en: string, cn: string) => (zh ? cn : en)
  const file = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  const [progress, show] = useState<ImportProgress>()
  const [message, notice] = useState("")
  useEffect(() => () => abort.current?.abort(), [])
  const [busy, setBusy] = useState(false),
    [drag, setDrag] = useState(false),
    [error, setError] = useState("")
  const fail = (e: unknown) => {
    const message = e instanceof Error ? e.message : String(e)
    setError(message)
    onError?.(message)
  }
  async function upload(payload: Record<string, unknown>, label: string) {
    if (!token) return fail(t("The local runner is not connected.", "本地运行器未连接。"))
    setBusy(true)
    setError("")
    try {
      let overwrite = false
      for (;;) {
        try {
          const result = await post<{ uploaded: Registered; agents: Registered[] }>("upload", token, {
            ...payload,
            overwrite,
          })
          onUploaded(result.uploaded, result.agents)
          return
        } catch (e) {
          if (!overwrite && String(e).includes("already exists")) {
            if (window.confirm(t(`Replace “${label}”?`, `已存在“${label}”，要替换吗？`))) {
              overwrite = true
              continue
            }
            return
          }
          throw e
        }
      }
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  async function files(list: File[], folderMode = false) {
    try {
      if (!list.length || busy || abort.current || !token) return
      notice("")
      setError("")
      if (folderMode || list.some((f) => f.webkitRelativePath)) {
        const rel = list
          .map((f) => ({ f, path: f.webkitRelativePath || f.name }))
          .filter((x) => !skip.test(x.path))
        if (!rel.length) throw new Error(t("No usable files in that folder.", "该文件夹里没有可用文件。"))
        const name = rel[0].path.split("/")[0]
        if (
          rel.some(({ f }) => f.size > CODE_BYTES) ||
          rel.reduce((n, x) => n + x.f.size, 0) > CODE_BYTES ||
          rel.length > 64
        ) {
          const current = new AbortController()
          abort.current = current
          setBusy(true)
          try {
            const result = await transferModel(token, name, rel, current.signal, show, zh)
            notice(
              t("Imported locally · ", "本机导入完成 · ") + fileSize(rel.reduce((n, x) => n + x.f.size, 0)),
            )
            onUploaded(result.uploaded, result.agents)
          } catch (e) {
            if (current.signal.aborted) notice(t("Import canceled.", "已取消导入。"))
            else if (zh && String(e).includes("already exists"))
              fail("模型已存在。请为新文件夹改名，原模型已保留。")
            else throw e
          } finally {
            abort.current = null
            setBusy(false)
            show(undefined)
          }
          return
        }
        return upload(
          {
            kind: "folder",
            folderName: name,
            files: await Promise.all(
              rel.map(async (x) => ({ path: x.path, contentBase64: await encode(x.f) })),
            ),
          },
          name,
        )
      }
      if (list.length > 1)
        throw new Error(
          t("Drop one file, or choose a folder.", "一次放入一个文件，多个文件请用“上传模型文件夹”。"),
        )
      const f = list[0]
      if (
        f.size > (/\.zip$/i.test(f.name) ? 96 * 1024 ** 2 : CODE_BYTES) ||
        /\.(pt|pth|ckpt|onnx|gguf|safetensors|bin)$/i.test(f.name)
      )
        throw Error(
          t(
            "Put weights alongside agent.py or agent.mjs. Use Upload model folder, without zipping it.",
            "请将权重和 agent.py 或 agent.mjs 放在同一目录，选择「上传模型文件夹」，无需压缩。",
          ),
        )
      if (/\.zip$/i.test(f.name))
        return upload(
          { kind: "archive", folderName: f.name.replace(/\.zip$/i, ""), zipBase64: await encode(f) },
          f.name,
        )
      return upload({ kind: "single", filename: f.name, contentBase64: await encode(f) }, f.name)
    } catch (e) {
      fail(e)
    }
  }
  async function remove() {
    if (!token || !selectedId?.startsWith("local/")) return
    if (!window.confirm(t(`Remove ${selectedId.slice(6)}?`, `确定移除 ${selectedId.slice(6)}？`))) return
    setBusy(true)
    try {
      const result = await post<{ agents: Registered[] }>("delete-policy", token, { id: selectedId })
      onRemoved?.(result.agents)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div
      className={"vup" + (drag ? " drag" : "")}
      data-testid="upload-policy"
      onDragOver={(e) => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        void files([...e.dataTransfer.files])
      }}
    >
      <div className="vup-row">
        <button type="button" disabled={busy || !token} onClick={() => file.current?.click()}>
          <Upload />
          {busy ? t("Uploading…", "上传中…") : t("Upload .py / .mjs / .zip", "上传算法 .py / .mjs / .zip")}
        </button>
        <button type="button" disabled={busy || !token} onClick={() => folder.current?.click()}>
          <FolderUp />
          {t("Upload model folder", "上传模型文件夹")}
        </button>
        {selectedId?.startsWith("local/") && (
          <button type="button" className="vup-remove" disabled={busy} onClick={() => void remove()}>
            <Trash2 />
            {t("Remove selected", "移除所选")}
          </button>
        )}
      </div>
      {progress && (
        <div className="vup-progress" role="status">
          <span>{progress.finishing ? t("Checking files…", "正在校验文件…") : progress.name}</span>
          <progress
            aria-label={t("Model import", "模型导入")}
            max={progress.total || 1}
            value={progress.sent}
          />
          <span>
            {fileSize(progress.sent)} / {fileSize(progress.total)}
          </span>
          <button type="button" disabled={progress.finishing} onClick={() => abort.current?.abort()}>
            {t("Cancel import", "取消导入")}
          </button>
        </div>
      )}
      {message && <small role="status">{message}</small>}
      <small className="vup-limit">
        {t(
          "Large weights · Choose the unzipped folder with agent.py or agent.mjs. Up to 32 GiB per asset, 64 GiB total. Local only.",
          "大权重 · 选择含 agent.py 或 agent.mjs 的未压缩文件夹，单个资源 ≤ 32 GiB，整包 ≤ 64 GiB。仅在本机导入。",
        )}
      </small>
      <small>
        {t(
          "Import selects your policy. Checking or running it executes code with your local permissions. Use trusted code only.",
          "导入后自动选中，检测或运行时才加载。代码以你的本机权限执行，请只导入可信代码。",
        )}
      </small>
      {error && (
        <small className="vup-error" role="alert">
          {error}
        </small>
      )}
      <input
        ref={file}
        hidden
        type="file"
        accept=".py,.mjs,.js,.zip"
        aria-label="Upload policy file"
        onChange={(e) => {
          const list = [...(e.target.files ?? [])]
          e.target.value = ""
          void files(list)
        }}
      />
      <input
        ref={folder}
        hidden
        type="file"
        aria-label="Upload model folder"
        {...({ webkitdirectory: "" } as object)}
        onChange={(e) => {
          const list = [...(e.target.files ?? [])]
          e.target.value = ""
          void files(list, true)
        }}
      />
    </div>
  )
}

import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs"
import { join, basename, extname, resolve, delimiter, dirname } from "node:path"
import { homedir } from "node:os"
import { createHash } from "node:crypto"
import type { Registered } from "../../src/vln/protocol"

export const root = process.cwd()
export const folder = resolve(root, "algorithms", "vln")
export const results = resolve(root, "experiments", "runs", "vln")
export const examples = resolve(root, "examples", "vln")
export const bridgeFolder = resolve(root, "scripts", "vln")
export type Algorithm = Registered & { path: string }
const windows = process.platform === "win32"
function regular(path: string) {
  try {
    return lstatSync(path).isFile()
  } catch {
    return false
  }
}
export function pythonPath() {
  const exe = windows ? "python.exe" : "python"
  const envs = [process.env.VIRTUAL_ENV, process.env.CONDA_PREFIX, join(root, ".venv")]
  const local = envs
    .filter((p): p is string => !!p)
    .map((p) => (windows ? join(p, "Scripts", exe) : join(p, "bin", exe)))
  if (windows && process.env.CONDA_PREFIX) local.unshift(join(process.env.CONDA_PREFIX, exe))
  const pathList = (process.env.PATH ?? "").split(delimiter).filter((p) => p && !/WindowsApps/i.test(p))
  const choices = process.env.EVOTERRA_PYTHON
    ? [process.env.EVOTERRA_PYTHON]
    : [
        ...local,
        ...pathList.flatMap((p) => (windows ? [join(p, exe)] : [join(p, "python3"), join(p, exe)])),
        ...["anaconda3", "miniconda3", "miniforge3"].map((d) =>
          join(homedir(), d, windows ? "" : "bin", exe),
        ),
      ]
  return (
    choices.find((p) => {
      try {
        return statSync(p).isFile()
      } catch {
        return false
      }
    }) ?? null
  )
}
export const digest = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex")
function register(id: string, path: string, name: string, example = false): Algorithm {
  const ext = extname(path).toLowerCase()
  if (![".py", ".mjs"].includes(ext) || !regular(path))
    throw Error("Expected a trusted .py or .mjs file, or a directory with agent.py or agent.mjs.")
  const hash = createHash("sha256").update(readFileSync(path))
  if (id === "direct") hash.update(readFileSync(join(examples, "agent.py")))
  return {
    id,
    path: realpathSync(path),
    name,
    kind: ext === ".py" ? "python" : "javascript",
    hash: hash.digest("hex"),
    example,
  }
}
function entry(directory: string) {
  const found = ["agent.py", "agent.mjs"].map((name) => join(directory, name)).filter(regular)
  return found.length === 1 ? found[0] : null
}
export function listAlgorithms(dir = folder): Algorithm[] {
  const items: Algorithm[] = []
  if (existsSync(dir) && lstatSync(dir).isDirectory()) {
    for (const row of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (row.name.startsWith(".") || row.name.startsWith("__") || /[\x00-\x1f]/.test(row.name)) continue
      const file = join(dir, row.name)
      const loc = row.isDirectory()
        ? entry(file)
        : row.isFile() && /\.(py|mjs)$/i.test(row.name)
          ? file
          : null
      if (loc) items.push(register("local/" + row.name, loc, row.name))
    }
  }
  return [
    ...items,
    register("guided", join(examples, "agent.py"), "Gate-aware RGB-D", true),
    register("direct", join(examples, "direct.py"), "Direct RGB-D", true),
    register("depth", join(examples, "depth-stop.mjs"), "Depth only", true),
    register("field", join(examples, "field.mjs"), "Station RGB-D", true),
    register("odometry", join(examples, "odometry.mjs"), "Prompt + odometry", true),
    register("rover", join(examples, "rover.py"), "Station RGB-D + LiDAR", true),
  ]
}
export function publicInfo({ id, name, kind, hash, example }: Algorithm): Registered {
  return { id, name, kind, hash, example }
}
export function selectAlgorithm(arg: string, items = listAlgorithms(), localOnly = false) {
  const exact = items.find((row) => row.id === arg)
  if (exact) return exact
  if (localOnly) throw Error("Unknown algorithm. Refresh the folder before running.")
  const placed = items.find((row) => !row.example && row.name === arg)
  if (placed) return placed
  const resolved = resolve(arg)
  if (!existsSync(resolved))
    throw Error("Agent not found. Choose an installed id or a local Python or MJS entry file.")
  const isFolder = statSync(resolved).isDirectory()
  const path = isFolder ? entry(resolved) : resolved
  if (!path) throw Error("A model folder must have one agent.py or agent.mjs entry.")
  return register("cli", path, isFolder ? basename(resolved) : basename(path))
}
export function ensureUnchanged(agent: Algorithm) {
  const current = register(agent.id, agent.path, agent.name, agent.example)
  if (current.hash !== agent.hash || current.path !== agent.path)
    throw Error("The controller changed while the evaluation was active. Start a new comparison.")
}
export const agentDir = (agent: Algorithm) => dirname(agent.path)

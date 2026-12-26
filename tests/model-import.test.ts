import { test, expect } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { FolderTransfer } from "../scripts/vln/transfer"
import { modelFiles } from "../scripts/vln/assets"
import { digest, listAlgorithms } from "../scripts/vln/discovery"
import { FILE_BYTES, PART_BYTES } from "../src/vln/package"

const code = Buffer.from('export const SENSORS=[]; export function act(){return "STOP"}')
const plan = {
  folderName: "demo",
  files: [
    { path: "agent.mjs", bytes: code.length },
    { path: "weights/model.pt", bytes: 4 },
  ],
}
async function run(fn: (transfer: FolderTransfer, dir: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "evoterra-weights-"))
  const transfer = new FolderTransfer(dir)
  try {
    await fn(transfer, dir)
  } finally {
    transfer.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
async function* part(...data: Buffer[]) {
  for (const d of data) yield d
}
test("large package plans reject unsafe, ambiguous, oversized or missing entries before creating files", () =>
  run(async (t, dir) => {
    for (const path of [
      "../weights",
      "/absolute",
      "D:\\bad",
      "weights/../xx",
      "bad.",
      ".env",
      "NUL",
      "abc:123",
      "AGENT.MJS",
      "agent.mjs/x",
      "__pycache__/a",
    ]) {
      expect(() => t.start({ ...plan, files: [plan.files[0], { path, bytes: 0 }] })).toThrow()
    }
    for (const bytes of [-1, 1.2, NaN, FILE_BYTES + 1]) {
      expect(() => t.start({ ...plan, files: [plan.files[0], { path: "w", bytes }] })).toThrow()
    }
    expect(() => t.start({ ...plan, files: [{ path: "model.pt", bytes: 5 }] })).toThrow(/agent/)
    expect(() =>
      t.start({
        ...plan,
        files: [...plan.files, { path: "b", bytes: FILE_BYTES }, { path: "c", bytes: FILE_BYTES }],
      }),
    ).toThrow(/64 GiB/)
    expect(readdirSync(dir)).toEqual([])
  }))
test("only complete ordered transfers are registered, including zero-byte package markers and nested weights", () =>
  run(async (t, dir) => {
    const { id } = t.start({ ...plan, files: [...plan.files, { path: "model/__init__.py", bytes: 0 }] })
    expect(() => t.start(plan)).toThrow(/progress/)
    expect(() => t.finish(id)).toThrow(/incomplete/)
    expect(listAlgorithms(dir).every((a) => a.example)).toBe(true)
    await expect(t.part(id, 1, 0, part(Buffer.alloc(4)))).rejects.toThrow(/offset/)
    await expect(t.part(id, 0, 0, part(code.subarray(2)))).rejects.toThrow(/Incomplete/)
    await expect(t.part(id, 0, 0, part(code, code))).rejects.toThrow(/Oversized/)
    await t.part(id, 0, 0, part(code))
    await expect(t.part(id, 0, 0, part(code))).rejects.toThrow(/offset/)
    const weight = Buffer.from([1, 2, 3, 4])
    await t.part(id, 1, 0, part(weight.subarray(0, 2), weight.subarray(2)))
    await t.part(id, 2, 0, part())
    expect(t.finish(id).uploaded.id).toBe("local/demo")
    const assets = await modelFiles(listAlgorithms(dir)[0], new AbortController().signal)
    expect(assets).toContainEqual({ file: "weights/model.pt", bytes: 4, sha256: digest(weight) })
    expect(() => t.start(plan)).toThrow(/already exists/)
    expect(readdirSync(dir)).toEqual(["demo"])
  }))
test("cancel, failed manifest validation and a target created during upload all preserve existing files", () =>
  run(async (t, dir) => {
    const { id } = t.start({ ...plan, files: [plan.files[0], { path: "model.pt", bytes: PART_BYTES + 1 }] })
    await t.part(id, 0, 0, part(code))
    await t.part(id, 1, 0, part(Buffer.alloc(PART_BYTES)))
    expect(t.cancel("invalid")).toBe(false)
    expect(t.cancel(id)).toBe(true)
    await expect(t.part(id, 1, PART_BYTES, part(Buffer.alloc(1)))).rejects.toThrow(/expired/)
    expect(readdirSync(dir)).toEqual([])
    const bad = Buffer.from('{"files":["missing.pt"]}')
    const { id: key } = t.start({ ...plan, files: [plan.files[0], { path: "vln.json", bytes: bad.length }] })
    await t.part(key, 0, 0, part(code))
    await t.part(key, 1, 0, part(bad))
    expect(() => t.finish(key)).toThrow()
    expect(readdirSync(dir)).toEqual([])
    const { id: late } = t.start(plan)
    await t.part(late, 0, 0, part(code))
    await t.part(late, 1, 0, part(Buffer.alloc(4)))
    const dest = join(dir, "demo")
    mkdirSync(dest)
    writeFileSync(join(dest, "old"), "keep")
    expect(() => t.finish(late)).toThrow(/preserved/)
    expect(existsSync(join(dest, "agent.mjs"))).toBe(false)
    expect(readFileSync(join(dest, "old"), "utf8")).toBe("keep")
    expect(readdirSync(dir)).toEqual(["demo"])
  }))

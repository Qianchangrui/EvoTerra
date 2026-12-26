import { readFileSync } from "node:fs"
import { test, expect } from "vitest"
import { indexJournal, journalEntry } from "../src/experiments/journal"

test("archive viewer reads the first and last recorded rows of each headless journal", async () => {
  for (const [file, kind] of [
    ["failures", "Recovery"],
    ["evolution", "Curriculum"],
    ["policy", "Policy"],
  ]) {
    const raw = readFileSync("experiments/evidence/sample/" + file + ".jsonl", "utf8")
    const rows = raw.trim().split("\n")
    const index = await indexJournal(new Blob([raw]))
    expect(index.offsets.length).toBe(rows.length + 1)
    expect(await journalEntry(index, 0)).toEqual({ kind, value: JSON.parse(rows[0]) })
    expect(await journalEntry(index, rows.length - 1)).toEqual({ kind, value: JSON.parse(rows.at(-1)!) })
  }
})
test("reader indexes UTF-8 bytes, CRLFs and records straddling blocks", async () => {
  const first = readFileSync("experiments/evidence/sample/policy.jsonl", "utf8").split("\n")[0]
  const large = { ...JSON.parse(first), context: "雪".repeat(360000) }
  const journal = await indexJournal(new Blob([first + "\r\n" + JSON.stringify(large) + "\n" + first]))
  expect(journal.offsets).toHaveLength(4)
  expect((await journalEntry(journal, 1)).value).toEqual(large)
  expect((await journalEntry(journal, 2)).value).toEqual(JSON.parse(first))
})
test("invalid journal rows fail locally without loading them into the simulator", async () => {
  await expect(indexJournal(new Blob([]))).rejects.toThrow("Empty journal")
  const journal = await indexJournal(new Blob(['{"t":3}\nbad json\n']))
  await expect(journalEntry(journal, 0)).rejects.toThrow()
  await expect(journalEntry(journal, 1)).rejects.toThrow()
  await expect(journalEntry(journal, 2)).rejects.toThrow()
  const replay = JSON.parse(readFileSync("experiments/evidence/sample/failures.jsonl", "utf8").split("\n")[0])
  replay.objects[0].h = null
  const invalid = await indexJournal(new Blob([JSON.stringify(replay)]))
  await expect(journalEntry(invalid, 0)).rejects.toThrow()
})

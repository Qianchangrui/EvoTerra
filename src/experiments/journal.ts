import type { Adjustment } from "../curriculum/engine"
import type { Replay } from "../curriculum/failures"
import type { LearningUpdate } from "../learning/bandit"
import { BIOMES } from "../core/config"

export type JournalEntry =
  | { kind: "Recovery"; value: Replay }
  | { kind: "Curriculum"; value: Adjustment }
  | { kind: "Policy"; value: LearningUpdate }
export type Journal = { file: Blob; offsets: number[] }

// Index byte offsets in small buffers. A day of detailed failure geometry can
// be tens of MB. Only the selected record is decoded and passed to React.
export async function indexJournal(file: Blob, signal?: AbortSignal): Promise<Journal> {
  const offsets = [0],
    chunk = 1024 * 1024
  for (let pos = 0; pos < file.size; pos += chunk) {
    signal?.throwIfAborted()
    const bytes = new Uint8Array(await file.slice(pos, pos + chunk).arrayBuffer())
    for (let i = bytes.indexOf(10); i >= 0; i = bytes.indexOf(10, i + 1)) offsets.push(pos + i + 1)
  }
  if (offsets.at(-1)! < file.size) offsets.push(file.size)
  if (offsets.length < 2) throw Error("Empty journal.")
  return { file, offsets }
}

const bad = "Choose a row from evolution.jsonl, policy.jsonl or failures.jsonl."
export async function journalEntry(journal: Journal, index: number): Promise<JournalEntry> {
  const { file, offsets } = journal
  const start = offsets[index],
    end = offsets[index + 1]
  if (!Number.isInteger(index) || index < 0 || !(end > start) || end - start > 4 * 1024 * 1024)
    throw Error("Invalid row or oversized record.")
  const line = await file.slice(start, end).text()
  let r
  try {
    r = JSON.parse(line)
  } catch {
    throw Error("Unreadable JSON at row " + (index + 1))
  }
  if (!r || typeof r !== "object") throw Error(bad)
  const f = r.failure
  const text = (...v: unknown[]) => v.every((s) => typeof s === "string")
  const finite = (...v: unknown[]) => v.every(Number.isFinite)
  if (
    f &&
    text(f.symptom, f.result, f.action, f.cause, f.biome, f.weather, f.planner) &&
    finite(
      f.seed,
      f.t,
      f.id,
      f.position?.x,
      f.position?.y,
      f.position?.z,
      f.position?.yaw,
      f.speed,
      f.friction,
      f.slope,
      f.visibility,
    ) &&
    (f.width == null || finite(f.width)) &&
    BIOMES.includes(r.config?.biome) &&
    r.config?.seed === f.seed &&
    (!f.position?.q || finite(f.position.q.x, f.position.q.y, f.position.q.z, f.position.q.w)) &&
    (!f.followUp || finite(f.followUp.displacement, f.followUp.newArea)) &&
    Array.isArray(f.trajectory) &&
    f.trajectory.length <= 720 &&
    f.trajectory.every(
      (p: { x: number; y: number; z: number; yaw: number; t: number }) =>
        p && finite(p.x, p.y, p.z, p.yaw, p.t),
    ) &&
    Array.isArray(r.objects) &&
    r.objects.length <= 4096 &&
    r.objects.every(
      (o: { x: number; y: number; z: number; w: number; d: number; h: number; id: string }) =>
        o && text(o.id) && finite(o.x, o.y, o.z, o.w, o.d, o.h) && o.h > 0 && o.w > 0 && o.d > 0,
    )
  )
    return { kind: "Recovery", value: r }
  if (
    text(r.challenge, r.reason) &&
    (r.origin === undefined ||
      (Number.isSafeInteger(r.origin?.seed) && Number.isSafeInteger(r.origin?.drive))) &&
    (r.failedWidthMedian === undefined || finite(r.failedWidthMedian)) &&
    finite(
      r.t,
      r.before?.probability,
      r.after?.probability,
      r.before?.difficulty,
      r.after?.difficulty,
      r.followUp?.failures,
      r.followUp?.attempts,
    ) &&
    Array.isArray(r.ids) &&
    r.ids.every(Number.isInteger)
  )
    return { kind: "Curriculum", value: r }
  if (
    text(r.policy, r.context) &&
    finite(
      r.t,
      r.count,
      r.reward,
      r.mean,
      r.experience?.area,
      r.experience?.distance,
      r.experience?.goals,
      r.experience?.collisions,
      r.experience?.energy,
      r.experience?.failures,
    )
  )
    return { kind: "Policy", value: r }
  throw Error(bad)
}

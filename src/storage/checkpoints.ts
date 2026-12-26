import type { Snapshot } from "../simulation/simulation"

export type Slot = "auto" | "manual"
export type Checkpoint = { version: 1; date: number; paused: boolean; speed: number; state: Snapshot }
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("EvoTerra", 1)
    req.onupgradeneeded = () => req.result.createObjectStore("checkpoints")
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
export async function checkpoint(slot: Slot, value?: Checkpoint): Promise<Checkpoint | undefined> {
  const db = await database()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("checkpoints", value ? "readwrite" : "readonly")
      const store = tx.objectStore("checkpoints")
      const req = value ? store.put(value, slot) : store.get(slot)
      tx.oncomplete = () => resolve(value ?? req.result)
      tx.onabort = () => reject(tx.error)
      tx.onerror = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

import type { Snapshot } from "../simulation/simulation"
import { validateSnapshot } from "./validate"

// These files contain recorded simulation state. Always start them in a new
// isolated session and never substitute an arbitrary URL from the query string.
export async function recordedIncident(
  name: "rocks" | "forest" | "passage" | "desert",
  signal: AbortSignal,
): Promise<Snapshot> {
  const source =
    name === "desert"
      ? new URL("../../experiments/evidence/desert.json.gz", import.meta.url)
      : name === "passage"
        ? new URL("../../experiments/evidence/passage.json.gz", import.meta.url)
        : name === "rocks"
          ? new URL("../../experiments/evidence/pinned.json.gz", import.meta.url)
          : new URL("../../experiments/evidence/forest.json.gz", import.meta.url)
  const response = await fetch(source, { signal })
  if (!response.ok) throw Error("Incident file not available")
  const raw = new Uint8Array(await response.arrayBuffer())
  const compressed = raw[0] === 31 && raw[1] === 139
  const stream = new Blob([raw]).stream()
  const value: Snapshot = await new Response(
    compressed ? stream.pipeThrough(new DecompressionStream("gzip")) : stream,
  ).json()
  validateSnapshot(value)
  return value
}

import { join } from "node:path"
import { inspectTrace, readTrace } from "./trace"

if (!process.argv[2]) throw Error("Pass a run directory or health JSONL file")
const path = process.argv[2]
const rows = readTrace(path.endsWith(".jsonl") ? path : join(path, "health.jsonl"))
console.log(JSON.stringify({ ...inspectTrace(rows), final: rows.at(-1) }, null, 2))

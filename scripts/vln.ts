import { parseArgs } from "node:util"
import { join } from "node:path"
import { spawn } from "node:child_process"
import { PROTOCOL, suites, type Suite } from "../src/vln/protocol"
import { comparison, interpret, pretty } from "../src/vln/score"
import { listAlgorithms, selectAlgorithm } from "./vln/discovery"
import { newId, runName, saveRun } from "./vln/files"
import { probe } from "./vln/run"
import { buildCustomDepotTasks } from "../src/vln/depot"
import { readFileSync } from "node:fs"

const { values } = parseArgs({
  options: {
    agent: { type: "string" },
    baseline: { type: "string" },
    suite: { type: "string", default: "quick" },
    out: { type: "string" },
    check: { type: "boolean" },
    timeout: { type: "string", default: "30000" },
    reuse: { type: "boolean" },
    list: { type: "boolean" },
    help: { type: "boolean" },
    open: { type: "boolean" },
    registered: { type: "boolean" },
    id: { type: "string" },
    expected: { type: "string" },
    reference: { type: "string" },
    "custom-tasks": { type: "string" },
  },
})
const canceled = new AbortController()
process.once("SIGINT", () => canceled.abort())
process.once("SIGTERM", () => canceled.abort())
process.on("message", (command) => {
  if (command === "cancel") canceled.abort()
})
if (process.send) process.once("disconnect", () => canceled.abort())
async function main() {
  if (values.help) {
    console.log(`EvoTerra · ${PROTOCOL}
npm run vln -- --agent my_agent.py --baseline direct --suite quick
--agent       id, file or directory with agent.py / agent.mjs
--baseline    id or another local entry (default direct)
--suite       quick (6), development (12), evaluation (24) or wording (12)
--timeout     per decision/reset in ms, default 30000
--reuse       keep each model loaded and call reset between instructions
--list        list the algorithms directory and examples
--check       send one real development frame and validate the reply without scoring
--out         new or empty folder
--custom-tasks  JSON list of your own commands, used with --suite custom
--open        open report.html on Windows after the run`)
    return
  }
  const list = listAlgorithms()
  if (values.list) {
    for (const a of list) console.log(a.id + "    " + a.name + "    " + a.kind)
    return
  }
  const local = list.filter((x) => !x.example)
  if (!values.agent && local.length > 1)
    throw Error("Multiple local entries. Use --agent NAME or select one in VLN Lab.")
  const candidate = selectAlgorithm(values.agent ?? local[0]?.id ?? "guided", list, values.registered)
  const baseline = selectAlgorithm(values.baseline ?? "direct", list, values.registered)
  const id = values.id ?? newId()
  if (!runName.test(id)) throw Error("Invalid run identifier")
  if (
    values.registered &&
    (candidate.hash !== values.expected || baseline.hash !== values.reference || values.out || values.open)
  )
    throw Error("The selection changed. Refresh the list.")
  const suite = values.suite as Suite
  if (!suites.includes(suite)) throw Error("Choose quick, development, evaluation, wording or custom.")
  const timeoutMs = Number(values.timeout)
  if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 600000)
    throw Error("Timeout must be 50 to 600000 ms.")
  if (values.check) {
    const result = await probe(candidate, timeoutMs, canceled.signal)
    console.log("Interface OK · no task score", JSON.stringify(result))
    if (process.connected)
      process.send?.({ state: "done", message: "Valid action on one development frame", probe: result })
    return
  }
  console.log(
    `${PROTOCOL} · ${suite} · ${id}\nA  ${baseline.name}\nB  ${candidate.name}${candidate.example ? " (example)" : ""}`,
  )
  const customTasks =
    suite === "custom"
      ? buildCustomDepotTasks(
          JSON.parse(readFileSync(values["custom-tasks"] ?? "", "utf8").replace(/^\uFEFF/, "")),
        )
      : undefined
  const { data, path } = await saveRun(
    {
      id,
      baseline,
      candidate,
      timeoutMs,
      suite,
      customTasks,
      reuse: !!values.reuse,
      signal: canceled.signal,
      progress(completed, total, message) {
        if (process.connected) process.send?.({ state: "running", completed, total, message })
        else if (completed > 0 && message.split(" · ").length > 3)
          console.log(`[${completed}/${total}] ${message}`)
      },
    },
    values.out,
  )
  const { a, b } = comparison(data)
  console.log("Instruction success", pretty("isr", a.isr), "->", pretty("isr", b.isr))
  console.log(interpret(data).join("\n"))
  const file = join(path, "report.html")
  console.log("Report", file)
  if (process.connected) process.send?.({ state: "done", message: "Report ready" })
  if (values.open && process.platform === "win32" && process.env.EVOTERRA_NO_OPEN !== "1") {
    const view = spawn("explorer.exe", [file], { detached: true, windowsHide: true, stdio: "ignore" })
    view.once("error", () => console.log("Open report.html in your results directory."))
    view.unref()
  }
}
try {
  await main()
} catch (err) {
  const message = (err as Error).message.slice(0, 2000)
  console.error("VLN · " + message)
  if (process.connected) process.send?.({ state: canceled.signal.aborted ? "canceled" : "failed", message })
  process.exitCode = 1
} finally {
  if (process.connected) process.disconnect()
}

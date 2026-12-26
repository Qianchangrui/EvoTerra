import { createInterface } from "node:readline"
import { pathToFileURL } from "node:url"
import { Console } from "node:console"
import { endianness } from "node:os"
import { readFileSync } from "node:fs"
const send = (fields) => process.stdout.write(JSON.stringify(fields) + "\n")
globalThis.console = new Console(process.stderr, process.stderr)

async function capabilities(mod, agent) {
  for (const source of [agent, mod, mod.Agent]) {
    for (const key of ["SENSORS", "required_sensors", "requiredSensors", "sensors"]) {
      if (source && source[key] !== undefined) return { sensors: source[key], sensorSource: "declared" }
    }
  }
  // Parse literal property accesses and destructuring. Comments, documentation
  // strings and arrays of unrelated names cannot switch on a sensor.
  const { default: ts } = await import("typescript")
  const file = ts.createSourceFile(
    "agent.mjs",
    readFileSync(process.argv[2], "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  )
  const found = new Set()
  const add = (key) => {
    if (key === "rgb" || key === "depth_mm") found.add(key)
    if (key === "lidar" || key === "lidar_angles" || key === "lidar_max_m") found.add("lidar")
  }
  const functions = new Map()
  function index(node) {
    if (ts.isFunctionLike(node) && node.body) {
      const key = node.name?.text ?? node.parent.name?.text ?? "default"
      if (!functions.has(key)) functions.set(key, [])
      functions.get(key).push(node)
    }
    ts.forEachChild(node, index)
  }
  index(file)
  const visited = new Set()
  function follow(fn, i) {
    const param = fn.parameters[i]?.name,
      key = fn.pos + "/" + i
    if (!param || visited.has(key)) return
    visited.add(key)
    const names = new Set()
    const packet = (node) => node && ts.isIdentifier(node) && names.has(node.text)
    function bind(name) {
      if (ts.isIdentifier(name)) names.add(name.text)
      if (ts.isObjectBindingPattern(name))
        for (const field of name.elements) {
          const k = field.propertyName ?? field.name
          if (ts.isIdentifier(k) || ts.isStringLiteralLike(k)) add(k.text)
        }
    }
    bind(param)
    function visit(node) {
      if (ts.isVariableDeclaration(node) && packet(node.initializer)) bind(node.name)
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        packet(node.right)
      )
        bind(node.left)
      if (ts.isPropertyAccessExpression(node) && packet(node.expression)) add(node.name.text)
      if (
        ts.isElementAccessExpression(node) &&
        packet(node.expression) &&
        ts.isStringLiteralLike(node.argumentExpression)
      )
        add(node.argumentExpression.text)
      if (ts.isCallExpression(node)) {
        const name = node.expression.name?.text ?? node.expression.text
        node.arguments.forEach((arg, j) => {
          if (packet(arg)) for (const helper of functions.get(name) ?? []) follow(helper, j)
        })
      }
      ts.forEachChild(node, visit)
    }
    visit(fn.body)
  }
  const entry = (typeof agent === "function" ? agent : agent.act).name
  for (const fn of functions.get(entry) || functions.get("act") || functions.get("default") || [])
    follow(fn, 0)
  return { sensors: [...found], sensorSource: "detected" }
}
try {
  const mod = await import(pathToFileURL(process.argv[2]).href)
  const agent = mod.Agent ? new mod.Agent() : (mod.default ?? mod)
  if (typeof agent.act !== "function" && typeof agent !== "function")
    throw Error("Export act(obs), a default function, or an Agent class.")
  const hook = agent.on_instruction ?? mod.on_instruction
  let instruction
  send({
    ready: true,
    runtime: "Node " + process.versions.node,
    ...(await capabilities(mod, agent)),
    callback: typeof hook === "function",
  })
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of lines) {
    const { op, observation: obs, instruction: text } = JSON.parse(line)
    if (op === "close") break
    if (op === "reset") {
      await agent.reset?.()
      instruction = text
      if (text !== undefined && typeof hook === "function") await hook.call(agent, text)
      send({ reset: true })
      continue
    }
    if (op === "instruction") {
      instruction = text
      if (text !== undefined && typeof hook === "function") await hook.call(agent, text)
      send({ reset: true })
      continue
    }
    if (instruction !== undefined && typeof hook !== "function") obs.instruction = instruction
    if (obs.rgb !== undefined) obs.rgb = new Uint8Array(Buffer.from(obs.rgb, "base64"))
    if (obs.depth_mm !== undefined) {
      const data = Buffer.from(obs.depth_mm, "base64")
      if (endianness() === "BE") data.swap16()
      obs.depth_mm = new Uint16Array(data.buffer, data.byteOffset, data.byteLength / 2)
    }
    const action = await (typeof agent === "function" ? agent(obs) : agent.act(obs))
    send({ action })
  }
  lines.close()
} catch (error) {
  console.error(error)
  send({ error: String(error).slice(0, 1200) })
  process.exitCode = 1
}

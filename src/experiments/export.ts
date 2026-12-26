import type { Simulation } from "../simulation/simulation"

export function report(sim: Simulation) {
  return {
    schema: "EvoTerra/1",
    config: sim.config,
    motionPolicy: sim.pilot.policy?.id ?? "pursuit",
    metrics: sim.metrics,
    counters: sim.counters(),
    distribution: sim.stats.distribution,
    scenes: sim.stats.scenes,
    series: sim.stats.series,
    failures: sim.stats.memory,
    policy: sim.learner.state,
    environment: sim.curriculum.state,
    log: sim.stats.logs,
  }
}
export function csv(rows: object[]) {
  if (!rows.length) return ""
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  const escape = (x: unknown) =>
    '"' + String(x == null ? "" : typeof x === "object" ? JSON.stringify(x) : x).replaceAll('"', '""') + '"'
  return (
    [
      columns.join(","),
      ...rows.map((row) => columns.map((k) => escape((row as Record<string, unknown>)[k])).join(",")),
    ].join("\r\n") + "\r\n"
  )
}

import { expect, test, beforeAll } from "vitest"
import { experiment, heldOut, training, modes } from "../src/experiments/protocol"
import { initPhysics } from "../src/physics/engine"
import { Simulation } from "../src/simulation/simulation"
beforeAll(initPhysics)
test("a reserved seed starts its assigned biome and cannot enable training via a manual config", () => {
  const s = new Simulation({
    seed: heldOut[1].seed,
    biome: "Grassland",
    adaptive: true,
    learning: true,
    events: true,
  })
  try {
    expect(s.config.biome).toBe(heldOut[1].biome)
    expect(s.config.evaluation).toBe(true)
    expect(s.config.events).toBe(false)
    s.run(13)
    expect(s.learner.state.trials).toBe(0)
    expect(s.curriculum.state.history).toHaveLength(0)
  } finally {
    s.close()
  }
})
test("12,17 · disjoint seeds and greedy evaluation without mutation for A–D", () => {
  expect(() => experiment("D", "D* Lite", heldOut[0], false)).toThrow()
  const train = new Simulation(experiment("D", "A*", training[0], false))
  train.run(25)
  const history = { bandit: train.learner.state, curriculum: train.curriculum.state }
  train.close()
  for (const scene of heldOut.slice(0, 2)) {
    let initial = ""
    for (const mode of modes) {
      const sim = new Simulation(
        experiment(mode, "D* Lite", scene, true),
        undefined,
        structuredClone(history),
      )
      const world = JSON.stringify(sim.stream.objects)
      if (!initial) initial = world
      expect(world).toBe(initial)
      sim.run(13)
      expect(sim.curriculum.state).toEqual(history.curriculum)
      expect(sim.learner.state).toEqual(history.bandit)
      sim.close()
    }
  }
}, 15000)

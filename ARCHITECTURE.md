# EvoTerra architecture

## Instruction navigation

[VLN Drive](docs/WORLD.md) uses the live world and the same six driven wheels as exploration. [The worker](src/workers/sim.worker.ts) holds the exploration session while [WorldDrive](src/field/drive.ts) takes a physical snapshot, resets task accounting, suspends training and delegates each control interval to the local policy. After a trial the operator can restore the original session or take the candidate endpoint into isolated exploration. Independent trials restart from a chosen seed. Continuous trials preserve body dynamics, weather and streamed terrain at the handoff.

The [reference planner](src/field/planner.ts) reads live geometry and generates neighboring chunks without advancing the rover's stream. A* tracks whether a required waypoint has been visited. The initial path produces one approximate language instruction. The [mounted camera](src/visualization/scene.ts) renders the current pre-action pose without guides. The worker computes requested laser scans at decision boundaries. The shared [host](scripts/vln/host.ts) delivers the initial text at reset. The [packet builder](src/vln/inputs.ts) selects only registered input channels. Referee routes, world coordinates, task identity, global maps and scoring state stay outside the policy packet.

The [world session](scripts/field/service.ts) validates the round, locks one local runner, checks input hashes, passes actions to the worker and writes a receipt after the paired trial. The [history and export service](scripts/field/archive.ts) reads only completed sessions. The [world verifier](scripts/verify-world.ts) reconstructs the physical drive, laser and A* queries from saved starts and actions, decodes the captured PNGs and checks packet digests. The [series verifier](scripts/field/dataset.ts) also checks endpoint handoffs and aggregate results.

The [VLN Lab](docs/VLN.md) is a separate entry point at `/?vln`. It shares the Rapier rover and physical stepping with the exploration console. [Depot](src/vln/depot.ts) builds a fixed collision world, two commands per scene and scorer-only references. [Camera](src/vln/camera.ts) projects those solids into the policy's RGB-D streams. The [runner](scripts/vln/run.ts) advances [Drive](src/vln/body.ts) only after one response to the allowlisted sensor packet. A and B never share a world instance. A fresh process is the default for every episode.

The [loopback plugin](scripts/vln/server.ts) permits explicit selection of existing registered entries. It checks the local address, host, origin, session and selected entry digests. The server delegates inference to a local process. The process has the user's privileges. Only run trusted policies. [Recorded outputs](scripts/vln/files.ts) have one completion marker written last. [The verifier](scripts/verify-vln.ts) regenerates inputs, physics traces and output tables without importing the evaluated policies. The offline server exposes viewer mode only.

The [replay](src/vln/Replay.tsx) recomputes camera frames at recorded pre-action poses. A [paired ZIP](src/vln/frames.ts) checks packet fingerprints before writing RGB8 and 16-bit millimetre PNGs. World-space scoring data stay outside the observation. These recordings have their own format and do not load as exploration snapshots.

EvoTerra runs the same TypeScript physics in a browser worker and in Node. Ordinary exploration and physical replay can run without rendering. Live VLN Drive uses a browser to obtain the rover's visual inputs. The operator or the task generator chooses the goal.

## Data flow

```mermaid
flowchart LR
  Seed --> Land --> Generator --> Validator
  Validator --> Stream
  Course -->|future chunk specifications| Stream
  Stream --> Rapier
  Events -->|physical objects, visibility, friction| Rapier
  Rapier --> Sensors
  Sensors -->|observation| Grid
  Grid --> Frontiers --> Planner --> Follower
  Follower -->|wheel speed and yaw request| Rapier
  Recovery --> Follower
  Sensors --> Recovery
  Sensors --> Policy
  Policy -->|profile| Planner
  Policy -->|profile| Frontiers
  Policy -->|profile| Follower
  Rapier --> Recorder
  Recorder --> Course
  Recorder --> Dashboard
  Stream -->|privileged debugging only| Viewer
  Rapier --> Viewer
  Grid --> Viewer
```

| Subsystem | Entry points | Responsibility |
| --- | --- | --- |
| Runtime | [Simulation](src/simulation/simulation.ts), [worker](src/workers/sim.worker.ts) | Clock, component ownership, episode lifecycle and telemetry |
| Physical world | [Land](src/terrain/land.ts), [generate](src/world/generate.ts), [Stream](src/world/stream.ts), [Events](src/world/events.ts) | Deterministic fields, geometry, connectivity checks, object lifetimes |
| Vehicle | [Physics](src/physics/engine.ts), [interfaces](src/robot/interfaces.ts) | Body, forces, wheel states, collisions and packet types |
| Observations | [Sensors](src/sensors/suite.ts), [Grid](src/mapping/grid.ts) | Rays, pose, slip, occupancy, expiry, failure penalties |
| Decisions | [Pilot](src/navigation/pilot.ts), [frontiers](src/exploration/frontiers.ts), [search](src/navigation/planners.ts), [local](src/navigation/local.ts) | Target selection, cost graph, repair, tracking and escape |
| Adaptation | [Curriculum](src/curriculum/engine.ts), [evidence](src/curriculum/failures.ts), [Bandit](src/learning/bandit.ts) | Independent environment distribution and vehicle profile selection |
| User interface | [Scene](src/visualization/scene.ts), [main](src/main.tsx), [panels](src/ui/) | WebGL rendering, sensors view, observability and experiments |
| Experiments | [statistics](src/experiments/stats.ts), [protocol](src/experiments/protocol.ts), [scripts](scripts/) | Metric definitions, reserved seeds and standalone execution |

## Frame, clock and dynamics

Distances are metres. Y points up. The robot's local forward axis is +Z. Heading is atan2(forward.x, forward.z), with the initial rover facing −Z. One control cycle integrates six Rapier steps of exactly 1/60 s, observes at 10 Hz and computes the next motor command. A higher rate changes the number of cycles scheduled. The renderer interpolates between physical poses. It never writes a transform back to Rapier.

A 132 kg dynamic body with CCD represents a 1.72 × 2.16 m protective envelope. Six driven, ray-suspended wheels are mounted at x = ±0.71 and z = −0.83, 0, +0.83 m. Each has radius 0.36 m. For each contacting wheel, compression relative to a 0.785 m unloaded ray gives the spring force. Axial velocity supplies damping. The load is clamped to 0–720 N. The desired rolling speed at lateral coordinate x is v − ωx. Wheel acceleration is limited to 6 m/s². Longitudinal motor error, lateral scrub and rolling resistance combine into a traction demand, scaled to the friction circle ‖F‖ ≤ μN. Suspension and tire impulses act at offset points. Roll, sliding, braking and collisions emerge from integration.

These are simplified massless wheel contacts. Tires have no deformable contact patch, soil sinkage or independent rigid-body inertia. A cuboid approximates the body. The energy estimate integrates 28 W auxiliary load, 18 W while changing the steering angle and absolute mechanical wheel work divided by 0.76. It excludes battery aging, regeneration and thermal losses. Rollover handling requires sustained, settled inversion before an upright reset in place, recorded as a failure. Ordinary stalls use motion commands.

In longitudinal travel, the rover turns by differential wheel speed. For a tightly blocked front and rear, all six steering axes can index to 90° at 1.25 rad/s. The motor setpoint is zero until the steering error falls below 0.04 rad. For steering angle α, the rolling axis becomes (sin α, 0, cos α) in body coordinates and the scrub axis becomes (cos α, 0, −sin α). The same friction circle and offset impulses govern lateral travel. The encoders project displacement along yaw + α and use the gyro for heading while steered. This is an idealized common steering actuator. It has no modeled linkage interference.

## World generation and streaming

Each chunk is 32 × 32 m. Global lattice coordinates define shared 1 m triangle vertices. Noise, road distance fields and smoothly blended regional amplitudes produce the terrain. The central biome is selectable. Other regions depend on the seed. Biome materials, trail width, drag, snow banks, ice and obstacles change travel behavior. Large ridges are raised above a continuous mountain valley floor. Ice patches prefer flatter ground.

Generation uses coordinate hashing and a recorded recipe. A 2 m validation flood checks clearance, slope, connectivity and exits from the local centre component. Up to three bulk passes thin clutter when the score is below 0.64. If the score is still zero, the generator removes objects from the end of the placement sequence until the score reaches 0.64 or the list is empty. Steep terrain remains steep. Local checks cannot prove every future goal is reachable or every global region connected. The simulator validates its generated geometry privately. Planner imports of world, physics, terrain or simulation modules are covered by a boundary regression test.

At every region crossing the physical stream detaches old colliders and kinematic bodies, then brings the neighborhood back to nine chunks. The browser keeps a mesh per visible chunk, caches detail batches, reuses instanced buffers and discards evicted meshes. Distant mountains are decorative. Grass, windows, overhang details and wheel treads do not have independent collision shapes.

Events add validated temporary shapes, clear closures or move kinematic trucks, rocks and freight. They expire by time or distance. A guard avoids insertion inside the rover. The scheduled event selector has no reference to the navigation path. The operator's **Block route** control deliberately tests the current route at a safe offset. It calls the physical event manager only. The next scan and map update trigger the repair. Windblown particles and lighting are visual effects. Sensor range and rain friction use separate explicit multipliers.

## Sensor boundary and mapping

The observation interface contains the current pose, inertial and wheel data, contact onset, terrain underneath the body, sampled grade estimates and a finite scan. RGB and depth are rendered in the client and excluded from decisions.

| Signal | Model and use |
| --- | --- |
| LiDAR | 108 bumper-height Rapier ray queries over 360°. The first hit limits each ray. A gently rising surface ends the ray without marking a solid wall. The default range is 14 m. Seeded, bounded additive noise perturbs real ranges. Optional dropout removes beams and a sector. |
| IMU | Rigid-body angular velocity, roll and pitch, and finite differences of world velocity. Acceleration is kinematic and gravity compensated. |
| Wheel odometry | Differential wheel rotation supplies translation and a turn estimate. Encoder mode integrates it with a gyro blend. The default ideal pose simplifies localization. Encoder travel remains involved in stall detection. |
| Collision | New shell contact with a solid obstacle is counted and latched until the next packet. Ground suspension contacts are excluded. |
| Terrain | Surface coefficients and slope under the body plus downward probes along visible rays. This is an idealized local instrument. |
| Camera | 74° vertical field of view, RGB and optical-axis depth derived from a shared WebGL target. Sensor-view capture stores both the interpolation time and controller observation time. |

A sparse 1 m grid represents unknown cells by absence. Free beams carve traversable cells, endpoints mark occupied cells and terrain samples mark high risk. The current cell becomes explored. Multiple clear returns can remove stale hits. Occupied cells expire after 26 s, high-risk samples after 15 s, temporary blocks use shorter recovery-specific windows. A second pair of bit planes stores observed and visited membership outside the local map. Only the user can toggle the ground truth view.

## Navigation

1. Filter candidate frontier cells by sensed connectivity. A frontier is a known traversable cell with a cardinal unknown neighbor. The reachability flood produces no route.
2. Rank separated candidates by normalized unknown fraction in a four-cell neighborhood, travel distance, turning, local terrain risk, clearance, energy, visits and previous failures. The active profile supplies the weights.
3. Inflate sensed obstacles and reject diagonal corner cutting. The eight-connected graph uses mean endpoint traversal cost multiplied by step length. The start can be temporarily exempted so an existing near-wall pose is representable.
4. A* runs forward with an octile heuristic. D* Lite works backward, retaining g, one-step rhs, inconsistent nodes and the moving-start key modifier. A changed cell invalidates adjacent vertices as well, including diagonals. A goal change discards the old search. A new obstacle on a retained goal exercises actual incremental repair. See [Koenig and Likhachev, D* Lite](https://idm-lab.org/bib/abstracts/papers/aaai02b.pdf).
5. Track the first waypoint beyond the profile lookahead with heading control and lateral bias. Friction, turn angle, slope, remaining distance, stopping clearance and closing returns limit speed.
6. Detect insufficient movement, slip, prolonged spin, repeated motion with little new area, excessive repair requests, failed planning, timeouts, contacts, enclosed fans and sustained inversion. A blocked turn can be preceded by straight motion to clear a flank. Failed goals get temporary exclusion. Recovery success records measured translation or heading change and no fresh impact at maneuver completion. A later goal can still fail.

### Local and history-based frontier gain

Let D(k) be the 49 one-metre grid positions at Euclidean distance at most 4 m from a candidate k. Let W be the working map and H the retained set of previously observed cells. The default Local numerator is the number of cells in D(k) outside W. History counts only cells in D(k) outside both W and H. In either case the controller divides by 49 and applies the same profile weight. Reachability, graph costs, the other score terms, the goal timeout and recovery are identical.

[Grid.wasObserved](src/mapping/grid.ts) reads the observation plane of a 32 × 32 tile without allocating a tile. Historical membership cannot add a traversable edge to the graph. Candidates with zero estimated gain remain eligible because revisiting familiar terrain can lead to another frontier. The update changes future choices and preserves a committed goal. Old snapshots without the option load with Local scoring.

The expanded history map requests a 13 × 13 tile crop from the worker. The UI decodes separate bit planes for observed cells and rover-centre visits. It redraws the bitmap when a new map packet arrives. Display selection and scoring are independent. The on-screen disk is recomputed at viewing time. The [comparison script](scripts/frontier-study.ts) measures the disk at the instant of target selection.

### Repeated failures

The [exit selector](src/navigation/escape.ts) tries a scan-based exit on two of every three attempts after six consecutive failures without a frontier arrival. For 36 headings, project measured returns into a 2.24 m corridor. Reject missing sectors, short corridors and cells without sufficient observed clearance. Score up to eight metres of usable reach with penalties for grade, visits, past failures and required rotation. The selected endpoint is relative to the estimated pose. The forward driver brakes against live returns and abandons the maneuver on impact or after eight seconds.

If the estimated position stays within 1.8 m of an anchor for over 45 s, a rear exit can be approached in reverse for up to ten seconds. An onset of contact during the first three seconds can be tolerated within one metre of the starting point. If both ends are within 1.86 m of obstacles, eight failures have accumulated and no regular exit was selected, the controller can use transverse steering. It requires a sensed side sector with at least seven beams and over 2.2 m of clear central reach. Speed is capped at 1.15 m/s. Stop after 3.8 m, 7.5 s, reduced sensing or insufficient clearance. Corners can still brush walls. Neither recovery method can see obstacle identities or inject a new position. A goal arrival clears the failure streak.

The chase camera checks the rendered canopy envelope separately from trunk collision dimensions. If a branch or wall would cover the chassis, the arm shortens and rises. This view adjustment has no effect on the RGB-D camera. The failure viewer reconstructs local terrain from seed and integer vertices and reads captured shapes with the same [hull dimensions](src/world/hull.ts) as the physics backend. Orbit and scrubbing use a separate renderer with no live simulator connection. Samples store position and heading, with full attitude at the terminal pose. Wheel spin, suspension and dynamic actor trajectories are unavailable for intermediate frames.

The [separate recorder](src/experiments/recovery.ts) checks displacement and new observations 30 seconds after each attempt. This metric cannot feed a control command. It quantifies how often a maneuver is followed by useful exploration. Multiple nearby events may have overlapping follow-up windows. Use the headless `--pivot-only` switch to disable exit selection in a controlled comparison.

## Replacing algorithms

For a local controller, implement [MotionPolicy](src/robot/policy.ts). The fourth Simulation constructor argument injects it. The simulator passes a structured copy of only the observation, belief waypoints, selected profile and default suggestion. It checks finite outputs and applies speed and yaw limits. The supervisor retains emergency recovery. The optional policy must be supplied again after loading a checkpoint.

```ts
import { initPhysics } from "./src/physics/engine"
import { Simulation } from "./src/simulation/simulation"
import { precisionPolicy } from "./src/robot/precision"

await initPhysics()
const sim = new Simulation({ seed: 42, learning: false }, undefined, undefined, precisionPolicy)
try {
  sim.run(60)
  console.log(sim.metrics)
} finally {
  sim.close()
}
```

The example [precision policy](src/robot/precision.ts) reacts to side clearance. For a separate Python process, the serializable input and command types are the transport boundary. A future asynchronous adapter needs timestamps, a deadline and a safe stop for stale predictions. No remote inference or Python runtime is required today.

To change global search, implement a planner returning [Plan](src/navigation/planners.ts) from the sensed Costs graph, start, goal and changed keys. Wire it into the planner dispatch and switch invalidation in [Pilot](src/navigation/pilot.ts). Add a planner name and corresponding statistics, selectors and tests. Compare reachability and route cost under changes before any speed claims.

## Persistence and resource limits

IndexedDB keeps separate auto and manual checkpoints. The worker saves on pause, on page hiding when possible, and approximately every 15 wall seconds while active. Normal reload restores state. Query-based isolated demos skip automatic saving. Snapshot version 1 includes the body state, wheel history, grid, explicit recipe cache, obstacles, motion history, policy table, current goal and pending recovery. Rapier contact manifolds, solver caches and search queue internals are rebuilt. Recorded trajectory playback is the evidence for an actual failure. A cold reconstruction may diverge.

| In-memory structure | Limit or policy |
| --- | --- |
| Local belief | At 10,500 cells evict cells farther than 44 m |
| Observation masks | 4,096 bit-packed tiles |
| Generated recipes | 8,192 retained entries |
| Log and trajectories | 160 events, 720 samples per trace |
| Failures and case geometry | 240 summary records, 24 detailed replays |
| Policy and curriculum | 500 recent updates, 1,000 recent adjustments, 96 recipe templates |
| Time series | At 1,024 points halve the samples and double the interval |

A retained tile remains countable across local evictions. Very old regions beyond the archive limit can be counted again. Revisited chunks beyond the recipe cache may receive another curriculum sample. The streamed world is practically open-ended, subject to finite coordinate precision and these memory limits. Headless JSONL histories grow on disk. Use an output directory with adequate free space.

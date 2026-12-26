# EvoTerra operator guide

For instruction following on the live vehicle, open **VLN Drive** in the simulation header or [launch a new preview](../Start-VLN-World.cmd). The [world guide](WORLD.md) covers room, terrain and changing-world trials, sensor selection, cumulative success and replay. For fixed depot tasks, open **VLN Lab** or start [the lab directly](../Start-VLN-Lab.cmd). The [lab guide](VLN.md) describes matched comparisons and the shared controller folder. The controls below apply to the exploration console.

[Quick start](../README.md) · [Research protocol](../RESEARCH.md) · [Validation](VALIDATION.md)

For the prebuilt edition, follow [the offline guide](OFFLINE.md). Its default port is 5174. The developer URLs below use port 5173.

## A first drive

Use Node 24 with npm and a WebGL 2 browser. Run the following commands from the directory containing `package.json`.

```sh
npm install
npm run dev
```

Open the loopback URL printed by Vite. On Windows PowerShell use `npm.cmd` if PowerShell blocks the npm script wrapper. Loading the page starts the physics worker and the rover automatically selects a frontier. A normal visit restores the latest auto checkpoint when available. Press Resume if the last state was paused. A fresh demo can run alongside a saved experiment.

| URL on the default port | Behavior |
| --- | --- |
| [Normal session](http://127.0.0.1:5173/) | Autosave and automatic restore on this browser origin |
| [Isolated drive](http://127.0.0.1:5173/?fresh&seed=42) | New world with seed 42 and no autosave |
| [Paused drive](http://127.0.0.1:5173/?fresh&seed=42&pause) | Stop after the initial 0.1 s scan |
| [Warehouse](http://127.0.0.1:5173/?fresh&seed=42&biome=Warehouse) | Begin among racks with different surface properties |
| [Controlled passage](http://127.0.0.1:5173/?case=passage&pause) | First scan of trial five after four measured dead ends. Resume to see the rover reverse. |

A seed controls the base world. Reproducing a drive also requires its biome, other settings, algorithm, initial experience and operator interventions. Additional chunks depend on motion and the failure history. Reserved evaluation seeds disable learning and automatic event scheduling.

## Console

| Control | Action |
| --- | --- |
| Space, play button | Pause or resume |
| Step button while paused | Advance by one sensor interval, six 1/60 s physics steps |
| 0.5×, 1×, 2×, 5×, 10× | Request a simulation rate. Compare the simulation clock with wall time to check achieved speed. |
| 1–6 | Follow, First person, Satellite, Free, Cinematic, Sensors |
| Free camera | Drag to orbit, right-drag to pan, wheel to zoom |
| H | Toggle an unobstructed view |
| Escape | Close an overlay and restore the interface |
| Route icon | Toggle 3D navigation guides |
| Planner | Switch between A* and D* Lite for the current drive |
| Local map | Expand, zoom, collapse or inspect History and the observer-only Ground truth view |
| Event log | Expand for recent history, restore or hide |

Click the 3D viewport before using keyboard shortcuts if a form control has focus. The dashboard and settings do not pause the worker. Pause before inspecting a particular instant. On compact displays some side panels are hidden. Settings still provides planner selection, events and checkpoint controls.

The belief map is centered on the current localization estimate. Teal cells mark frontiers, pale cells indicate detected obstacles, amber marks risky ground, red marks temporary blocks and crosses mark failures. The blue line is the recent estimated trajectory. The dashed lime line and ring show the selected route and frontier. Ground truth displays the nearby physical obstacles and true track for inspection. Under encoder drift a plan expressed in estimated coordinates can disagree with true positions.

### Reproduce a route closure

1. Open the [paused seed 42 drive](http://127.0.0.1:5173/?fresh&seed=42&pause). Keep D* Lite selected.
2. Press **Advance 0.1 s** seven times to reach 0.8 s. The event log clock rounds down to whole seconds.
3. Click **Block route**. At this instant the event system inserts a physical barrier. The existing belief and route still describe the last scan.
4. Advance once. At 0.9 s the new returns cause a repair. Inspect **Alternative route found** in the log and the bend on the belief map.
5. Resume. The recorded fixture reaches the original target near 10 s without a collision. To repeat the check without a browser use `npm run probes`.

The block control requires a safe location on the current path farther than 5 m away. A short path or a nearby obstacle can prevent insertion. For physical events elsewhere use **Simulation settings → World event → Apply event**. A scheduled change can supersede a manual weather setting.

### Inspect coverage and compare the two scoring rules

1. Expand **Local map** and choose **History**. Dark teal marks past observations. Light teal marks cells visited by the estimated rover centre. The recent track is blue. The orange 4 m circle surrounds the current target. The readout compares unseen cells with gaps in the working map at the time of viewing. The robot can already have sensed some of those cells since it chose the target.
2. Open **Simulation settings → Check map history when choosing frontiers** to change the next goal score. The new value is logged and stored in the snapshot. Looking at the history map on its own leaves the controller unchanged.
3. Open **Experiments → Frontiers** to compare the recorded paired drives. Choose a scene, select a metric and move the slider. The two series share the same vertical scale. Samples are 10 simulation seconds apart. The table shows full-run outcomes. **Paired CSV** downloads both traces. The bottom export bar always refers to your current live run.

Start an [isolated history drive](http://127.0.0.1:5173/?fresh&seed=66503&biome=Desert&gain=archive&map=history) for interactive use. Its normal learning and world settings differ from the controlled study. For the exact paired experiment use `npm run frontiers:study`.

To inspect the desert stall at 23:25:00, open [Local](http://127.0.0.1:5173/?case=desert&gain=local&pause&map=history) or [History](http://127.0.0.1:5173/?case=desert&gain=archive&pause&map=history) and press Resume. Each starts from the same snapshot, with a current target already in progress. A reconstructed run can differ from its uninterrupted source. The **Recorded stall** option under **Frontiers** plots the two restored branches. Run them independently without the browser using the following commands.

```sh
npm run simulate -- --resume experiments/evidence/desert.json.gz --gain local --duration 900 --interval 60
npm run simulate -- --resume experiments/evidence/desert.json.gz --gain archive --duration 900 --interval 60
```

The export reports lifetime counters. Subtract the initial totals of 639,690 m², 111,307.3388596503 m, 4,078 arrivals and 2,152 contacts to compare only these 900 seconds. `npm run frontiers:study -- --desert` computes these differences automatically.

## Settings and experiment modes

Graphics, planner, weather and sector dropout apply immediately. New environment options are staged until **Reset environment**. Choose the starting biome, signed integer seed, pose source, sensor range, noise, initial difficulty, event schedule and relative curriculum weights. A zero total weight is invalid.

| Mode | Future environments | Robot |
| --- | --- | --- |
| A | Fixed distribution | Balanced driving profile |
| B | Adaptive | Balanced driving profile |
| C | Fixed distribution | Online profile selection |
| D | Adaptive | Online profile selection |

For controlled research, use the benchmark command. The interactive controls permit interventions that invalidate paired comparisons. The **Carry learned policy and course** option transfers the two learning tables into a new environment. Leave it unchecked for an independent run. **Reset learning memory** asks for a second click. It keeps the map, physical state and recorded failures. Existing geometry remains as generated.

Medium is the default. High increases pixel density, shadows and vegetation. Low reduces details and targets 30 frames per second. Research omits expensive details and targets five rendered frames per second while physics runs independently. Frame counters measure display updates and do not measure the control frequency.

## Save, restore and export

The normal browser session saves to IndexedDB about every 15 wall seconds and on pause. Hiding the tab requests a save on a best-effort basis. **Simulation settings → Save** writes a separate manual slot. Wait for confirmation before closing. **Load** restores this slot. An isolated URL skips automatic writes. Manual saves are shared by tabs on the same origin. Using a different port, profile, hostname or private window can expose a different storage area.

Open **Experiments** to inspect live history and download files.

| Control | File content |
| --- | --- |
| Series CSV | Time, observed and visited area, travel, energy, success, contact rate, level and reward. Before the first scheduled sample it contains a current metric row. |
| Report JSON | Current metrics, rolling failure memory, policy, course, samples, configuration and log |
| Config | A portable configuration. Import stages settings and requires Reset environment. |
| Failures CSV | Up to 240 recent failures, including sensor summaries, trajectories and recovery observations |
| Snapshot | Physical state, map, goal, active changes, learning state, statistics and recent cases. Import restores the run. |

Use **Simulation settings → Import JSON** with a snapshot, a config or a report. A report supplies its configuration only. An invalid file produces an error. Keep a snapshot before replacing any valuable session. Cross-runtime continuation can diverge because internal physics and planner caches are rebuilt.

The **Failures** tab combines aggregate counts, a position heat map and a selector for the last 24 captured cases. Use replay, pause and the time slider to inspect recorded motion. Moving obstacles are frozen at the incident. The immediate result assesses maneuver completion. A second field measures displacement and new observations 30 simulated seconds later. A short run can finish before that value is available.

**Curriculum** shows exposures, challenge shares and up to 1,000 recent adjustments. Later F/N counts failures and scored exposures in that category after an adjustment. **Policy** shows the active parameters and up to 500 updates. **Planners** describes the current session, including both algorithms if switched. **Benchmark** shows the shipped paired measurements independently of the live drive. Select a metric and a mode to show per-seed values. Use **Load results** with a new benchmark's `results.json`. This checks the split, geometry signatures, budgets and recorded freeze flags. It cannot establish external file provenance.

### Inspect the narrow-passage response

Open the [controlled fifth start](http://127.0.0.1:5173/?case=passage&pause). The rover has scanned the enclosure and selected a recovery. Press **Resume** to watch it back away. Open **Experiments → Curriculum** to inspect the five live history rows. The earlier drives have separate seeds and independent time axes. Each scene begins with a new map.

**Experiments → Passages** displays the recorded controlled study even when another drive is running. Use **Fixed** or **Adaptive**, then select one of the five seed bars to inspect the true gap, LiDAR estimate, reverse displacement and sampling share. Move the slider to compare the same chunk across unmodified and enclosed starts. **Trial data** exports the two recorded branches. The footer exports the current live run. See [the geometry check](../RESEARCH.md#does-a-targeted-draw-produce-a-narrow-passage) for eligibility and limits.

### Inspect a recorded stall

The **3D hulls** button in **Failures** or **Archive** opens the geometry at the incident. Drag to orbit, use the wheel to zoom and scrub the path in recorded time. Cyan outlines show fixed shapes, amber ones show moving actors frozen at failure, and the orange ring marks the incident. The historical path carries position and heading with full chassis attitude only at the end. **Map** returns to the plan view.

For full physical continuation, open **Settings → Recorded stalls**. The [log trap](http://127.0.0.1:5173/?case=forest&pause) starts at 03:40:00 and the [boulder trap](http://127.0.0.1:5173/?case=rocks&pause) at 17:40:00 of their respective drives. Press **Resume**. These separate tabs have autosave disabled. Earlier counters and learned state come from the captured runs. The live physics and planner continue from restored state with rebuilt caches. For paired measurements from the same state run `npm run recovery:cases`.

### Capture an RGB-D observation

Choose **Sensors → Save RGB-D**. The JSON file contains a PNG data URL, a 512 × 288 row-major optical-axis depth array in millimetres, the field of view, camera-to-world matrix, packet time and interpolated image time. Zero depth means invalid or beyond 30 m. The upper-left pixel is the origin. Camera coordinates follow Three.js with +X right, +Y up and −Z forward. To unproject pixel (u,v), use pixel centers and the following equations.

```text
d = axialDepthMm[v * width + u] / 1000
f = height / (2 * tan(verticalFovDegrees * pi / 360))
X = (u + 0.5 - width / 2) * d / f
Y = -(v + 0.5 - height / 2) * d / f
Z = -d
```

Skip zero values. Multiply the homogeneous point by the column-major camera-to-world matrix for a simulator-frame sample. The exported observation also includes LiDAR, inertial, odometry and terrain channels. Camera poses are privileged reporting data. The robot uses no camera-derived navigation. Pause and advance one control step for a synchronized inspection.

Choose **PLY** for a binary little-endian colored point cloud at the current view. The file contains one vertex per valid pixel in simulator world coordinates. Each record stores XYZ in metres as three float32 values and sRGB as three bytes. Y points up. Pause before taking both exports so they refer to the same physical instant. [The browser test](../scripts/depth-check.ts) measures projection residuals on a known flat warehouse floor.

## Unattended Node runs

Use a terminal independent of the Vite server. Browser tabs may be throttled or suspended. Keep the machine awake and connected to power. The Node process does not override system sleep or guarantee survival after shutdown.

```sh
npm run simulate -- --seed 42 --duration 3600
npm run simulate -- --seed 31415 --duration 86400 --interval 300 --quiet
npm run simulate -- --seed 42 --duration 3660 --pace 2 --interval 30 --out experiments/runs/paced-example
npm run health -- experiments/runs/paced-example
npm run verify:run -- experiments/runs/paced-example
npm run simulate -- --resume experiments/runs/paced-example/checkpoint.json --duration 600
npm run simulate -- --resume experiments/evidence/forest.json.gz --duration 120
npm run simulate -- --resume experiments/evidence/passage.json.gz --duration 42
```

Run one command at a time. Duration is in additional **simulation seconds**, including for a resume. A resumed snapshot supplies its own configuration. A requested 86,400 seconds at default pace is one simulated day. Use `--pace 1` for nominal real time. An output directory must be empty. Omitting `--out` creates a new timestamped path under `experiments/runs`. On normal shutdown the CLI prints that path. Ctrl+C requests a checkpoint and final report where the host delivers SIGINT. After an abrupt exit use the most recent complete checkpoint.

| Flag | Values or default |
| --- | --- |
| `--seed` | Integer, default 42 |
| `--duration` | 3,600 by default, rounded to 0.1 s |
| `--pace` | 0 for uncapped, positive values limit the target ratio of simulation to wall time |
| `--interval` | Health and checkpoint period in simulated seconds, default 30, minimum 1 |
| `--mode` | A, B, C or D. Default D |
| `--planner` | dstar or astar. Default dstar |
| `--gain` | `local` or `archive` for future frontier scores. A new run defaults to local. An explicit value also overrides this field on resume. |
| `--biome` | Grassland, Forest, Desert, Mountains, Urban, Warehouse, Ruins or Snow |
| `--encoders` | Use odometry with drift instead of ideal localization |
| `--pivot-only` | Disable the repeated-failure exit search. Regular reversal and pivot recovery still operate. |
| `--resume` | Path to a JSON checkpoint or exported snapshot. Gzipped JSON is also accepted. |
| `--out` | A new or empty directory |
| `--quiet` | Suppress intermediate terminal samples. Files are still written. |

Every run writes `config.json`, `health.jsonl`, `checkpoint.json`, `result.json`, `series.csv` and `metrics.csv` on successful completion. With relevant activity, additional event journals are written.

- `policy.jsonl` contains the decision, experience and reward of each update.
- `curriculum.jsonl` streams exposures and cumulative counts at each change. At shutdown `evolution.jsonl` joins those counts with all later matching exposures in this run segment.
- `failures.jsonl` contains incident geometry, motion history and outcomes. Rows normally flush after the 30 s follow-up. At shutdown remaining rows are included with their current status. When joining resume segments, prefer the latest record for a repeated failure ID. An interrupted tail can lack follow-up.

JSONL files grow on disk. For resource monitoring, compare the early and late medians printed by the health command, inspect the time series and check active body, collider, heap and archive counts together. The longest consecutive samples with unchanged area or goals are a lower bound on stagnation. `verify:run` reads a completed run, checks its clock and bounds, compares the final checkpoint, counters, metrics and learned state, and reconciles the records in each journal. An optional second argument writes a new audit JSON file.

Resumed reports include `resumeCounters` for the loaded state, even for a pre-scan start at time zero. The auditor subtracts earlier trials and completed exposures, then accounts for reopened incidents awaiting follow-up. Current exports can therefore be checked per segment. Earlier nonzero continuations without these counters carry `exactJournalCounts: false` in the audit.

To review the complete run beyond browser history limits, choose **Experiments → Archive → Open journal**. Load `evolution.jsonl`, `policy.jsonl` or `failures.jsonl`. Move the record slider or use the previous and next buttons. The viewer indexes local byte offsets and decodes one record at a time. It leaves the live drive untouched. Try the [150-second example files](../experiments/evidence/sample/) from seed 42.

## Run the paired study

```sh
npm run benchmark
```

The command performs 24 training runs and 32 held-out runs. It writes `results.csv` and `results.json` under a new `experiments/runs/benchmark-*` directory. The optional `--train` and `--duration` arguments change the per-episode simulation budgets. Keep both budgets equal across configurations. Inspect [RESEARCH.md](../RESEARCH.md) before making claims about improvement.

## Troubleshooting

- **Page stays blank.** Use a local HTTP server, current Chrome or Edge and WebGL 2. Opening `dist/index.html` as a file skips module and worker serving.
- **Slow device.** Start with Low or Research graphics. For numerical runs use the CLI. Decreasing the display rate leaves the physics time step unchanged.
- **No new area.** Inspect the failure map and escape history. Movement alone can be wheel slip or repeated travel. Resume from a saved case for a controlled investigation.
- **Storage unavailable.** Check browser site storage and permissions. Save a Snapshot file if IndexedDB is unavailable.
- **Browser test cannot locate Chrome.** Use the setup in [CONTRIBUTING.md](../CONTRIBUTING.md). Runtime operation does not require Playwright's downloaded browser.

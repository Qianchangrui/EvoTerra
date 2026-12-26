# EvoTerra

**[▶ Try the live demo](https://qianchangrui.github.io/EvoTerra/?lang=en) · [▶ 中文在线试玩](https://qianchangrui.github.io/EvoTerra/?lang=zh)**　No installation required · 打开网页就能开车

EvoTerra is a 3D vision-language navigation (VLN) simulator. Tell the six-wheel rover **“Find the blue sign and stop in its circle.”** Watch the onboard camera as it steers, or take the wheel with WASD or the on-screen arrows.

[![EvoTerra’s six-wheel rover follows one instruction and stops inside the blue circle. Open the interactive demo.](docs/blue-sign.gif)](https://qianchangrui.github.io/EvoTerra/)

*Recorded in the browser on grassland, seed 42, with playback sped up. The rover traveled 11.7 m in 8.0 simulated seconds with zero contacts. It stopped 1.17 m from the center, inside the 1.65 m goal radius.*

**试一句话**　打开[中文版](https://qianchangrui.github.io/EvoTerra/?lang=zh)，点击「发送指令并出发」。小车会根据“帮我找到蓝色板子，在它前面的圈里停下。”自主驾驶。点「深度」可看车载相机的深度图，结束后点「导出报告」查看路线和评分。

**Try another run**　Choose a green or orange sign, or use **Pick a point** to click open ground. Download **Report** for an offline route plot, CSV and JSON. [How to drive and read the scores · 操作与指标](docs/PLAY.md)

The full local application adds **VLN Drive** for your own policies, **VLN Lab** for controlled comparisons and **Open World** for exploration on changing terrain.

**[What should EvoTerra add next? Comment here](https://github.com/Qianchangrui/EvoTerra/issues/1)** Tell us what you want the rover to do. A single example instruction is welcome.

**[你希望下一版加入什么功能？点这里留言](https://github.com/Qianchangrui/EvoTerra/issues/1)** 可以写一句你想让小车执行的指令，或说说你还想测试哪些场景、传感器和指标。

[提交反馈 · Open an issue](https://github.com/Qianchangrui/EvoTerra/issues/new/choose)　故障反馈 / VLN 算法接入 / 仿真场景 / 新功能

[参与贡献 · Contribute](CONTRIBUTING.md) · [行为准则 · Code of conduct](CODE_OF_CONDUCT.md) · [安全政策 · Security policy](SECURITY.md)

**[连续世界使用指南](docs/CONTINUOUS.md) · [复制导航指令和开发提示词](docs/EVOTERRA_PROMPT.md)**　Windows 双击 [Start-Continuous.cmd](Start-Continuous.cmd)，选择「蓝色板子」，发送“帮我找到蓝色板子，在它前面的圈里停下。”停车后换目标继续。也可以鼠标点地、导入带大权重的模型文件夹、导出 HTML、CSV 和 JSON。

[Watch the 78-second demo](docs/media/drive.webm) · [VLN Drive](docs/WORLD.md) · [VLN Lab](docs/VLN.md) · [Architecture](ARCHITECTURE.md) · [Research protocol](RESEARCH.md) · [Validation evidence](docs/VALIDATION.md) · [Operator guide](docs/USAGE.md)

## Quick start

Use Node.js 24 LTS, npm and a WebGL 2 browser. Autonomous exploration runs locally without an account, paid service, Python installation or cloud GPU. Python navigation policies need their own interpreter. If you already downloaded the project, open the directory containing `package.json` and start at `npm ci`.

```sh
git clone https://github.com/Qianchangrui/EvoTerra.git
cd EvoTerra
npm ci
npm run dev
```

Open [http://127.0.0.1:5173/](http://127.0.0.1:5173/) or the URL printed by Vite. Exploration starts automatically. A previous session can resume in its saved paused state. For an isolated, reproducible start use [seed 42](http://127.0.0.1:5173/?fresh&seed=42). Isolated runs skip autosave.

The top bar highlights the active mode in green. [VLN Lab](http://127.0.0.1:5173/?vln&lang=zh) compares algorithms in a separate tab. Choose **VLN Drive** from [Open World (开放世界探索)](http://127.0.0.1:5173/?lang=zh) to test an instruction from the current rover position. After the drive finishes or you cancel it, choose **Open World** in the same bar to resume the original exploration.

On Windows, double-click [Start-EvoTerra.cmd](Start-EvoTerra.cmd) to install missing local dependencies and open the console. Keep its terminal open. In PowerShell, use `npm.cmd` in place of `npm` if script execution is restricted. For a lockfile-exact installation in a clean checkout use `npm ci`.

### Drive continuously from one instruction to the next

Choose **Open World → Continuous world**, or [start a fresh session on seed 42](http://127.0.0.1:5173/?continuous&lang=en&seed=42&biome=Grassland). Try **Station RGB-D** with a blue sign. After STOP, pick a green sign and send a new sentence from the same pose. In VLN Drive, click a colored map marker to change the target. A completed upright drive also offers a handoff from its finish.

For a ground destination, choose **Prompt + odometry**, press **Pick point**, then click terrain or the local map. The evaluator turns the route into one editable instruction. The policy never receives the map, absolute pose or reference. **Export report** downloads a ZIP with an offline trajectory report, CSV and JSON. Export before reloading the page.

All three modes share the [local policy folder](algorithms/vln/README.md). For large weights, import the uncompressed folder with a trusted `agent.py` or `agent.mjs` entry. Large transfers use 8 MiB parts on loopback, with limits of 32 GiB per asset and 64 GiB per package. Executing a model requires its own runtime, memory and dependencies. Check or run the selected entry explicitly.

**Offline viewing.** After a build, [Start-Offline.cmd](Start-Offline.cmd) serves the compiled app on loopback using only Node.js. The [offline guide](docs/OFFLINE.md) also covers the portable edition. Browser storage is separate on different ports.

| Command | Purpose |
| --- | --- |
| `npm run check` | TypeScript validation |
| `npm test` | Physics, generation, planning, learning, isolation and persistence tests |
| `npm run build` | Type-check and create the production site in `dist/` |
| `npm run preview` | Serve that build on loopback |
| `npm run offline` | Serve a completed build on loopback using only Node.js |
| `npm run test:offline` | Check local requests, alternate port selection, the worker and the four starts in Chrome |
| `npm run test:browser` | Exercise the built site using Playwright with locally installed Chrome |
| `npm run vln:continuous` | Open a fresh continuous session in Chinese |
| `npm run test:continuous-browser` | Verify transfers, scene and map clicks, Drive handoff, successive prompts and offline reports |
| `npm run simulate -- --seed 42 --duration 3600` | Run one simulated hour without a browser |
| `npm run benchmark` | Train separately, freeze and compare four configurations on four reserved seeds for each planner |
| `npm run probes` | Repeat the roadblock, static crate, narrow corridor and persistence fixtures |
| `npm run braking` | Compare stopping distance at three speeds and four traction levels |
| `npm run passages:study` | Check the realized narrow geometry at 2,496 additional locations per condition |
| `npm run capacity` | Exercise eviction and collider disposal over 9,609 generated chunks |
| `npm run recovery:study` | Compare two recovery mechanisms on eight paired development scenes |
| `npm run frontiers:study` | Compare local and history-based target scoring on eight more paired development scenes |
| `npm run frontiers:study -- --desert` | Resume one recorded desert traversal for 900 simulated seconds under each rule |
| `npm run verify:day` | Re-run the full day, record both estimates of information gain and check against the original 288 health readings |
| `npm run recovery:cases` | Re-run both controllers from identical captured stall checkpoints |
| `npm run verify:evidence` | Check the shipped traces, tables, repeated measurements, links and media |
| `npm run verify:clock` | Replay seed 42 headlessly and compare measurements at each reported Chrome and 1× Node control tick |
| `npm run verify:run -- path/to/run` | Reconcile a completed headless run with its snapshot and journals |
| `npm run verify:geometry -- path/to/run` | Regenerate the retained static scene and hash the meshes, obstacles and recipe records |
| `npm run soak:browser -- --duration 1805` | Monitor a built site in Chrome for 1,805 wall seconds |

## Drive the rover with one instruction

Open [Start-VLN-World.cmd](Start-VLN-World.cmd) on Windows or choose **VLN Drive** from the live console to start at the current rover position. [Try a new world](http://127.0.0.1:5173/?drive&seed=42) or [inspect a recorded missed stop](http://127.0.0.1:5173/?drive&seed=42&review=example). The [interactive 24-trial report](public/assets/world-report.html) opens directly from disk.

1. Copy a trusted [Python](examples/vln/rover.py) or [JavaScript](examples/vln/field.mjs) controller into [algorithms/vln](algorithms/vln/). Choose **Refresh algorithms**, select B and click **Check B**. A is an optional comparison. The same entry is available in Lab.
2. Choose **Room**, **World** or **Changing**. The default **Find an object** prompt gives the rover one goal, such as “Find the blue sign.” Select **Start with signs out of view** to require a search. **Say where to park** adds the stopping rule to the sentence. Use **Follow directions** for controllers such as **Prompt + odometry** that need turn angles and distances. The evaluator keeps replanning privately.
3. Open the route map and scrub through the actual inputs. Download a single recording or an entire batch with actions, frames, reference paths, measurements and a standalone HTML report. [Read the protocol and controller contract](docs/WORLD.md).

For a Windows smoke test, drag a trusted registered policy from the shared folder onto [Run-VLN-World.cmd](Run-VLN-World.cmd). It runs one comparison per scenario, verifies a combined ZIP and opens the report.

Try [blue sign search in Chinese](http://127.0.0.1:5173/?drive&lang=zh&seed=42&biome=Grassland&prompt=goal&far&search&agent=field) with the built-in RGB-D controller. The optional [CoW-Search adapter](examples/vln/cow/README.md) uses a learned visual localizer and a rover-specific controller. It requires a separate installation. **Test all three scenarios** starts a combined evaluation. **Until stopped** runs successive tasks.

```sh
npm run world -- --list
npm run world -- --agent field --baseline odometry --scenario world --prompt goal --search --far --steps 160 --rounds 1 --seed 42 --lang zh --bundle
npm run world -- --agent field --baseline odometry --scenario all --rounds 8 --cycle --cycle-goals --steps 64 --lang zh
npm run verify:world-evidence
```

In the [recorded example](experiments/evidence/world/README.md), **Station RGB-D** succeeded on 22 of 24 simulated tasks and **Prompt + odometry** on 15. The former had 11 contact onsets and the latter six. They used different inputs. Both failures for the camera policy occurred in the changing scene. This exercise checks integration and illustrates failure diagnosis. It supplies no performance estimate for a new model or a physical vehicle.

The [longer changing-world run](public/assets/world-100.html) extends the same eight changing tasks to 100. The camera controller entered 77 targets and successfully stopped at 71. It had 91 direct handoffs and eight recorded restarts. In **History**, open the series, use **Failures only** and select the longest consecutive failure group. Compare the [first blocked plan in trial 47](docs/world/blocked.png) with the missed stop in trial 51. [Trial data and interpretation](experiments/evidence/world/README.md#continuous-run).

![Three-scenario policy evaluation and an actual final rover position](docs/world/results.png)

## Compare policies in the depot

**VLN Lab** gives two controllers the same English instructions, starting state and action limits. Each controller receives the channels it requests. The six-wheel robot moves under physics. Inspect the two paths, stop errors, route constraints, collision onsets and decision times. Download an HTML interpretation, CSVs, a replay and input traces with recorded actions.

1. Save a trusted `.py` or `.mjs` entry in [algorithms/vln](algorithms/vln/). A model folder can contain its own `agent.py` or `agent.mjs` and weights. Start from [the Python template](examples/vln/template.py) or [a complete policy](examples/vln/agent.py).
2. Run `npm run vln:lab` or double-click [Start-VLN-Lab.cmd](Start-VLN-Lab.cmd) for the Chinese interface. Choose B, test one step and select A. Start with six quick commands. On Windows you can also drop a policy onto [Run-VLN.cmd](Run-VLN.cmd).
3. Use [the adapter and metrics guide](docs/VLN.md) to troubleshoot failures. A checkpoint requires its inference adapter and model dependencies. The local runner executes code with your account's permissions.

On the [recorded 24-command comparison](experiments/evidence/vln/evaluation-report.html), both examples parked correctly on all 24 commands. Only 20 routes from the direct controller met the full instruction. The gate-aware example completed 24. [Changing six instructions to spatial descriptions](experiments/evidence/vln/wording-report.html) reduced the latter's success from 6/6 to 1/6. These are hand-written examples in a small synthetic depot. [Explore the raw records](experiments/evidence/vln/README.md).

![Replay of a missed instruction on the same destination with two phrasings](docs/vln/wording-zh.png)

## Demo

1. Open [a new drive](http://127.0.0.1:5173/?fresh&seed=42&pause). Press **Advance 0.1 s** seven times. The worker has already taken its first scan.
2. Select **Block route**, then advance once. Check the event log and belief map. The test injects only a physical barrier. The onboard planner must infer that the route changed.
3. Press **Resume**. The rover should pass the barrier and reach the original frontier. Try **Sensors** to compare the forward RGB image, depth and 360° scan.
4. Open **Experiments** to inspect goal outcomes, replay failure trajectories, compare planner activity, and inspect the course and policy histories.

The [recording](docs/media/drive.webm) is real browser footage. It switches playback rates in the console, shows the physical response, opens the curriculum and policy tables, compares narrow-passage and frontier outcomes, shows the retained desert map and resumes a forest checkpoint. Re-record with `npm run demo` after installing Playwright's optional FFmpeg tool.

**Watch the curriculum respond.** Open the [fifth enclosure](http://127.0.0.1:5173/?case=passage&pause). The first live scan detects a dead end. Press **Resume** to see the rover reverse. **Experiments → Curriculum** shows the five adjustments. **Experiments → Passages** compares recorded controls and physical layouts at the same 312 locations.

**Try a real failure.** Open the [log trap](http://127.0.0.1:5173/?case=forest&pause) and press **Resume**. The rover initially cannot pivot. Watch all six wheels steer sideways to leave the slot. Compare it with the [boulder trap](http://127.0.0.1:5173/?case=rocks&pause). Both begin with recorded physics, sensor, mapping and policy state. They run the live controller with autosave disabled.

## Key features

- **Mechanical six-wheel rover** with a Rapier rigid chassis, suspension rays, friction-limited drive, braking, wheel slip and collisions.
- **Continuous world** with a deterministic seed, nine active chunks, blended elevation, generated roads and eight starting biomes. Temporary blockages, debris, traffic, fog and rain change traversal or observation.
- **Sensor-driven exploration** with sparse occupancy mapping, failure memory, frontier scoring, A* and independent incremental D* Lite repair.
- **Two adaptation mechanisms** for selecting future challenges and adjusting vehicle behavior. Both can be disabled.
- **Research console** with six camera modes, map diagnostics, replay, linked time series, CSV/JSON export, RGB-D samples, colored PLY point clouds and IndexedDB checkpoints.
- **Headless execution** with a fixed physics step, periodic health traces and resumable state. Use Node for unattended experiments. Browsers may throttle background tabs.

## Screenshots

![VLN Lab, VLN Drive and Open World in the EvoTerra navigation bar above a grassland simulation](docs/evoterra-overview.png)

| Road closure and replanning | RGB, depth and LiDAR |
| --- | --- |
| ![Roadblock on the previous route](docs/media/detour.png) | ![Live sensor panels](docs/media/sensors.png) |
| **Experiment dashboard** | **Recorded failure trajectory** |
| ![Metric curves](docs/media/experiments.png) | ![Failure replay and heat map](docs/media/cases.png) |
| **Recorded collision geometry** | **Live transverse recovery** |
| ![Interactive replay](docs/media/incident.png) | ![Steering between two logs](docs/media/crab.png) |
| **Controlled passage** | **Matched generation study** |
| ![Rover at a closed passage](docs/media/passage.png) | ![Inspecting the same locations across histories](docs/media/passages.png) |
| **Sensed area and wheel visits** | **Frontier scoring comparison** |
| ![Long-term observations in the desert](docs/media/coverage.png) | ![Local map and history-based scoring on the same world](docs/media/frontiers.png) |

See the [full environment gallery](docs/GALLERY.md) for all eight starts and the recorded [paired benchmark](docs/media/benchmark.png).

## System architecture

The Vite client uses React, TypeScript and Three.js. A dedicated worker owns Rapier WebAssembly, mapping, planning and adaptation. The Node CLI imports the same simulation runtime. The renderer receives read-only frame messages. Ground truth is available to the generator, physical engine, recorder and debugging view. The onboard planning interface receives an observation and its own accumulated memory.

### Autonomous navigation pipeline

```text
Physical contacts + scan + encoders + IMU + local terrain
    → occupancy update and expiry → reachable frontiers
    → normalized goal score → A* / D* Lite → steering and braking
    → six-wheel impulses → feedback → repair or recovery
```

The default uses ideal localization. Encoder mode adds wheel-derived position error and gyro fusion. **RGB and depth are visual and export channels only.** They have no role in navigation. The [architecture guide](ARCHITECTURE.md) explains the contact model, observation boundary, search algorithms and how to inject a replacement motion policy.

### Adaptive environment generation

The curriculum counts scored exposures and failures per challenge, then samples according to Beta-smoothed rates. The default proportions are 50% targeted challenges, 30% diverse draws and 20% historical recipe retests. Difficulty is bounded. Previously visited areas retain their recorded recipes while cached. Timed events can alter existing passages. A retested template inherits the terrain of its new location. Actual failure sites have separate recorded replays.

After five physical dead ends the targeted Narrow share rose from 20% to 42.86%. At the same 312 coordinates, the adaptive generator produced 18 qualifying passages following unmodified starts and 55 following dead ends. The fixed generator produced 9 in both conditions. A qualifying passage here has two opposing pairs of walls narrower than 3.9 m. See [the original failure and corrected experiment](RESEARCH.md#does-a-targeted-draw-produce-a-narrow-passage). This checks geometry. The separate held-out benchmark measures driving.

### Online learning

A contextual UCB1 bandit chooses among four driving profiles. Each changes the motor limits, cost weights, clearance and exploration preferences. Scoring uses exploration, useful displacement, goal completion, energy and incidents. Stopping scores −1. This is lightweight online parameter selection. No deep reinforcement learning model is trained.

## Experiment protocol and benchmark results

Each planner ran A (fixed), B (adaptive world), C (online driving) and D (both). Each configuration received three training seeds followed by the same four 90-second held-out scenes. Held-out episodes cannot update curriculum or policy tables. A and B share the same fixed driver at test time.

| Planner | A mean area | B mean area | C mean area | D mean area |
| --- | ---: | ---: | ---: | ---: |
| A* | 3,350.50 m² | 3,350.50 m² | 2,969.25 m² | 2,744.25 m² |
| D* Lite | 2,941.00 m² | 2,941.00 m² | 2,730.75 m² | 2,954.50 m² |

Fixed A* covered the largest area in this small evaluation. D* Lite with both mechanisms produced seven collision onsets compared with three for its fixed baseline. The results do not establish a consistent advantage from learning. [Raw measurements](experiments/evidence/paired.csv), [training rows and scene digests](experiments/evidence/paired.json) and [repeat run](experiments/evidence/repeat.json) are included.

Open **Experiments → Benchmark** to inspect these results by seed, or load the output of a new benchmark. **Archive** reads full headless issue histories and recorded failures directly from local JSONL files. A separate [recovery comparison](experiments/evidence/recovery.csv) improved coverage in three of eight development worlds. Its mean gain depended heavily on a single urban case.

On a separate seed 77 stress run, the simulator completed **six simulated hours in 475.54 seconds of wall time**, traveled 29.32 km and recorded 1,091 arrivals and 551 contacts. Immediate recovery maneuvers succeeded 94.3% of the time. Only 810 of the 1,219 completed follow-ups (66.4%) met the 30-second exploration criterion. See [validation](docs/VALIDATION.md) for the paced wall-clock run and longer test.

**One simulated day** on seed 31415 took 1,386.65 wall seconds. The rover traveled 113.35 km, observed 640,345 m², reached 4,111 targets and abandoned 4,176. There were 2,221 contacts and zero upright resets. During one 900 s interval 11 arrivals yielded no additional area. This is a practical limitation of local frontier selection. [Raw samples](experiments/evidence/accelerated-day.jsonl) · [Verified totals](experiments/evidence/accelerated-day.json)

**What does a new frontier mean?** The local map evicts old cells. An optional score checks the longer-lived observation history first. In [eight development pairs](RESEARCH.md#frontier-history-comparison), the history rule increased mean observed area by 5.38% while contacts per 100 m rose by 8.27%. The original rule stays on by default. Expand **Local map → History** to see retained observations, then use **Experiments → Frontiers** to compare both rules on the same scenes.

Try the same [desert checkpoint with Local](http://127.0.0.1:5173/?case=desert&gain=local&pause&map=history) or [with History](http://127.0.0.1:5173/?case=desert&gain=archive&pause&map=history). Press **Resume** and compare arrivals, area and contacts. The two restored runs can differ from the [uninterrupted source trajectory](RESEARCH.md#one-desert-case-three-different-trajectories).

## Known limitations

- Navigation is a 2.5D projection of a 3D world. The ideal pose and drift-prone encoder option do not implement full SLAM.
- Wheel contact, vehicle energy, weather and scene changes are simplified. The collision hull does not follow every tread or decorative detail. Collapse and bridge events change collision geometry without simulating structural fracture.
- There is no guarantee of reaching every frontier. Snow, cramped geometry and changing routes can cause repeated recoveries. A completed maneuver may still leave the rover in the same area.
- Checkpoints restore explicit state while rebuilding physics and search caches. Bit-identical replay across runtimes is not promised. The case viewer shows recorded motion over the geometry captured at failure.
- History and map caches have finite bounds. Extremely old visits can be counted again. High simulation rates depend on hardware. This is research software for synthetic scenes, with no physical vehicle driver.

## Future research directions

Start with the observed gap between maneuver success and sustained new coverage. Compare recovery definitions and goal abandonment on a new evaluation split. Other follow-ups include calibrated depth fusion, uncertainty-aware localization and latency-bounded external policies. See [the roadmap](ROADMAP.md).

## License information

Original code and procedural assets are under the [MIT License](LICENSE). Bundled libraries and fonts retain their [third-party licenses](THIRD_PARTY_NOTICES.md). See [contribution guidelines](CONTRIBUTING.md) before changing the evaluation protocol.

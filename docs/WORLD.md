# VLN Drive

Click a colored marker in the reference map to select its goal. Expand the map for landmarks. To keep driving after an upright trial, choose **Continue from here with a new instruction** in Results. The continuous world retains the final vehicle pose, simulation clock and visible stations. [连续世界操作指南](CONTINUOUS.md) · [Example prompts](EVOTERRA_PROMPT.md)

[Project](../README.md) · [Controller folder](../algorithms/vln/) · [VLN Lab](VLN.md) · [24 paired trials](../public/assets/world-report.html) · [Evidence and limits](../experiments/evidence/world/README.md)

Use a local language-navigation algorithm to drive the original simulated rover. Give it one object description or one set of directions. During the trial your controller chooses every action. Follow the body through the world, inspect what the policy actually received and compare its path to the reference. The evaluation runs locally. There is no physical vehicle connection.

![A three-scenario comparison ready to start](world/preset.png)

## Start in Windows

1. Double-click [Start-VLN-World.cmd](../Start-VLN-World.cmd). Leave its console running. It uses Node.js 24, installs the locked project dependencies with `npm ci` if absent and opens a Chinese preview. Alternatively start `npm run dev` and use [the English preview](http://127.0.0.1:5173/?drive&seed=42&biome=Grassland) or [the Chinese preview](http://127.0.0.1:5173/?drive&lang=zh&seed=42&biome=Grassland). Use the port printed by the launcher.
2. Try **Station RGB-D** as B with **Find an object**. For a comparison with **Prompt + odometry** as A, choose **Follow directions** to give the text parser a route. Click **Check B** to load the policy and inspect its sensor list. **Run A / B** executes the displayed instruction from the displayed start. Choose **Single policy** for an unpaired run.
3. For one combined assessment expand **Test all three scenarios** and choose a number per scene. The default button starts 24 trials, eight per scene. This preset starts fresh with the selected seed, clear weather and nearby colored stations. It keeps the selected policies, quality, timeout and action budget. The first two scenes use independent starts. The last continues from the previous B finish within that scene. The preset generates its own prompts. The ordinary **Run** button honors the current preview, including edits.
4. In results, inspect **Success so far** and each scene, expand the route map and drag **Review decision**. Jump to a contact, switch between A and B, and check the inputs that preceded each action. **All trials + report** exports the batch. Use **Selected trial ZIP** within a batch or **Download bundle** after a single trial to export one recording. Open **History** to revisit a run, import a trial ZIP, or inspect the bundled examples without executing a policy.

For a three-task Windows smoke test, place a trusted policy in the shared folder and drag that file or subfolder onto [Run-VLN-World.cmd](../Run-VLN-World.cmd). It tests one task per scene against **Station RGB-D** and opens a report. Drag two registered entries to choose B then A. Double-clicking runs the only local entry if exactly one is installed. With no local entry the launcher uses the two JS demos. Multiple installed entries require an explicit selection. This command starts execution. Use [Start-VLN-World.cmd](../Start-VLN-World.cmd) to inspect inputs first.

From the original exploration console, **VLN Drive** takes an isolated snapshot of the current vehicle and world, including pose, wheel state, velocity, generated terrain, moving bodies and weather. The original exploration session is held in memory. **Return to exploration** restores that session. **Explore from the finish** starts a separate exploration session at the last live B endpoint. Exploration learning and recovery never issue instructions during a policy trial. The automatic save slot is protected during evaluation. Historical playback cannot take over a live body.

The **VLN Lab** and **VLN Drive** links carry the controller choices across tabs. Lab requires a pair. Use its **Test one step** to exercise imports and inference on a simulated Depot observation. The two surfaces use different camera renderers, instructions, action budgets and scoring rules. Report them separately.

## Install your algorithm once

Click **Open folder**. Put one trusted `.py` or `.mjs` file into [algorithms/vln](../algorithms/vln/), or a subfolder containing exactly one `agent.py` or `agent.mjs`. Keep supporting modules, weights and preprocessing files inside that subfolder. Click **Refresh algorithms**, choose the entry as **B**, then **Check B**. A single new entry is preselected. Links from Lab preserve the explicit selection. Running also checks capabilities automatically. Discovery lists entry files without importing them. A check or run executes your code locally with your account privileges. This is for trusted code and provides no sandbox.

[Python rover](../examples/vln/rover.py) and [JavaScript station controller](../examples/vln/field.mjs) are runnable examples. Copy one, give it a new name and replace the control logic. [Prompt + odometry](../examples/vln/odometry.mjs) shows how to request no extra sensor. A checkpoint alone lacks the model architecture, input normalization, language tokenizer, inference code and action mapping. Supply those in the adapter. See [Python interpreter selection and policy examples](VLN.md#adapter-contract) to select an existing environment. A local `vln.json` can list files for before/after fingerprinting.

Use either a module function `act(obs)` or a zero-argument `Agent` class with `act(self, obs)`. JavaScript also accepts a default function and async callbacks. The following small interface check runs with standard Python. It deliberately ignores the meaning of the command and should be replaced with your model inference.

```python
SENSORS = ["depth_mm"]


class Agent:
    def reset(self):
        self.command = None

    def on_instruction(self, text):
        assert self.command is None
        self.command = text

    def act(self, obs):
        assert self.command and "instruction" not in obs
        assert "rgb" not in obs and "lidar" not in obs
        center = (obs["height"] // 2) * obs["width"] + obs["width"] // 2
        distance = obs["depth_mm"][center]
        if obs["step"] >= 6 or 0 < distance < 2500:
            return "STOP"
        return {"speed": 1.0, "turn": 0.0}
```

Each world contestant starts in a fresh process per trial. The host calls optional `reset()`, then `on_instruction(text)` once. A model can tokenize the command there. Subsequent `act` calls contain no new text. A legacy policy without this hook reads `obs["instruction"]` from a local cache of that same command. No per-step hints, new directions, goal coordinates, absolute poses, scores, other agent outputs, seed or route are included in the policy packets. The recorded data include privileged fields for analysis. Keep them outside the inference pipeline.

### Inputs

The preferred declaration is `SENSORS = ["rgb", "depth_mm", "lidar"]` in Python or `export const SENSORS = ["rgb","depth_mm","lidar"]` in JavaScript. Keep only the channels your model uses. `[]` selects text and base motion fields only. The names are case insensitive. `Depth` in a declaration selects the canonical observation key `depth_mm`. An unknown channel stops the check.

Without a declaration the host looks for literal sensor reads on observation parameters, simple aliases and local helper arguments. This includes Python dictionary indexing and `.get` and JavaScript property access and destructuring. The analysis cannot infer arbitrary dynamic keys, model internals, native extensions or all imported preprocessors. A literal read in a conditional branch can request an unused channel. Declare inputs explicitly for these cases. Inspect the detected list before interpreting scores.

| Input | Format and use |
| --- | --- |
| Motion | `step` starts at zero, `max_steps` is the decision budget, `dt` is 0.5 s. `speed` is simulated forward velocity in m/s. `heading` is relative yaw in radians, positive left. `previous` is the normalized prior command or null. `collision` describes a new contact in the preceding command. |
| Camera calibration | Only when RGB or depth is active. `width` 160, `height` 96 and `hfov_deg` 92. Pixels are row-major from the top left. |
| `rgb` | Interleaved RGB8. Python `bytes` or JS `Uint8Array`, shape 96 × 160 × 3. |
| `depth_mm` | Aligned unsigned 16-bit axial depth. Zero means no return by 40 m. Python `array('H')` or JS `Uint16Array`, shape 96 × 160. |
| `lidar` | Up to 108 simulated horizontal physics rays in metres. `lidar_angles` contains matching bearings in radians, zero forward and positive left. Use `lidar_max_m` for that scan. Weather and surface can shorten range. Explorer settings may drop beams. |

The world camera is mounted on the rover body and renders the live scene offscreen with spectator guides hidden. No requested camera channel means no policy camera pass. Reading just one channel decodes and exports just that channel. The world performs a policy laser scan only on demand at a decision boundary. Depot v1 still records a referee fingerprint of the common initial RGB-D scene for paired checks. It forwards only requested channels. Default world localization provides ideal relative heading and the velocity comes from the physics engine. These are useful assumptions to disclose when interpreting results.

Each decision is `MOVE_FORWARD`, `MOVE_BACKWARD`, `TURN_LEFT`, `TURN_RIGHT`, `WAIT`, `STOP` or a finite `{"speed":1.2,"turn":-0.25}`. Linear target speeds range from −1.5 to 2.6 m/s. Angular targets range from −1.6 to 1.6 rad/s. Positive turns are left. Each ordinary command lasts 30 physics ticks at 60 Hz. STOP brakes for 90 ticks and terminates. WAIT keeps the episode open. The worker holds simulated time while awaiting inference. The timeout setting covers reset and individual calls. Import has at least 90 seconds. Model errors and cancellation leave incomplete records. No backup controller is substituted.

## Design the task

| Scene | Conditions | What to look for |
| --- | --- | --- |
| Room | A furnished indoor studio with solid partitions, doorways, work tables, shelves and seats. Three layout variants repeat with seed. | Turning through a gap, obstacle contact and precise parking. |
| World | The original streaming Grassland, Forest, Desert, Mountains, Urban, Warehouse, Ruins and Snow environments. Select the seed and weather or take the current pose. | Performance across terrain and visibility. Cross-region mode tries stations 28 to 52 m away. |
| Changing | Streaming terrain with frequent temporary obstacles and weather changes. | Whether rerouting and braking still work after the first instruction becomes outdated. |

![Live indoor run with the reference, real camera channels and policy actions](world/indoor.png)

Choose a station and optionally a different station to visit first. A nearby solid landmark can instead serve as a goal. Station signs and pads are visible non-colliding task markers. A landmark uses its physical footprint. A free instruction without an evaluator target records motion without assigning success. Editing the prompt while keeping a target leaves that target as the grading rule. Check that the text and destination agree. There is no automatic semantic judge of free text.

For a continuous run set **Tasks** to **Until stopped** and use **Continue at B’s endpoint**. Each task has one new initial instruction. Only the rover and world state continue. A rollover or an endpoint with no safe initial plan can trigger a fresh start. This is recorded as `sequence.restarted`. The preceding failure still counts. A and B always start the same task from the same snapshot. Future events can differ because their actions differ. Choose **New seed each round** for independent starts. Repeated visits and shared endpoints are correlated. Avoid treating them as independent samples.

## Find a sign from one sentence

Open [the Chinese search preset](http://127.0.0.1:5173/?drive&lang=zh&seed=42&biome=Grassland&prompt=goal&far&search&agent=field). The initial sentence is “找到这个蓝色板子”. Select **Say where to park** to generate “找到蓝色板子，停在它前面的圈里。” The scoring rule is the same for both wordings. The generator uses the selected sign color and any required prior visit. Turn angles, distances and the reference path never enter this prompt. You can also edit it to “帮我找一下蓝色的牌子，到了就在前面的圈里停下。” Keep the matching blue station selected for scoring.

**Start with signs out of view** places the signs outside the starting camera direction. This changes their positions. Keep this option identical for both policies in a comparison. **Cross-region** increases the initial distance. A distant, occluded or foggy sign may be hard to detect even when it lies in the field of view. A prompt alone cannot give an odometry-only policy vision. The two bundled controllers are hand-written examples. [CoW-Search](../examples/vln/cow/README.md) adds a CLIP-based sign localizer.

In a saved drive, select a policy and press **Play 2×**. The map shows the evaluator's reference and the recorded vehicle path. Compare the camera at the closest approach with the final position. A rover can reach the circle and still fail by driving past it. The stored input frame is from just before its action. Replaying a recording does not call the model.

## What the reference means

The evaluator uses [A*](../src/field/planner.ts) over an eight-neighbor planar grid anchored at the current chassis position. It uses 0.75 m spacing, 1.40 m obstacle clearance, a maximum sampled slope of 0.55 rad, an 18 m border around the task and a maximum 156 m span before the border. Diagonal corner cutting is disallowed. A required visit adds a visited flag to the state. The first node inside the final acceptance region after any required visit ends the search. Rover footprint, sampled slope and obstacles restrict traversability.

Only **Follow directions** simplifies the initial path into approximate turns and travel distances in English or Chinese. After the prompt is fixed the evaluator recalculates a reference from the current state before each scored action, including the first. It tests current moving objects and temporary obstructions. No route is reported when a valid grid path cannot be found. The best grid path is local to this window and instant. It does not certify continuous collision-free dynamics, anticipate future events, or minimize time, risk or energy. The initial path remains the basis of comparative path scores.

## Interpret and export the data

| Measure | Interpretation |
| --- | --- |
| SR | Successful drives divided by completed scored trials. Requires an explicit STOP and final horizontal distance ≤1.65 m from a station center or ≤2.35 m from the landmark edge. Any required waypoint must have been visited during a non-STOP action. Budget exhaustion and rollover fail. |
| Ever entered | Did the rover enter the final region at any time? A gap between this rate and SR suggests inspecting braking or the required visit. |
| Closest and final error | Compare the minimum and final horizontal distances in metres to identify overshoot. |
| SPL | On success take initial shortest distance divided by the larger of that distance and actual travel. Failure scores zero when a reference exists. Missing or zero initial distances are excluded. |
| nDTW | Geometric similarity to the initial route at 0.5 m sampling, using target tolerance as the distance scale. A valid detour can score lower. See the [metric background](VLN.md#how-to-use-the-numbers). |
| Contacts | Counts transitions into solid contact. Compare both the total count and the fraction of episodes with a contact. Repeated contacts can cluster in one blockage. |
| Replans and unavailable paths | Subsequent reference queries and queries with no valid reference. The latter includes the initial query. Neither is a count of policy actions to avoid obstacles. |
| Time and energy | Physical time excludes inference waits. Decision latency includes transport and excludes model loading. The power model estimates Wh. Each drive's mean latency receives equal weight in the aggregate mean. |

Open the [matched comparison](../public/assets/world-report.html) or the [100-trial continuous run](../public/assets/world-100.html) and filter for B failures. Saved world runs live in `experiments/runs/world/<id>/` by default. Each completed drive has `start.json`, `world.json`, `report.html`, `summary.csv`, `decisions.csv`, `decisions.jsonl`, `frames.zip` and `complete.json` with SHA-256 checksums. A committed receipt marks a completed trial. Partial runs are excluded from scores. The last finite trial includes the group summary. History lists the latest completed trial in each of the 80 most recent batches. Open a batch to access all its trials. The detailed HTML report shows up to the latest 100 trials. Summary tables and CSV include the whole series.

In the viewer, the numbered grid lists B outcomes in order. Filter by failure, select a number or jump to the start of the longest consecutive failure group within a scene. Missing, unscored and successful trials break a group. Use **First blocked plan** or **First entry** to see the input just before the corresponding action. A blocked start failed the grid's clearance or slope check. An unreachable plan found no connected path to the target. Out of range means the task exceeded the planning window. The rover still makes its own decision in each case. The header in saved-recording mode shows the recorded seed and B's elapsed simulated time.

![Trial 47 of the continuous run at the first blocked plan](world/blocked.png)

A batch ZIP contains `report.html`, `results.json`, `summary.csv`, `manifest.json`, [a Python reader](../examples/vln/read_world.py) and individual trial ZIPs under `trials/`. Open a single trial ZIP from **History**. The viewer reads the stored input PNGs and actions. It never runs a recorded model or embedded HTML. The interactive batch ZIP has a 192 MiB limit on the combined inner archives. Larger sessions keep their original files on disk. Open-ended recording grows with use, especially with images. Monitor free space. Use `EVOTERRA_WORLD_RESULTS` to choose a dedicated output directory before starting the source server.

## Command line

The CLI runs the same browser, WebGL camera, worker and local runner. Chrome is the default. Set `BROWSER_CHANNEL=msedge` for an installed Edge, or `chromium` for a matching installed Playwright Chromium. PowerShell examples use `npm.cmd`. Run them from the project root.

```powershell
npm.cmd run world -- --list
npm.cmd run world -- --agent field --baseline odometry --scenario world --prompt goal --far --rounds 1 --seed 42 --steps 160 --lang zh --bundle
npm.cmd run world -- --agent field --scenario world --prompt goal --search --far --rounds 1 --seed 42 --steps 160 --lang zh --bundle
npm.cmd run world -- --agent field --baseline odometry --scenario all --rounds 8 --cycle --cycle-goals --steps 64 --lang zh
npm.cmd run world -- --agent rover --baseline field --scenario world --biome Forest --seed 43 --far --lang zh --bundle
npm.cmd run world -- --agent field --scenario changing --rounds 0 --cycle-goals --lang zh
npm.cmd run world -- --agent field --scenario changing --rounds 100 --mode continuous --cycle-goals --steps 64 --seed 42 --lang zh --bundle
```

The browser defaults to `?drive&prompt=goal`. The CLI defaults to `--prompt route` to preserve earlier experiments. Use `--prompt goal` for object search, `--parking` to include the stopping instruction, `--search` for initially off-camera signs and `--instruction "…"` for a single custom sentence. The summary CSV records the prompt style, sentence and starting visibility setting. Older trials may lack this metadata. Keeping a custom sentence and the scoring target consistent is the operator's responsibility.

To record a one-trial drive, add `--video --speed 2`. Playwright needs its optional FFmpeg executable. Install it with `npx.cmd playwright install ffmpeg` if absent and keep the same `PLAYWRIGHT_BROWSERS_PATH` when running the command. The WebM records browser time, including model inference and loading. Speed controls display pacing. Simulated time and action budgets are unchanged.

Replace `field` with your registered file or folder name, for example `my_agent.py`. Omit `--baseline` to run B alone. For changing runs the default is continuous. `--mode independent` varies starts. Stop an unbounded run with Ctrl+C. `--scenario all` takes a finite count per scenario. `--no-build` reuses a current production build. `--help` lists the remaining choices. Run from the source edition. The portable viewer is read-only for algorithms.

The command writes a dated folder in `experiments/runs/world/summaries/` and automatically replays the stored decisions unless `--no-verify` is used. Add `--bundle` to a finite verified run to create `trials.zip`, replay it and save its checksum next to the summary. `--open` opens the HTML on Windows. Set `EVOTERRA_NO_OPEN=1` for noninteractive use. To inspect the most recent valid trial, replay a series, package a finished CLI collection into a new file or check an existing archive, use the following forms with your own paths.

```powershell
npm.cmd run verify:world
npm.cmd run verify:world -- "experiments/runs/world/<id>" --series
npm.cmd run world:pack -- "experiments/runs/world/summaries/<collection>" "my-world-trials.zip"
npm.cmd run world:pack -- --verify "my-world-trials.zip"
python examples/vln/read_world.py "experiments/runs/world/<id>" --frames
```

The Python summary uses the standard library. Optional frame decoding uses NumPy and Pillow. The verifier replays physical commands and checks references, grades, laser rays and hashes of the stored image pixels. It does not run the model again or regenerate WebGL images on a different GPU. For a fair algorithm comparison hold sensor lists, action budget, rendering quality, seeds, hardware and preprocessing constant. Keep development inputs separate from held-out tests.

# VLN Lab

For large checkpoints, import an uncompressed model folder or place the folder directly under `algorithms/vln/`. The import selects the entry. **Check one step** and **Run comparison** execute the selected code. [大权重与连续世界](CONTINUOUS.md) · [Example prompts](EVOTERRA_PROMPT.md)

[Project](../README.md) · [Add a policy](../algorithms/vln/) · [Working example](../examples/vln/agent.py) · [Recorded comparisons](../experiments/evidence/vln/README.md)

Use this lab to answer a specific question about a visual language navigation (VLN) controller. Can it follow an instruction, choose the requested route, and stop at the right location? The local **Depot v1** task has a six-wheel robot, an optional RGB-D camera, optional LiDAR and English instructions. Each policy receives its requested observations before every decision.

Choose **VLN Drive** at the top to use the same selected controllers in the [original streamed world, furnished room and changing scene](WORLD.md). A new tab opens in preview. Lab and Drive use a shared controller directory. Keep results from the two protocols separate.

A useful first case is [the gate comparison](http://127.0.0.1:5173/?vln&lang=zh&example=evaluation). Both examples arrived at the green door. One took the yellow gate when the instruction required purple. The last frame looks like a success in either case. Replay command `D72053-1` to see where they split.

## Run your first comparison

1. In the source edition, start [Start-VLN-Lab.cmd](../Start-VLN-Lab.cmd) on Windows. It opens the Chinese lab. Leave its console running. It runs `npm ci` if project dependencies are missing. From an installed checkout, `npm run vln:lab` opens the English lab. Use the language button to switch. The compiled offline edition can inspect and export recordings.
2. Select **Open folder** on Windows or **Copy path** elsewhere. Save [the runnable example](../examples/vln/agent.py) as `algorithms/vln/my_agent.py` for a first run, or put your own trusted adapter there. A multi-file model uses one child directory with exactly one entry named `agent.py` or `agent.mjs`. The menu never imports files to list them.
3. Click **Refresh** after saving. Set **B** to your policy and **A** to **Direct RGB-D**, another example or your previous version. Use **Test one step** to check imports, one real input and the response type. This returns no task score.
4. Select **Quick**, then **Run comparison**. Check the controller names above the results. During a new run the previously saved result stays visible. Only a complete comparison receives a new report.
5. Open an outcome that changed or select **B failures**. Scrub, play, switch each feed between RGB and depth, and compare the endpoint, closest approach, route and contacts. The small download icon on a camera saves that decision's input. **RGB-D pair · ZIP** saves both complete recordings for the selected comparison.
6. Use **Development** for tuning. Freeze code, environment, weights, random seeds, inference settings and the baseline before running **Evaluation**. Use **Wording** to probe language sensitivity separately. Keep the two scores separate.

Windows also supports these shortcuts.

- Drag one trusted entry or model directory onto [Run-VLN.cmd](../Run-VLN.cmd). The first argument is B. A second argument selects A. For unambiguous ordering use the selectors in the lab.
- Double-click that launcher with exactly one installed entry to run it against Direct RGB-D. With an empty slot it runs the examples. With multiple entries select a file explicitly. On success it opens the HTML report. `EVOTERRA_NO_OPEN=1` disables auto-opening.
- Reopen the lab from [the local server](http://127.0.0.1:5173/?vln&lang=zh) while it is running. Use the port printed by the launcher if 5173 was busy. Select a saved run in the history menu, or import `run.json` or `run.json.gz`.

![Gate comparison, with the two policies taking different routes](vln/evaluation-zh.png)

## Adapter contract

The normal runner uses local Node.js 24 and the project's locked dependencies. Python policies also need a real Python interpreter. The included Python examples use only the standard library. Working examples include [a minimal interface](../examples/vln/template.py), [a full gate-aware Python policy](../examples/vln/agent.py), [its direct ablation](../examples/vln/direct.py) and [a depth-only JavaScript policy](../examples/vln/depth-stop.mjs). The minimal template drives ahead and stops using depth. It deliberately ignores language.

```text
algorithms/vln/
  my_agent.py
  version_a/
    agent.py
    policy.py
    weights.bin
    settings.json
    vln.json
  version_b/
    agent.py
    policy.py
    weights.bin
    settings.json
    vln.json
```

Only `agent.py` is required for a directory containing a Python policy. Keep auxiliary files inside the directory. Top-level `.py` and `.mjs` files each appear as a controller. Local entries and runs are excluded from Git. Use only trusted code and trusted model files. The separate process runs with the current user's privileges and can read local files. The evaluator cannot enforce honesty against a controller that reads the project or uses external services. No model dependency or checkpoint is fetched by this lab.

### Python

A module may expose `act(obs)` or a zero-argument `Agent` class with `act(self, obs)`. Use an optional `reset()` for per-episode state. The model directory is the process working directory. Sibling imports and relative imports are supported. With a trusted architecture in `policy.py` and its own preprocessing, one possible adapter looks like this.

```python
from pathlib import Path
import numpy as np
from .policy import load_model  # supplied by your own model project

class Agent:
    def __init__(self):
        self.model = load_model(Path(__file__).with_name("weights.bin"))

    def reset(self):
        self.state = None

    def act(self, obs):
        h, w = obs["height"], obs["width"]
        rgb = np.frombuffer(obs["rgb"], np.uint8).reshape(h, w, 3)
        mm = np.frombuffer(obs["depth_mm"], np.uint16).reshape(h, w)
        depth_m = mm.astype(np.float32) / 1000
        action_id, self.state = self.model.predict(
            obs["instruction"], rgb, depth_m, self.state
        )
        # Replace these ids with the trained policy's actual action ordering.
        names = {0: "STOP", 1: "MOVE_FORWARD", 2: "TURN_LEFT", 3: "TURN_RIGHT"}
        return names[int(action_id)]
```

This snippet assumes your own `load_model` and `predict`. A bare `.pth`, `.ckpt` or `.onnx` file does not define its tokenizer, image normalization, action mapping, memory or inference procedure. Supply that logic in the adapter. Set inference mode and seed all relevant libraries there. A policy trained with panoramic viewpoints, discrete graph neighbors, different step lengths or a different field of view needs an explicit adaptation. Report any such change.

The lab uses the configured interpreter, an active environment or local Python installation when detected. To select a specific environment, set `EVOTERRA_PYTHON` **before** starting the server. In Windows PowerShell with a local virtual environment, for example, run

```powershell
$env:EVOTERRA_PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
.\Start-VLN-Lab.cmd
```

The lab shows the chosen interpreter under **Runtime settings**. Restart that server after changing the environment. The Node dependency installer does not install Python packages.

### JavaScript

Use an ES module with a named `act` function, default function or exported `Agent` class. Asynchronous actions and reset are supported. An interface check can use

```js
export function act(obs) {
  const center = (obs.height >> 1) * obs.width + (obs.width >> 1)
  const mm = obs.depth_mm[center]
  return mm > 0 && mm < 3200 ? "STOP" : "MOVE_FORWARD"
}
```

### Inputs, outputs and timing

The shared host honors `SENSORS` or detects common literal reads on the observation. Declare a subset of `["rgb", "depth_mm", "lidar"]` for dynamic code. `[]` requests only text and motion. The canonical Depot reset image remains available to the referee for matching starts. Archived v1 records that predate capability selection have full RGB-D packets. New exports preserve only the selected channels and associated calibration.

| Field | Meaning |
| --- | --- |
| `instruction` | Legacy adapters read the single cached English command here. Define `on_instruction(text)` to receive it once after reset and omit the field from subsequent packets. |
| `step`, `max_steps`, `dt` | Zero-based action index, limit 72, nominal 0.5 s per move. |
| `rgb` | RGB8 row-major, interleaved, 96 × 160 × 3. Python `bytes` or JS `Uint8Array`. |
| `depth_mm` | Aligned unsigned 16-bit axial depth in millimetres. 0 means no return by 40 m. Python `array('H')` or JS `Uint16Array`. |
| `lidar`, `lidar_angles`, `lidar_max_m` | Optional range data. Metres, corresponding relative bearings in radians, and current maximum range. Positive angles turn left. |
| `width`, `height`, `hfov_deg` | 160, 96 and 92 degrees. The camera follows body yaw and height with a level horizon. |
| `speed`, `heading` | Forward velocity in m/s and heading relative to the initial pose in radians. Positive heading is left. |
| `previous`, `collision` | Previous normalized command or null, and whether a new contact began during that action. |

A controller never receives the task id, seed, absolute pose, reference route, goal coordinates, other policy's actions, map or scores through this interface. Replay and saved evaluation records include privileged data for inspection. Keep these outside your model input.

Return one of `STOP`, `MOVE_FORWARD`, `MOVE_BACKWARD`, `TURN_LEFT`, `TURN_RIGHT` or `WAIT`. Their respective targets are 0, 2, −1.5, +1.15 rad/s, −1.15 rad/s and 0. Only STOP terminates the drive. A continuous action uses `{"speed": 1.2, "turn": -0.25}`. Speed must be in [−1.5, 2.6] m/s and turn in [−1.6, 1.6] rad/s. Positive turn is left. `{"stop": true}` also stops. Scalar NumPy or tensor fields with `.item()` are converted. A fixed target speed is subject to physical acceleration, braking and slip.

The simulation settles for 60 unscored ticks. A move spans 30 physics ticks at 60 Hz. STOP brakes for 90 ticks and the final position is scored **after** braking. A rollover terminates the drive as a failure. Reaching the action limit without STOP also fails. A model crash, invalid action or timeout instead invalidates the comparison. The runner never substitutes a built-in policy.

Each instruction starts a new policy process by default. **Keep models loaded** or `--reuse` keeps one process per role and calls the optional `reset` before each instruction. Clear recurrent state, maps, cached prompts and random state as appropriate. Both models may then occupy memory at once. The default deadline for each reset or action is 30 seconds, configurable from 50 to 600,000 ms. Import and model startup receive at least 90 seconds. The simulation waits for a reply before advancing. Reserve protocol stdout for the host. Use ordinary print or console logging for diagnostics, and avoid native libraries that write directly to stdout.

### Distinguish versions with shared code

If two folders have identical entry files, the lab allows their comparison and warns you. To identify checkpoints, configuration and sibling source, optionally place `vln.json` beside `agent.py` or `agent.mjs` in each directory.

```json
{"files":["policy.py","settings.json","weights.bin"]}
```

List 1–64 unique, regular files inside the model folder using relative paths with forward slashes. The runner streams each declared file through SHA-256 before and after a scored run and stores its relative name, size and digest. If a digest changes, the comparison is marked incomplete. Folder discovery and the one-step probe do not hash weights. An entry digest alone does not identify external dependencies. Save their versions with your run. This records file identity, without proving which files a controller actually used.

## Controlled comparison

This is a small, public, procedural test of instruction following, inspired by [vision-and-language navigation](https://arxiv.org/abs/1711.07280). This simulator has no R2R scans, human route descriptions, official navigation graph, VLN-CE split or external leaderboard evaluation. All outcomes below apply only to this protocol.

| Suite | Independent scenes | Commands | Intended use |
| --- | ---: | ---: | --- |
| Quick | 3 | 6 | Connection, movement and stop checks. The first half of Development. |
| Development | 6 | 12 | Adapter debugging and tuning. |
| Evaluation | 12 | 24 | A frozen comparison on separate seeds, 8 commands per layout. |
| Wording | 6 | 12 | Same requested goal and first gate under direct and spatial expressions. Separate seeds. |

Each scene has two commands and both policies receive an identical first image for both. On open floors and shelf aisles the standard commands change the destination. In gate layouts the final destination is held fixed and the required opening changes. Runs alternate A-first and B-first by command. Layouts, camera intrinsics, initial poses, action limits, physics and scoring are held fixed across A and B. Later sensor readings depend on each policy's actions. The Wording probe varies only text, with the named or spatial command first on alternating scenes.

| Design choice | Engineering example |
| --- | --- |
| Claim under test | Honoring a named gate may increase instruction completion when the destination alone allows two routes. |
| A and B | A ignores gate names. B uses them. Both share color segmentation, depth processing, obstacle memory, steering and stopping code. Both are hand-written policies. |
| Primary measure | Paired difference in instruction success, B minus A, on Evaluation. |
| Checks against simpler explanations | Also inspect stop success, gate choices, both-command success, contact count, distances on common successes and sensitivity to omitting each scene. |
| Evidence against the claim | No net completion gain, a gain confined to non-gate tasks, or a comparison where the allowed observations or starting images differ. |
| Follow-up probe | Because B reached the ceiling on named commands, test spatial wording on six separate scenes. Treat this as a diagnostic added after the first comparison. |

[The original recordings and repeats](../experiments/evidence/vln/README.md) show the limits. A and B stopped at the right door on all 24 commands. A completed 20 and B completed 24. The four extra passes came from the gate condition. In the separate probe B passed 6/6 named and 1/6 spatial commands. Correct handling of named colors is weak evidence for broader language understanding.

![Same goal under two wordings, with the candidate turning toward the reference landmark](vln/wording-zh.png)

## How to use the numbers

All deltas are B minus A. Rates in CSV are fractions. For display, a difference of 0.10 becomes 10 percentage points. Avoid a weighted total that could hide different kinds of failure.

| Measure | Calculation and decision it informs |
| --- | --- |
| Instruction success, ISR | STOP within 1.5 m of the bay center and the correct first forward gate crossing if required. Use this to choose between policies for the stated task. |
| Stop success, SR | STOP within 1.5 m after braking. SR minus ISR identifies correct final stops with a missed route condition. |
| Ever reached, OSR | Fraction that entered the radius on any recorded physics tick. OSR minus SR highlights visits without a successful stop. Inspect the STOP timing and braking travel. |
| Final error, NE | Mean horizontal final distance to the target over all attempts. A high NE and a small closest distance suggest overshoot or leaving the goal. If both are large, inspect perception and route choice. |
| SPL | For each attempt use stop success times `L / max(L, P)`, then average, following [the SPL definition](https://arxiv.org/abs/1807.06757). P is traveled distance from the tick trace. L is the geometric shortest center route through any open gate. It can reward an incorrect gate. Check ISR alongside it. |
| nDTW and sDTW | [Normalized dynamic time warping](https://arxiv.org/abs/1907.05446) with local planar costs. Resample both paths every 0.5 m including endpoints. Use `exp(−DTW / (1.5 × reference sample count))`. sDTW multiplies by stop success. An alternative valid route can score lower. |
| First gate | Correct first forward crossings divided by tasks that require a gate. Failing to cross counts as a miss. The center line is z = 0 and the opening extends 3.03 m to either side of its center. |
| Both commands | Fraction of scenes with two successful commands. Useful for identifying reliance on a single default turn or brittle descriptions. |
| Contacts, distance, steps, sim time | New contact onsets, tick-level travel, decisions including STOP and simulated seconds including braking. Short runs may be early failures. Compare distance on common successes too. |
| Response mean and p95 | Pooled per-decision time including serialization, IPC, decoding and the policy. Excludes camera rendering, startup and physics. p95 is the nearest-rank 95th percentile. Compare on the same machine under similar load. |

Distances use the horizontal plane. The verifier computes L using Dijkstra on visibility edges around rectangles inflated by 1.4 m. This geometric reference omits turn costs and dynamic feasibility. For required gates, the nDTW reference passes through the selected opening via its center, 2 m before and 2 m after the crossing. The regulator still drives the physical robot.

Wins and losses use the same instruction on each side. Ties include both succeeding and both failing. A scene contributes two correlated commands. The sensitivity interval omits one whole scene at a time. It is descriptive, with no significance test. Repeats verify technical consistency and add no independent scenes. The public split ceases to be held out if you tune on it.

## What is saved

The default location is `experiments/runs/vln/<run-id>/`. Incomplete attempts keep diagnostic evidence and do not enter the completed history. A valid completed record has `complete.json`. Never overwrite a prior run when changing a policy.

| Output | Use |
| --- | --- |
| `report.html` | Open the Chinese interpretation locally. Expand the English text. Includes per-layout results and controller fingerprints. |
| `summary.csv`, `summary.json` | Overall means, deltas, units and metric explanations. The JSON also includes the paired findings. |
| `paired.csv` | Locate wins and regressions by instruction. Find the matching id in the viewer. |
| `episodes.csv` | One row per controller per instruction. Group by layout and outcome, and inspect distance, collisions or route scores. |
| `actions.jsonl` | Inspect pre-action pose, command, latency, contacts and input hash per step. Pose is privileged replay information. |
| `config.json` | Exact tasks, reference geometry, protocol, sensor settings and controller identities. Use for auditing, outside policy inference. |
| `run.json` | Both tick-level traces, decisions and metrics. Reopen in the viewer. Raw and expanded compressed imports are limited to 24 MiB. |
| `progress.jsonl`, `complete.json` | Per-attempt journal and output hashes. `incomplete.json` marks an interrupted attempt when the worker could write one. |

The viewer validates the task set and re-scores the reported traces. For stronger verification, use `verify:vln` on the original output directory. It checks the journal and hashes, drives the recorded actions through fresh physical worlds, and compares regenerated inputs and state transitions. This does not rerun inference or authenticate the origin of a third-party report.

**Frame exports.** Download a single camera input as JSON with base64 RGB and little-endian 16-bit depth. Alternatively export a whole pair as ZIP. Each `steps.jsonl` entry points to aligned RGB8 and grayscale16 PNGs captured **before** the recorded action. A named/relative replay compares B to itself. An A/B replay compares two controllers. The exporter checks each regenerated packet against its recorded SHA-256 before encoding. The terminal frame after STOP has no next decision. Recorded actions may contain errors. They are useful for debugging, and using them for training would contaminate a held-out evaluation.

Use [read_trace.py](../examples/vln/read_trace.py) with optional NumPy and Pillow to load [a 46-decision sample](../experiments/evidence/vln/D92009-wording-rgbd.zip) from the repository root.

```sh
python examples/vln/read_trace.py experiments/evidence/vln/D92009-wording-rgbd.zip
```

### Command-line equivalents

Use a fresh output directory each time. On Windows PowerShell you can replace `npm` with `npm.cmd`.

```sh
npm run vln -- --list
npm run vln -- --agent guided --check
npm run vln -- --agent guided --baseline direct --suite quick --out .local/my-check
npm run verify:vln -- .local/my-check
npm run vln:frames -- .local/my-check --out .local/my-frames
npm run vln:frames -- experiments/evidence/vln/wording.json.gz --wording --out .local/my-wording
npm run verify:vln-evidence
```

After adding two folders you can run, for example,

```sh
npm run vln -- --agent version_b --baseline version_a --suite development --timeout 60000 --reuse
```

Use `--task D92009-1` with `vln:frames` to export just that command. The bulk exporter replays the source, writes one ZIP per comparison and writes `index.json` last. For model failures, fix the reported import, action format or deadline and retry on Quick. For poor scores, start with a changed outcome or a failure replay. The [source tests](../tests/vln-host.test.ts) include comparing two identical wrappers with different tracked files and rejecting a revision that changes during a run.

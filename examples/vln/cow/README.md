# CoW-Search on the EvoTerra rover

Give the simulated rover a single sentence such as “找到这个蓝色板子”. It receives no map, seed, goal coordinates, waypoint coordinates or further directions. The evaluator can still draw the reference for the person watching. The controller's default behavior is to park in front of the sign. Use **Say where to park** or `--parking` to include that instruction explicitly.

## Run the installed example

Start [VLN Drive](../../../Start-VLN-World.cmd) or run `npm.cmd run dev` in the project root. Open [the grassland search](http://127.0.0.1:5173/?drive&lang=zh&seed=42&biome=Grassland&agent=local%2FCoW-Search&base=field&prompt=goal&far&search). Use the port printed by the server. Check that **CoW-Search** is B, click **Check B**, then run. Select **Single policy** to skip the comparison. The first Python import and weight load can take a few seconds. In Chinese the relevant controls are **自然找物**, **跨区长线** and **把标牌放在初始视野外**.

PowerShell from the project root, with Node.js 24, installed npm dependencies and Chrome:

```powershell
npm.cmd run world -- --agent CoW-Search --baseline field --scenario world --biome Grassland --seed 42 --weather Clear --prompt goal --goal pad-blue --far --search --rounds 1 --steps 160 --lang zh --bundle
```

Omit `--search` to use the standard sign layout. To test your wording, keep the corresponding goal selected and add `--instruction "帮我找一下蓝色的板子，到了就停进前面的圈里。"`. A successful drive requires a STOP with the rover within 1.65 m of the circle center after braking. The map and reported distances belong to the evaluator. See the [Drive protocol](../../../docs/WORLD.md) for the exported data and replay.

## Install in another checkout

This is an optional Windows CPU example tested with CPython 3.13. Use a trusted Python 3.13 interpreter and Git. Run once from the project root. The installer preserves any existing registered folder.

```powershell
py -3.13 examples/vln/cow/install.py
```

If the default policy interpreter differs, select the dedicated interpreter before starting the server or CLI in the same terminal:

```powershell
$env:EVOTERRA_PYTHON = (Resolve-Path ".local/vln-cow-env/Scripts/python.exe").Path
```

The installer uses `.local/vln-cow-env` for pinned CPU inference dependencies. It downloads the [official CoW source](https://github.com/real-stanford/cow/tree/9f218e939de186cac9d7c28964a3e4ac56599216) and the OpenAI CLIP ViT-B/32 checkpoint (about 338 MiB) into `.local/vln-sources`, verifies the model hash and stages the required source files, adapter and weight in `algorithms/vln/CoW-Search/`. Allow room for the package environment and both local copies of the checkpoint. `--offline` stages from an already prepared cache. No simulation data are sent to a model service. The external source and weights stay local and are excluded from Git.

## What the controller does

1. A small parser extracts blue, orange and green sign names in Chinese or English at the initial callback. It supports an ordered pair of colors. With no known color it stops. Color words are interpreted as sign requests, including in ambiguous sentences. There is no general understanding of negation, arbitrary objects, route language or unrestricted dialogue.
2. [CoW's ClipPatch](https://github.com/real-stanford/cow/blob/9f218e939de186cac9d7c28964a3e4ac56599216/src/models/localization/clip_patch.py) supplies the visual and text encoders and patch votes. This adapter proposes colorful regions, scores crops against sign colors and backgrounds and tracks a match for up to seven more decisions. Tiny signs, fog and similarly colored objects can cause misses or false matches. Scores compare a fixed set of labels and are not calibrated probabilities.
3. An EvoTerra controller searches by turning and moving, projects RGB-D observations into a local steering frame, remembers a recent bearing, steers around visible obstacles and estimates the parking circle. It uses the simulated camera mount and station geometry. It requests RGB and depth in millimeters, plus the base motion feedback. LiDAR is disabled.

The [CoW paper](https://arxiv.org/abs/2203.10421) concerns language-driven zero-shot object navigation. This adapter uses the published localizer with a different search policy, motion model and stopping rule. Scores here describe the adaptation in this simulator. Seed 42 was used during development. Use unseen seeds and report failures for any generalization study.

## Check a recording

The normal CLI verifier replays physics and checks stored sensor hashes. To additionally recompute the CoW actions from the recorded RGB-D packets, replace the ID with your own and choose a new output file:

```powershell
& ".local/vln-cow-env/Scripts/python.exe" -B examples/vln/cow/audit.py world-YYYYMMDDTHHMMSSsssZ-xxxxxxxx trace.json
```

The checker requires the same adapter and assets recorded for that run. It calls the instruction hook once, verifies the original RGB and depth digests and compares every predicted action. Its JSON trace lets you inspect which steps used CLIP, tracking, obstacle avoidance, remembered direction or braking. The original recording is read-only.

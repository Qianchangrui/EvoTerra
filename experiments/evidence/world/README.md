# VLN Drive recordings

[Open the interactive 24-trial report](../../../public/assets/world-report.html) · [Aggregate JSON](results.json) · [Per-controller CSV](summary.csv) · [Using the system](../../../docs/WORLD.md)

These are local simulation runs of shipped example controllers. No user checkpoint, pretrained foundation model, remote inference service or physical robot participated.

## First comparison

The CLI ran eight trials per scene on 26 December 2026 UTC, from seed 42, with Chinese route instructions, changing station colors, a 64-action budget, Medium rendering and 10× requested playback. It used Chrome 159.0.8154.113 with a 1440 × 960 viewport. Each paired trial used the same initial world, vehicle and instruction. A ran first. B's endpoint supplied the next start in continuous mode. Both controllers received basic motion values. [A](../../../examples/vln/odometry.mjs) integrated motion and parsed the initial prompt. [B](../../../examples/vln/field.mjs) additionally looked for station colors and used depth. They are hand-written policies. Their inputs and control logic both differ.

```powershell
npm.cmd run world -- --agent field --baseline odometry --scenario all --rounds 8 --cycle --cycle-goals --steps 64 --lang zh
```

| Scene | A success | B success | A / B mean SPL | A / B final error in m | A / B ever entered |
| --- | ---: | ---: | ---: | ---: | ---: |
| Room | 5/8 | 8/8 | 0.622 / 0.972 | 1.37 / 0.67 | 5 / 8 |
| Streaming world | 6/8 | 8/8 | 0.744 / 0.926 | 1.74 / 0.74 | 6 / 8 |
| Changing world | 4/8 | 6/8 | 0.470 / 0.699 | 2.28 / 1.58 | 4 / 7 |
| Pooled | 15/24 | 22/24 | 0.612 / 0.866 | 1.80 / 1.00 | 15 / 23 |

Success was 62.5% for A and 91.7% for B. Both succeeded on 15 trials, B alone on seven, A alone on zero and neither on two. B had 11 contact onsets in three tasks. A had six in four tasks. B's mean nDTW was 0.707 versus 0.715 for A. Better parking success can coincide with less agreement with the initial route. Each per-role summary weights trials equally.

The room reuses three layouts. The streaming set covers each starting biome once. The changing scene continued through six shared endpoints and used a new start before its fourth task after the third endpoint had no available route. These 24 samples are small and correlated. No statistical significance, held-out performance, gain attributable specifically to a sensor or real-world transfer is established.

### Inspect both B failures

- **Changing 3** ended on the 64-decision limit, 6.47 m from the target, with a closest approach of 5.02 m. There were eight contact onsets and 14 queries without a valid reference. Review the first contact and the subsequent steering decisions. The third task remains in the denominator.
- **Changing 6** entered the goal region and stopped outside it. The closest distance was 1.30 m, final error 1.89 m and the station tolerance 1.65 m. The [single-trial ZIP](missed-stop.zip) opens in the live and portable viewers. This is a useful case for inspecting braking.

## Repeat and interface checks

The three-scenario UI button repeated the same selection at 1500 × 988. [Repeat fingerprints](repeat.json) cover both agents' 48 traces, including input hashes, recorded commands, every tick of motion, references and events. Wall-clock inference latencies and run identifiers are excluded from comparison. The 24 paired trials completed in 100.659 wall seconds in this repeat on the [local test machine](../../../docs/VALIDATION.md). The complete primary and repeat exports independently replayed 987 decisions, 32,370 physics ticks, 987 initial or updated references and 908 PNG inputs per export. Counts include all attempts to compute a reference, including blocked attempts. All 48 physical trajectories and corresponding prediction records matched. Both runs used this machine's renderer. Frame agreement across different GPUs or software versions is untested.

A [separate paired trial](lidar.zip) compared the same JS station controller as A to the [Python rover](../../../examples/vln/rover.py) as B. Both got the same initial RGB and depth pixels. Only B received LiDAR, with 14 scans of 108 rays. The [Depot quick run](depot-quick.html) used exactly these same two entry-file hashes in VLN Lab. Each solved one of six depot instructions. The Depot uses doors, gates, a different renderer and a route criterion. This check establishes that the same code can run on both surfaces. The task scores have different meanings and should stay separate. The [Lab recording](depot-quick.json.gz) is importable in the Lab viewer.

## Continuous run

[Open the 100-trial report](../../../public/assets/world-100.html) · [CSV](endurance.csv) · [Recorded grades, settings and replay counts](endurance.json).

The Station RGB-D example ran 100 changing-world trials with a 64-action budget, Chinese instructions and rotating station colors. The first eight repeat the changing scene of the paired study. Their B action records, excluding latency, and trajectories match. Do not pool the two success rates. The example only sees its initial instruction, basic motion and RGB-D readings. It uses no LiDAR.

| Trials | Entered the region | Stopped successfully |
| --- | ---: | ---: |
| 1–20 | 19 | 18 |
| 21–40 | 16 | 16 |
| 41–60 | 11 | 9 |
| 61–80 | 18 | 16 |
| 81–100 | 13 | 12 |
| Total | 77 | 71 |

The 29 failures include 13 wrong stops, ten exhausted budgets and six missed stops. SPL averaged 0.648, final error averaged 1.92 m and the vehicle traveled 1,639.85 m in 1,332 simulated seconds. Contact occurred in 27 trials with 119 distinct onsets. Nineteen failed trials had contact. This association does not establish a failure cause.

Of 99 transitions, 91 resumed directly from the prior endpoint. The previous endpoint yielded no usable route before trials 4, 27, 36, 42, 45, 55, 86 and 97. Each received a fresh start, with the previous score retained. There were 76 distinct command strings. Outcomes share state, initial conditions and goal templates. The 71% success rate describes this run only.

The longest sequence of failures spans trials 47–51. In [trial 47](../../../docs/world/blocked.png), the first blocked plan occurs before decision 14, nine contacts were counted and the closest approach was 6.09 m. In trial 51 the rover entered the target region during decision 19. It reached 1.17 m from the center and finished at 1.84 m, beyond the 1.65 m limit. The first case suggests inspecting control near an obstacle. The second suggests checking how stopping distance is estimated.

Replay verified 2,488 decisions and reference queries, 79,920 physics steps and 4,976 camera files. Of the reference queries, 2,069 found a path, 351 started outside the grid's traversability constraints and 68 had no connected path within the search window. All 100 initial reference paths were available. The rover received no route corrections. To collect another run from the project root in Windows PowerShell, use the following command.

```powershell
npm.cmd run world -- --agent field --scenario changing --rounds 100 --mode continuous --cycle-goals --steps 64 --seed 42 --lang zh --bundle
```

## Verify

```powershell
npm.cmd run verify:world-evidence
npm.cmd run verify:world-evidence -- ".local/EvoTerra-World-24.zip" ".local/EvoTerra-World-24-repeat.zip" ".local/EvoTerra-World-100.zip"
```

The first command checks the shipped aggregates, code fingerprints, single-trial recordings and the Depot comparison. The second also verifies all three external raw archives when available. Any of these archive paths can be passed individually. The full ZIPs and live run directories stay outside the source archive. A [fresh collection can be packaged](../../../docs/WORLD.md#command-line) from any CLI summary and its corresponding run folders. The verifier checks recorded camera bytes against the action packet hashes, reruns vehicle dynamics and LiDAR, reconstructs handoffs and recomputes scores. It does not execute the original algorithm or regenerate pixel values from WebGL.

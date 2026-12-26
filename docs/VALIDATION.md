# EvoTerra validation record

[Overview](../README.md) · [Evidence index](../experiments/evidence/README.md) · [Methods](../RESEARCH.md) · [Controls](USAGE.md)

Measurements are from local executions on 25 December 2026 UTC. Simulation time is the number of physics steps divided by 60. Wall time is measured by the host. Generation sweeps, cache pressure tests and physical drives have different units. Only physical drives enter navigation statistics.

## Continuous world

On 26 December 2026 UTC a [separate Vitest run](../experiments/evidence/continuous-tests.json) passed 125 tests in 23 files. The [continuous navigation tests](../tests/continuous.test.ts) check turns, scores and report formats. The [import tests](../tests/model-import.test.ts) check the local package protocol. These counts describe software checks and do not measure navigation performance.

Run `npm run build` and `npm run test:continuous-browser` to exercise a 3D click, a map click, a Drive handoff, interrupted and resumed prompts, and report downloads. The [browser test](../scripts/browser-continuous.ts) generates a 101 MiB transfer fixture and uses a scripted agent to test the interface. For a model evaluation, use the [continuous world guide](CONTINUOUS.md) with a trusted local policy and inspect each exported turn.

## VLN Drive

The [world evidence](../experiments/evidence/world/README.md) documents 24 matched trials, both failures of the station camera example, the repeat at a different viewport, and two input configurations on both platforms. The reference A* search agreed with a separate Dijkstra implementation on 40 small grids, including ordered waypoint cases. The [physics tests](../tests/world.test.ts) also cover dynamic closures, doorway clearance, stream isolation, weather, rollover checks and external actions. The [host tests](../tests/world-host.test.ts) exercise requested inputs, unsupported modalities, cumulative reports, cancellation, and failed processes.

The [browser check](../scripts/browser-world.ts) selects the same temporary entry on both surfaces, steps a paused rover, checks that changing the spectator view does not modify the action trace, verifies snow at two window sizes, checks a handoff, stops an open-ended series and replays downloaded data. It also checks a three-scene batch, a cross-region route, free text without a grade and corrupted input rejection. The [Chrome log](../experiments/evidence/world/browser.json) covers 22 finished trials and 271 actions, including deliberately failed and unscored commands. The checks reorder a cancellation ahead of the load request and interrupt a series after writing its third receipt but before delivery to the browser. The first case leaves no score. The second retains three scores.

The [offline test](../scripts/check-offline.mjs) opens two world recordings and filters the 24-trial and 100-trial reports without launching a model. Run `npm run verify:world-evidence` to check the shipped data. The [local unit test record](../experiments/evidence/tests.json) contains 107 passed tests across 21 files with none skipped. The [continuous-run review](../experiments/evidence/world/README.md#continuous-run) checked 100 drives, including the full reconstructed world and vehicle state at all 91 endpoint handoffs. A negative test changed the next weather time and kept the same pose. Verification rejected the altered handoff.

## VLN Lab

The [recording index](../experiments/evidence/vln/README.md) separates evaluation, its repeat, an additional wording probe and interface checks. Replaying all six example records checks 90 paired commands including repeats, 4,838 policy observations and 155,940 physical ticks. Use `npm run verify:vln-evidence` to repeat this check. The [current test record](../experiments/evidence/tests.json) covers both the original console and VLN Lab. The [adapter and metrics guide](VLN.md) describes what these checks can establish.

## Original exploration acceptance checks

Each outcome below describes a specific executed check. A pass applies to its stated conditions. Individual measurements, negative results and reproduction commands follow.

| # | Check | Observed outcome and evidence |
| ---: | --- | --- |
| 1 | Autonomous launch | **Pass.** Seed 42 chose a frontier on the first 0.1 s scan. An uninterrupted 110 s [drive](../experiments/evidence/probes.json) reached 9 goals, sensed 4,066 m² and traveled 166.00 m without an operator goal. |
| 2 | Static avoidance | **Pass.** With a 3 × 2 m crate at (0, −6) before the first scan, A* selected (−4, −12). The rover passed the crate, reached the 1.5 m goal radius after 7.6 s and had zero contacts. Travel was 13.62 m and endpoint error was 1.32 m. [Physical test](../tests/autonomy.test.ts) |
| 3 | Dynamic replanning | **Pass.** At 0.8 s a physical barrier closed the D* Lite path at (−5, −8). The route remained unchanged until the next observation. At 0.9 s a retained search repaired it. At 10.0 s the original (−8, −11) frontier was within 1.29 m after 16.15 m of travel, with zero contacts. [Before/after paths and logs](../experiments/evidence/probes.json) |
| 4 | Dead ends | **Pass.** Five physical widths per branch, 2.860–3.244 m, all produced a dead-end observation and a reverse of at least 0.85 m by 1.3 s. The largest absolute width error was under 0.014 m. [Fifth start](http://127.0.0.1:5173/?case=passage&pause) |
| 5 | Continuous streaming | **Pass.** The 110 s drive crossed 7 chunk boundaries and created 22 chunks. The [seam test](../tests/stream.test.ts) compared all 33 shared mesh vertices in each of eight starts, advanced the load window through 13 diagonal changes and revisited the origin. |
| 6 | Seed reproducibility | **Pass.** Independent generators produced equal initial obstacle records in each starting biome. The [terrain tests](../tests/land.unit.test.ts) and [benchmark signatures](../experiments/evidence/paired.json) cover geometry. Matching a trajectory also requires settings, state and interventions. |
| 7 | Observation boundary | **Pass.** A wall 2.5 m from the scanner hid the cell behind it. Tests check prohibited direct imports, a cloned policy packet, bounded outputs and identical paused snapshots across camera and map switches. [Boundary tests](../tests/boundary.test.ts) · [Browser checks](../experiments/evidence/browser.json) |
| 8 | Reactive curriculum | **Pass.** Five scored physical dead ends moved the targeted Narrow share from 20% to 42.86%. The adaptive branch produced 18 qualifying physical layouts following unmodified starts and 55 following enclosures at the same 312 locations. [Width-rule investigation](../RESEARCH.md#does-a-targeted-draw-produce-a-narrow-passage) |
| 9 | Fixed curriculum | **Pass.** Both fixed histories produced identical geometry records, 9 qualifying passages out of 312 and 400 Narrow recipes out of 2,000 draws. The 2,000 samples are recipes. [Generation probe](../scripts/probes.ts) |
| 10 | Parameter learning | **Pass.** Nine 12 s windows in 110 s changed the contextual arm counts, means and selected profiles. The [anti-stalling test](../tests/autonomy.test.ts) assigns −1 to a stationary action even with artificially high reported coverage. [Recorded updates](../experiments/evidence/probes.json) |
| 11 | Persistence | **Pass.** JSON reconstruction at 110 s retained 4 incidents, all 9 updates, both adaptive tables and map counts, then advanced to 112 s. Chrome exercised auto restore, manual save/load and snapshot import. The three 42 s [continuations](../experiments/evidence/README.md) also reconcile carried counters. |
| 12 | Independent comparison | **Pass.** Each of two [benchmark executions](../experiments/evidence/paired.json) used 24 training and 32 evaluation episodes. Across repeats, all non-timing rows agreed. Fixed A* led on mean observed area. [Repeat](../experiments/evidence/repeat.json) · [Held-out CSV](../experiments/evidence/paired.csv) |
| 13 | Continuous operation | **Pass.** A paced Node process and a separately rendered Chrome session each exceeded 1,800 wall seconds. Independent accelerated trials are listed under [endurance](#endurance). A simulated day provides no 24-hour wall-time guarantee. |
| 14 | Interactive browser | **Pass.** Chrome loaded the production site. Playwright exercised six views, eight biome starts, four compact widths, three map layers, physical interventions, settings, storage, replay, archive, benchmark, both studies and exports. There were 39 named captures, zero console/page errors and one distinct initialization warning. [Browser log](../experiments/evidence/browser.json) · [Gallery](GALLERY.md) |
| 15 | Toolchain | **Pass.** Local dependency installation, strict TypeScript, Vite production build, and 59 tests across 16 files completed successfully. [Original Vitest results](../experiments/evidence/v1-tests.json) · [Build commands](../CONTRIBUTING.md) |
| 16 | Resource limits | **Pass within the measured window.** Resource checks accompany every health sample. A separate [capacity run](../experiments/evidence/capacity.json) passed both cache limits, confirmed eviction and released all streamed colliders. Disk journals grow with activity. |
| 17 | Evaluation isolation | **Pass.** Training seeds 1049, 2099 and 3721 are disjoint from 81013, 87481, 91283 and 99497. All eight combinations shared initial scene digests per held-out seed. Each clone's bandit and curriculum digest matched before and after evaluation. [Split logic](../src/experiments/protocol.ts) · [Frozen-state test](../tests/protocol.test.ts) |

## What the checks establish

- **Search.** Besides actual drives, [250 changed-graph queries](../tests/planners.test.ts) move the start, perturb edge costs and block cells. D* Lite reuses the search after the first query. Reachability and minimum costs agree with an independent A* implementation. Tie-breaking can produce different physical drives.
- **Mechanics.** A dry launch ran for 120 ticks after 60 settling ticks. At each of three speed commands, a comparison of four friction coefficients checked identical body, velocity and wheel states at the brake command. Only the friction coefficient changed. Stopping means a horizontal speed below 0.05 m/s for 30 successive ticks. Distances refer to the first qualifying tick. The floor is flat, drag is 0.046, and the tests are simulated. [Tick data](../experiments/evidence/braking.json) · [Summary](../experiments/evidence/braking.csv)
- **RGB-D.** Chrome exported 512 × 288 RGB and axial depth plus a colored PLY. On a known flat warehouse patch of 3,600 pixels, absolute height residuals after back-projection were 0.137 mm at the median and 0.277 mm at the 95th percentile. The PLY contained 112,677 vertices. This checks the projection, units and export on one surface. It does not validate real sensor accuracy or make depth part of the policy. [Projection check](../scripts/depth-check.ts)
- **Map access.** The validation flood and ground-truth view can access geometry. The environment evaluator can count nearby event and traffic exposures. Neither provides a route to the pilot. Default ideal pose, wheel contacts and local terrain measurements are explicit inputs. The import and occlusion tests are software boundary checks, with no security sandbox for arbitrary plug-ins.
- **Stalls.** The [two captured failures](../RESEARCH.md#two-recorded-stalls) informed design. Physical continuation from the forest checkpoint gained 516 m² and five goals in 120 s versus zero for the shorter recovery strategy. The boulder checkpoint gained fewer square metres with exit search. Only 3 of 8 separate development pairs gained area. A controller completing a maneuver can still fail to restore exploration.
- **Development server.** The entire interactive suite also ran against port 5173. The [development browser report](../experiments/evidence/browser-dev.json) contains the same 39 named views and no errors. The [recording](media/drive.webm) lasts 78.48 s. Chrome decoded all 20 [gallery images](../experiments/evidence/media.json) and sought to eight points in the recording.

| Measured launch speed | Stop at μ = 0.93 | μ = 0.45 | μ = 0.22 | μ = 0.11 |
| ---: | ---: | ---: | ---: | ---: |
| 0.979 m/s | 0.220 m | 0.220 m | 0.260 m | 0.434 m |
| 1.957 m/s | 0.612 m | 0.629 m | 0.916 m | 1.639 m |
| 2.936 m/s | 1.167 m | 1.239 m | 1.962 m | 3.526 m |

## Cache and disposal test

The [capacity script](../scripts/capacity.ts) loaded 3,201 consecutive windows of 9 chunks and generated 9,609 distinct chunks. An independent grid received one address per chunk to exercise the bit masks. No simulated robot motion, navigation reward or sensor readings were generated by this test. Counts were checked on each window. The script recorded a sample every 100 changes. At saturation 8,192 generation recipes and 4,096 mask tiles remained. Maximum simultaneous shapes and bodies were 351 and 10. The origin had been evicted. Revisiting added nine chunks, with recipe count still capped. Re-reading a retained cell did not raise the observed counter. Re-reading the evicted cell raised it by one. After detaching the final nine chunks the world contained one body and one collider, both belonging to the rover.

The limited archive makes very old revisits count as new area. Disk retention is a separate operator responsibility. Keep checkpoints paired with the corresponding journals when archiving long experiments.

### Working map and archive

The [frontier tests](../tests/frontiers.test.ts) cover negative tile coordinates, the signed high bit of a row mask, the independent visit plane, and the distinction between historic observations and current reachability. The ranking fixture presents a stale approach in front of the rover and a fresh alternative behind it. With the history option the second target is selected. Neither scorer permits the search to enter an evicted tile. A saved session restores the selected option. Earlier version 1 snapshots default to the original behavior.

Two [independent executions](../experiments/evidence/frontiers-repeat.json) of the [development comparison](../RESEARCH.md#frontier-history-comparison) matched on 16 episodes and all 2,880 ten-second readings. These are deterministic repeats of the same world seeds. The experiment still has eight independent pairs. The main [held-out comparison](../experiments/evidence/frontier-default.json) was rerun with Local scoring, confirming all train and test movements were unchanged in the recorded summaries.

### Geometry audit after an edge-case correction

An additional [spatial check](../experiments/evidence/spatial.csv) exposed a disconnected center at seed 76006, chunk (32, 1). A final cleanup pass now runs on zero-score chunks. The [regression](../tests/generate.unit.test.ts) checks that connected exits and the three wall pairs survive. A full [pre/post audit](../experiments/evidence/geometry.json) reconstructed every retained chunk in the six-hour and one-day runs from its actual recipe, including meshes and initial obstacles. All 470 and 1,258 recipes were still cached. The complete geometry fingerprints matched between the staging and corrected generators. Minimum connectivity scores were 0.667 and 0.647 respectively. These long runs predate that isolated fallback. Their chunks never entered it.

All 56 [post-correction training and evaluation rows](../experiments/evidence/post-fix.json) matched the earlier measured drive outcomes apart from timing. The separate seed 42 reference captured 92,000 control steps on both versions, with identical values of the selected counters. The site was rebuilt and the compiled offline archive was retested. Use `npm run verify:geometry -- path/to/run` to regenerate a fingerprint of the static geometry still represented in a checkpoint. Runtime actor positions and temporary events are outside this fingerprint.

## Local reference system

Windows 11 Home 10.0.26300, Intel Core Ultra 7 155H (16 cores / 22 threads), 31.5 GiB usable RAM, Intel Arc Graphics driver 32.0.101.8991, Chrome 159.0.8154.113 with ANGLE Direct3D 11, Node 24.18.0 and npm 11.16.0. The desktop was 2880 × 1800. The browser performance viewport was 1440 × 900 at device scale factor 1. The laptop ran several checks concurrently. Timings depend on power, load, viewport and display scheduling.

The Rapier compatibility package emits one WASM initialization deprecation warning. Vite reports two ignored module-level directives in Lucide's client modules. Type checking and production bundling completed. The CI definition covers Windows and Ubuntu. Hosted GitHub Actions were not run. No external service is needed at runtime.

### Clean source rehearsal

The staging archive was checked by hashing each file before and after compression and after extraction. It contained no dependencies or previous build. From that directory, npm installed 73 packages and reported zero vulnerabilities in this invocation. npm 11 also warned about the esbuild postinstall script with no explicit allow-list entry. The launcher, local dependency list, build, tests and executions all returned zero. No global npm policy was changed.

An [hour at seed 42](../experiments/evidence/hour.json) took 61.84 wall seconds inside the simulator. It traveled 5,081.21 m, observed 42,554 m², arrived 212 times and recorded 81 contacts. The [60 s continuation](../experiments/evidence/hour-next.json) added 87.11 m and 35 m² with no new arrival. A CLI session restored four open follow-ups, including three maneuvers that had already finished. The [step log](../experiments/evidence/install.jsonl) reports elapsed process times including startup. This rehearsal predates the final documentation and evidence additions.

### Browser performance

These are ten readings of the application FPS counter per condition, about 1.03 wall seconds apart. Chrome ran without a visible window, using hardware WebGL 2. Short launch measurements can be display-limited. In particular the small difference between Medium and High should not be interpreted as a ranking. Low and Research deliberately limit rendering. [Raw samples and elapsed times](../experiments/evidence/rendering.json)

| Graphics | Camera | Requested rate | Mean frames/s | Sample range |
| --- | --- | ---: | ---: | ---: |
| Medium | Follow | 1× | 118.9 | 112–120 |
| High | Follow | 1× | 119.3 | 113–120 |
| Low | Follow | 1× | 30.0 | 30–30 |
| Medium | Sensors | 1× | 106.0 | 78–120 |
| Research | Follow | 10× | 5.0 | 5–5 |

A separate Research-mode sweep compared two simulation-clock readings over approximately 6.25 wall seconds at each speed. Requests of 0.5×, 1×, 2×, 5× and 10× yielded 0.496×, 1.008×, 2.000×, 4.991× and 9.951×. UI clock quantization and scheduling explain small deviations. Physics never changes its 1/60 s timestep. Browser background execution remains subject to throttling.

A [second measurement](../experiments/evidence/rendering-history.json) after adding the history map and frontier comparison on the same laptop reported 120.0 FPS for Medium Follow, 119.9 High, 30.0 Low, 120.0 Medium Sensors and 5.0 Research. The five playback ratios in the second run were 0.496×, 0.992×, 2.000×, 4.988× and 9.950×. The history map was available and closed during these measurements. Desktop figures are short samples on this machine with hardware acceleration.

### Portable edition

After extracting the compiled package, the [offline test](../scripts/check-offline.mjs) started its dependency-free Node server, negotiated a second port when the first was occupied, and loaded the site in Chrome. It verified motion without a goal click, loaded the passage and frontier studies, stepped all four saved cases, checked that source and checkpoint files were unavailable and counted 15 local HTTP paths. There were no external HTTP requests or browser errors. [Recorded result](../experiments/evidence/offline.json)

## Repeating the checks

Run these from the project root using Node 24. On Windows PowerShell use `npm.cmd` for each npm command. Browser checks locate installed Chrome by default. [Contributing](../CONTRIBUTING.md) describes optional Chromium setup.

```sh
npm ci
npm run build
npm test
npm run test:browser
npm run test:offline
npm run verify:media
npm run verify:evidence
npm run probes
npm run passages:study
npm run braking
npm run capacity
npm run benchmark
npm run recovery:study
npm run recovery:cases
npm run frontiers:study
npm run frontiers:study -- --desert
npm run measure
```

The next group includes two commands that each take about half an hour of wall time. By default each drive has its own output folder. For a finished run, supply its actual path to `npm run verify:run -- path/to/run`. The shipped [evidence index](../experiments/evidence/README.md) identifies each compact artifact. Full motion and event journals remain in local run directories.

```sh
npm run simulate -- --seed 42 --duration 1830 --pace 1 --interval 30
npm run soak:browser -- --duration 1805 --interval 30 --speed 5
npm run simulate -- --seed 77 --duration 21600 --interval 120
npm run simulate -- --seed 31415 --duration 86400 --interval 300
npm run verify:day
npm run simulate -- --resume experiments/evidence/passage.json.gz --duration 42
npm run simulate -- --resume experiments/evidence/forest.json.gz --duration 42
npm run simulate -- --resume experiments/evidence/pinned.json.gz --duration 42
```

## Endurance

**A specific failure during the one-day drive.** From simulation second 84,300 through 85,200 the rover traveled another 835.08 m, reached 11 frontiers, crossed 40 chunk boundaries, generated zero new chunks, and had 31 contacts. Observed area remained 639,690 m² throughout those four sampled instants. The 75 reward windows in that interval added zero observed area. Rotation and motion through familiar cells can still reach goals. The next sample gained 390 m². [Health trace](../experiments/evidence/accelerated-day.jsonl) · [Window records](../experiments/evidence/revisit.jsonl)

Twenty-two of the 75 windows still had positive reward. The mean across all 75 was −0.405. The policy can earn credit for real progress, new wheel positions or reached goals in areas already observed from a distance. Preventing a stationary reward exploit leaves this second failure mode open. A new evaluation should test whether an explicit sustained coverage term improves it without driving more contacts.

A separate instrumented drive started from an empty map. Its selected counts matched all 288 original observations at 300 s intervals. It assigned 8,287 targets, including 2,148 whose 4 m disk contained no new observations according to the retained map. In the 900 s interval, 40 of 48 assigned targets had no unseen cells in the disk. The 12 s samples extend the observed plateau to at least 1,020 s (84,288–85,308). These observations and the two [restart branches](../RESEARCH.md#one-desert-case-three-different-trajectories) answer separate questions. A cold restart can disrupt an existing loop even when the controller rule stays unchanged.

The release replay (`npm run verify:day`) took 956.77 wall seconds for 86,400 simulation seconds. It passed all 288 original checks. Its [8,287 assignment records and 7,200 twelve-second samples](../experiments/evidence/day-coverage.json.gz) matched the first instrumented drive exactly. Both checkpoints at second 84,300 agreed after excluding host timestamps, planner timings and the optional `archiveGain` flag, which was absent in the earlier checkpoint and false on replay. These are repeated measurements of one seed. They test reproducibility and add no independent worlds.

Health samples include the host and simulated clocks. Node records active chunk, body, collider, map, archive, journal-buffer, heap and resident memory counters. Chrome records the page heap, active geometry counts, program counts, renderer output and simulation counters. Page heap excludes the physics worker, GPU allocations and other browser processes. The first 20% of readings are discarded for median comparisons. Each window is one quarter of the remaining samples, rounded down. Plateaus are lower bounds based on consecutive unchanged observations.

| Run | Seed | Samples | Wall seconds | Simulation seconds | Ratio | Observed m² | Distance km | Arrivals | Contacts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Node · 1×](../experiments/evidence/real-time.json) | 42 | 61 | 1,830.17 | 1,830 | 1.00× | 26,231 | 2.63 | 127 | 38 |
| [Node · six hours](../experiments/evidence/accelerated-6h.json) | 77 | 180 | 475.54 | 21,600 | 45.42× | 215,629 | 29.32 | 1,091 | 551 |
| [Node · one day](../experiments/evidence/accelerated-day.json) | 31415 | 288 | 1,386.65 | 86,400 | 62.31× | 640,345 | 113.35 | 4,111 | 2,221 |
| [Chrome · 5×](../experiments/evidence/browser-soak.json) | 42 | 61 | 1,805.25 | 9,023.0 | 5.00× | 91,895 | 12.52 | 473 | 287 |

The two accelerated runs have no pacing cap. The one-day duration means 5,184,000 physical steps. Both longer-than-30-minute wall tests ran for their full budgets. Chrome used Research graphics and a separate production build with the same physics, sensor, mapping, evaluation and control paths. This endurance session began before the final passage-study tab and compact dialog refinements. The separate UI exercise and portable launch tests cover those changes. The last Chrome measurement can precede the final screenshot by a fraction of a second.

| Run | Memory type | Min–peak MiB | Early → late median MiB | Shapes | Bodies | Peak local cells | Peak masks | Peak recipes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Node · 1×](../experiments/evidence/real-time.json) | Process RSS | 101.38–204.73 | 145.64 → 200.13 | 95–260 | 1–9 | 10,321 | 50 | 74 |
| [Node · six hours](../experiments/evidence/accelerated-6h.json) | Process RSS | 158.00–331.36 | 310.16 → 315.17 | 83–332 | 1–13 | 10,462 | 343 | 470 |
| [Node · one day](../experiments/evidence/accelerated-day.json) | Process RSS | 205.74–364.34 | 341.09 → 360.55 | 81–351 | 1–13 | 10,485 | 966 | 1,258 |
| [Chrome · 5×](../experiments/evidence/browser-soak.json) | Page JS heap | 11.35–36.32 | 22.28 → 19.92 | 90–297 | 1–10 | 10,489 | 152 | 222 |

All samples retained nine chunks. Maximum live log size was 160 entries. Peak in-memory incident and geometry replay counts were 240 and 24. The Chrome run recorded 73–76 active geometries, 20 programs at peak and one texture. The page rendered at a median 5.0 frames/s in the last window. The one-day drive crossed 5,184 chunk boundaries. Node RSS includes reserved allocator pages and can increase while V8 recycles heap. Bounded object counts and these traces give finite observations. They cannot rule out slower leaks or predict indefinite runtime.

| Headless drive | Incidents | Unknown causes | Missing widths | Immediate recovery | Resumed at +30 s | Policy updates | Scored exposures |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Node · 1×](../experiments/evidence/real-time.json) | 87 | 52 | 56 | 98.9% | 73 / 86 (84.9%) | 152 | 162 |
| [Node · six hours](../experiments/evidence/accelerated-6h.json) | 1,220 | 715 | 777 | 94.3% | 810 / 1,219 (66.4%) | 1,800 | 1,382 |
| [Node · one day](../experiments/evidence/accelerated-day.json) | 4,981 | 2,392 | 3,786 | 90.9% | 2,606 / 4,979 (52.3%) | 7,200 | 6,443 |

At the end of the simulated day, 4,111 goals had been reached and 4,176 abandoned. The incident log contains 0 scored upright resets. No sampled width attributed to Narrow fell below the chassis width. The cache held 36 directly targeted and 7 retested recipes with a width derived from measured failures. Counts of retained recipes give no guarantee of passage traversal.

The longest equal-area span in the one-day trace was 900 s (84,300–85,200). The corresponding equal-goal span was 600 s (900–1,500). These lower bounds come from 300 s samples. A recovery action can complete while exploration remains stalled. The stricter column requires at least 5 m net displacement and 25 m² new observations in the 30 s follow-up. Incomplete windows do not enter this denominator.

### Cross-runtime replay

A third, unpaced Node process started with empty state at seed 42. For each reported reading, the [comparison](../scripts/clock-parity.ts) takes the exact control interval at 10 Hz. It checks 15 counters, including observed area, arrivals, distance, contact onsets, policy trials, chunk activity and mapping state sizes. Distance has a 0.000001 m tolerance. All other selected fields require exact equality.

- Paced Node matched 61 of 61 reported instants. Maximum distance discrepancy was 0.00000000 m.
- Chrome matched 61 of 61 reported instants. Maximum distance discrepancy was 0.00000000 m.

These checks concern reported counters at sampled instants. They do not prove bitwise equality of every internal state or of reconstructions on other hardware. See the [aligned records](../experiments/evidence/clock-parity.json). Repeat with `npm run verify:clock`.

Raw health samples are provided for [paced Node](../experiments/evidence/real-time.jsonl), [six hours](../experiments/evidence/accelerated-6h.jsonl), [one day](../experiments/evidence/accelerated-day.jsonl) and [Chrome](../experiments/evidence/browser-soak.jsonl). All primary runs used separate, empty output folders.

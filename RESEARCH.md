# Research protocol and results

For visual language navigation on the original simulated vehicle see the [VLN Drive protocol](docs/WORLD.md), [interactive comparison](public/assets/world-report.html) and [evidence](experiments/evidence/world/README.md). A task begins with one frozen instruction. The evaluator keeps its own updated routes private. Keep these trials separate from exploration and the fixed depot evaluation. The bundled comparison varies both input modality and control logic.

For the separate instruction-navigation task see the [Depot v1 protocol](docs/VLN.md) and its [recordings and repeated comparisons](experiments/evidence/vln/README.md). The key distinction is between stopping at the destination and complying with the instructed route. Depot, autonomous exploration and controlled passage studies have different tasks and denominators. Report them separately.

EvoTerra tests two distinct mechanisms. A world generator can change which challenges will be encountered. A controller can change how it drives. Their effects need separate measurements. This repository reports engineering probes and a small paired benchmark, with no claim of a general learning advantage.

## Controlled configurations

| ID | During training, world generation | During training, robot policy |
| --- | --- | --- |
| A | Seeded base | Balanced |
| B | Adaptive | Balanced |
| C | Seeded base | Contextual UCB1 |
| D | Adaptive | Contextual UCB1 |

“Fixed” refers to the base distribution being independent of failure memory. Seeded traffic and physical events can still occur during training. For a valid comparison, use the command below instead of comparing dashboard screenshots from different drives.

```sh
npm run benchmark
```

The [protocol](src/experiments/protocol.ts) reserves the following split. The [driver](scripts/benchmark.ts) trains each planner and configuration independently. Budgets are measured in simulated seconds.

| Split | Scenes | Duration |
| --- | --- | --- |
| Training | 1049 Grassland, 2099 Forest, 3721 Snow | 120 s per scene |
| Held out | 81013 Grassland, 87481 Forest, 91283 Warehouse, 99497 Snow | 90 s per scene |

Each training sequence passes only its bandit and curriculum state to the next seed. Test episodes have fresh maps, bodies and counters. For every held-out seed, the driver verifies an identical digest of the initial nine chunks' geometry, recipes and obstacle data across all eight comparisons. Further streamed chunks use the same deterministic base distribution. The robot-relative event scheduler is disabled in testing. Moving actors supplied by the seed remain possible, with a physical clearance guard. Different routes can produce different traffic interactions.

Both adaptation mechanisms freeze on every test seed. Modes C and D choose the largest observed empirical mean in the current context, with Balanced as the unobserved-context fallback. Each episode receives a cloned state and checks the digest of both learning tables before and after execution. The CLI rejects train/test split mix-ups. The browser also forces reserved seeds to evaluation mode. Manual controls can invalidate a comparison, so only the scripted benchmark is reported here.

A and B deliberately coincide in the frozen test. The fixed driver carries no trainable vehicle state into evaluation. C versus D can reveal effects of training under a different distribution. The raw evidence includes all training rows so that training and evaluation outcomes stay separate.

## Paired results

Measured on Windows 11, Node 24.18.0, Intel Core Ultra 7 155H. The 24 training episodes and 32 held-out episodes took 81.14 wall seconds in this run. A [second process](experiments/evidence/repeat.json) took 80.52 s. They ran concurrently alongside endurance checks. All 24 training and 32 held-out rows agreed after excluding wall-clock planning latency and cumulative planner milliseconds. Area and distance are arithmetic means over four held-out worlds. Counts are totals. Time is weighted by planning calls. No confidence interval is implied.

| Planner | Mode | Mean observed m² | Mean m | Arrivals | Aborted | Contacts | Failures | ms / plan |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A* | A | 3,350.50 | 168.51 | 34 | 12 | 1 | 12 | 3.02 |
| A* | B | 3,350.50 | 168.51 | 34 | 12 | 1 | 12 | 2.43 |
| A* | C | 2,969.25 | 159.75 | 26 | 17 | 3 | 17 | 2.51 |
| A* | D | 2,744.25 | 118.30 | 22 | 12 | 2 | 13 | 2.85 |
| D* Lite | A | 2,941.00 | 151.43 | 25 | 15 | 3 | 17 | 3.80 |
| D* Lite | B | 2,941.00 | 151.43 | 25 | 15 | 3 | 17 | 3.96 |
| D* Lite | C | 2,730.75 | 140.53 | 18 | 16 | 1 | 16 | 3.68 |
| D* Lite | D | 2,954.50 | 135.81 | 24 | 12 | 7 | 14 | 3.68 |

See [per-seed results](experiments/evidence/paired.csv) and [training, signatures and aggregates](experiments/evidence/paired.json). The best observed mean area here was obtained by fixed A*. D* Lite D covered 13.5 m² more per episode than D* Lite A while recording four more contacts across the four scenes. This small sample cannot establish superiority. It also cannot separate warm-up, browser load or scheduler effects on latency. A deployment decision needs larger paired samples, an independent validation split and predefined safety criteria.

## Recovery comparison on separate development seeds

The rover can complete repeated turns inside a small basin. To test a response, `npm run recovery:study` compares its ordinary reverse/pivot behavior with a controller that can also select a sensed exit after repeated failures. This comparison is independent of the four held-out benchmark seeds. Each pair starts from matching geometry, base generation, the fixed Balanced profile and D* Lite. The event scheduler is disabled. Kinematic actors in the initial world can still move. Each episode gets 1,800 simulated seconds. Run order alternates by pair. The 16 episodes took 521.78 wall seconds in this capture. The exit count tracks explicit scan-selected waypoint exits. The separate transverse fallback has no waypoint.

| Initial biome | Seed | Baseline m² | Exit search m² | Baseline contacts / 100 m | Exit search contacts / 100 m | Exit selections |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Grassland | 61001 | 32,280 | 38,432 | 1.91 | 1.11 | 12 |
| Forest | 61002 | 31,150 | 30,743 | 1.51 | 1.18 | 10 |
| Desert | 61003 | 12,136 | 16,014 | 1.15 | 1.39 | 21 |
| Mountains | 61004 | 30,406 | 19,565 | 1.75 | 2.48 | 21 |
| Urban | 61005 | 21,202 | 41,500 | 6.92 | 1.37 | 5 |
| Warehouse | 61006 | 41,824 | 40,198 | 1.28 | 1.40 | 6 |
| Ruins | 61007 | 15,701 | 10,886 | 2.22 | 2.03 | 68 |
| Snow | 61008 | 25,180 | 24,800 | 1.36 | 1.52 | 10 |

Across all pairs, mean area rose from 26,234.88 to 27,767.25 m². Pooled contact rate fell from 2.15 to 1.54 per 100 m, arrivals rose from 648 to 704, and the sustained recovery rate rose from 62.2% to 70.0%. The mean longest gap between gains of 25 m² fell from 203.65 to 120.02 simulated seconds. The coverage criterion includes observation by rotation.

**Only three pairs gained area.** As a post-hoc sensitivity check, omitting Urban reverses the mean area difference (26,953.86 versus 25,805.43 m²) and leaves the pooled contact rates essentially equal (1.573 versus 1.564). The initial biome labels the start of a streamed world. Neither the location of later failures nor an effect specific to that biome follows from the label. One seed per biome, interacting trajectories and a single influential pair prevent a general conclusion. More exit choices did not consistently predict better outcomes.

Use the [full comparison](experiments/evidence/recovery.json), [CSV](experiments/evidence/recovery.csv) and [driver](scripts/recovery-study.ts) to inspect the budgets, first activation, longest gap and counters. Exit search is a fixed recovery heuristic. Both learning mechanisms were disabled.

### Two recorded stalls

These checkpoints come from **different development revisions** with seed 31415. One drive stalled near two boulders and a later drive entered a slot between two logs. Both were selected after observing failures. They are useful debugging cases and have no place in an independent estimate of improvement.

The [case driver](scripts/recorded-cases.ts) loads each full checkpoint twice, changes just the exit-search setting and advances for 120 simulated seconds per arm. The original pending maneuver can still complete. Actors, controllers, policy updates and further events all remain active. The [trace](experiments/evidence/cases.json) contains each second of physical motion. [CSV](experiments/evidence/cases.csv) contains the deltas from the checkpoint. No upright resets occurred.

| Checkpoint | Exit search | First arrival after resume | Arrivals | Added m² | Contact onsets | Final displacement |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [Boulders at 63,600 s](http://127.0.0.1:5173/?case=rocks&pause) | Off | 61.7 s | 2 | 799 | 8 | 32.56 m |
| Boulders | On | 81.5 s | 3 | 559 | 2 | 39.89 m |
| [Logs at 13,200 s](http://127.0.0.1:5173/?case=forest&pause) | Off | None | 0 | 0 | 7 | <0.01 m |
| Logs | On | 29.9 s | 5 | 516 | 2 | 41.60 m |

At the boulders the baseline reached a frontier earlier and observed more area. In the forest the exit-enabled rover indexed its wheels sideways and regained motion. This comparison changes the whole exit-search option, so it cannot isolate the independent contribution of each maneuver. Rebuilding physics and planning caches can also change a continuation relative to uninterrupted operation.

## Adaptive environment generation

[Failure memory](src/curriculum/failures.ts) separates events such as a collision, lack of progress, a loop, rollover, dead end or planning failure from hypotheses about friction, steepness, a narrow passage, change, dynamic obstacles or degraded sensing. A failure stores time, seed, position and estimated pose, environment, slope, visible return fraction, measured side clearance, friction, effective range, speed, planner, target, recent trajectory, sensor summary and recovery action/result. Density and passage width are observation proxies. No return means a censored width. A sudden closing range or older path evidence is suggestive only. Unsupported explanations remain Unknown.

Width uses the median absolute lateral projection of hits in each side sector within about 17.5° of ±90°. Each side requires at least three hits. Measurements implausibly inside the body or below 1.72 m in total yield a null width. The Narrow context requires a width below 3.9 m with each side closer than 2.4 m. Frontal obstacle braking uses a different projection. A frontal wall alone must not produce a Narrow label.

An encounter is a challenge seen during a goal interval or recovery-triggering attempt. A successful goal contributes one exposure to each encountered category. A classified failure contributes one exposure and one failure to its hypothesized category. Other exposures during an unsuccessful interval are censored. The statistic is conditional on these definitions and can be biased by uncertain attribution.

For category c with failures F and scored exposures N, the Beta(1,4) posterior mean is (F + 1) / (N + 5). The targeted sampling weight divides this mean by the sum of all five means. A difficult, uncommon category can therefore outweigh a frequently seen, low-failure category. A successful fourth exposure with posterior risk under 0.24 increases its difficulty by 0.045. A failed exposure with risk above 0.5 decreases it by 0.04. Difficulty stays in [0.12, 0.86].

The default draw is 50% targeted, 30% diverse and 20% retest. The retest bank reuses a stored recipe, variant seed and difficulty on the destination terrain. An empty bank uses diversity. This repeats a challenge template. An identical failure site is inspected through its recorded geometry and trajectory instead. Targeted draws affect future chunk generation. Narrow recipes vary corridor width, curvature and length, slippery recipes change low-traction patch thresholds, moving and change recipes increase relevant event frequency, and rough recipes increase clutter. Scene selection does not write into the navigation map.

### Controlled narrow-passage probe

The [probe script](scripts/probes.ts) constructs a physical U-shaped enclosure in each of seeds 50 through 54, with five inner widths from 2.86 to 3.244 m. The rover starts with no map. LiDAR must observe an enclosed fan, recognize a dead end and produce measurable reverse motion. Neither branch receives fabricated failures. The driver carries learning state between these independent starts.

| Condition | Final targeted Narrow probability | Narrow recipes among 2,000 draws | Targeted / diverse / retest / base |
| --- | ---: | ---: | --- |
| Fixed | 20.00% reference | 400 | 0 / 0 / 0 / 2,000 |
| Adaptive | 42.86% | 668 | 979 / 607 / 414 / 0 |

These are recipe samples after five physical encounters. They do not represent 2,000 completed navigation trials. See the [recorded widths, actions and distributions](experiments/evidence/probes.json).

### Does a targeted draw produce a narrow passage?

The generator also runs a matched geometry check. Each branch has five unmodified starts with the same seeds and 1.3 s budget as the five enclosures. In each unmodified branch seed 52 triggered a planning failure at 0.7 s. The cause remained Unknown and the curriculum scored zero exposures. This keeps natural incidents visible in the control.

For each saved learning state the test loads the same 312 new chunk coordinates on seed 42. It advances the streaming window without driving the rover. It checks the post-validation colliders for at least two pairs of opposing 2.10 × 2.65 m walls. The final column requires at least two gaps below the 3.9 m sensor threshold. This geometric proxy cannot establish what a moving scanner will see.

| Generator | Prior starts | Narrow recipes | Two or more complete pairs | Under 3.9 m |
| --- | --- | ---: | ---: | ---: |
| Fixed | Unmodified | 71 | 45 | 9 |
| Fixed | Five dead ends | 71 | 45 | 9 |
| Adaptive | Unmodified | 73 | 51 | 18 |
| Adaptive, original width rule | Five dead ends | 112 | 58 | 4 |
| Adaptive, measured width rule | Five dead ends | 112 | 68 | 55 |

The [original result](experiments/evidence/corridor-before.json) exposed a feedback error. Lowering difficulty after repeated failure could push the geometric width above the Narrow threshold. That produced more Narrow recipes and fewer qualifying passages. The revised rule stores the latest 12 valid widths from failures attributed to a narrow passage. For a targeted Narrow draw with evidence, it computes

```text
W = clamp(median(failed widths) + 1.6 × (0.5 − difficulty) + jitter, 2.50, 3.76) m
jitter ∈ [−0.22, +0.22) m from the recipe seed
```

The seed, bend, length and other placement constraints still apply. A retest keeps the chosen width. Base, diverse and evidence-free draws keep the wide distribution. Existing obstacles or connectivity relaxation can still prevent complete pairs. In the revised adaptive branch, 81 of 312 recipes carried a measured target width. Of those, 52 retained at least two opposing pairs. All retained gaps agreed with their requested widths to within 0.000001 m. The derivation used these development scenes. Independent spatial seeds and actual drives are needed to estimate whether the extra practice leads to better navigation.

**Experiments → Passages** reads the [measured study](experiments/evidence/probes.json) and compares both branches by location. The [live fifth start](http://127.0.0.1:5173/?case=passage&pause) loads a separate [checkpoint](experiments/evidence/passage.json.gz) with four previous exposures and an empty map. The first control update detects the fifth enclosure. Failure IDs are local to a drive. When experience transfers to another start, earlier adjustment rows retain their origin seed and drive number. The new drive starts with an empty list of local IDs.

### Additional spatial check

Run `npm run passages:study` to extend the same four histories to seeds 76001–76008, with one starting biome per seed. The check advances the load window eastward across 312 coordinates in each world. It keeps every seed and applies the same two-pair threshold. There are 2,496 locations per condition. No rover traversal outcomes enter this count.

| New world seed | Fixed, both histories | Adaptive, original starts | Adaptive, five dead ends |
| --- | ---: | ---: | ---: |
| 76001 | 13 | 21 | 75 |
| 76002 | 11 | 24 | 88 |
| 76003 | 16 | 22 | 63 |
| 76004 | 11 | 15 | 71 |
| 76005 | 19 | 17 | 71 |
| 76006 | 14 | 16 | 72 |
| 76007 | 9 | 15 | 70 |
| 76008 | 11 | 21 | 78 |
| **All positions** | **104** | **151** | **588** |

All eight pairs increased the number of qualifying physical layouts with adaptation. Fixed histories were identical at every coordinate. The same five encounters supplied the adaptive history throughout. Neighboring layouts can share biomes and recipe families, so these are correlated positions. This study measures how generation responds to a particular failure history. It cannot establish that exposure, collision rates or navigation skills improve.

The [original sweep](experiments/evidence/spatial-before.json.gz) found a zero connectivity score in one forest layout on seed 76006 under both adaptive histories. The [updated sweep](experiments/evidence/spatial.json.gz) changed only that score in the per-location summaries, from zero to one. No new zero scores were observed. Three fixed, five unmodified adaptive and four post-failure adaptive layouts remained below the 0.64 soft target in their respective 2,496 positions. The 4.146 m walls in the corrected case did not pass the width threshold in either version. The [paired CSV](experiments/evidence/spatial.csv) contains all counts. Since this check informed an engineering fix it is a development check.

## Online vehicle policy

The [bandit](src/learning/bandit.ts) distinguishes Slippery, Constrained, Degraded, Incline, Cluttered and Open contexts from the current observation. The [four arms](src/learning/profiles.ts) are Balanced, Cautious, Survey and Traction. They jointly set speed and turn limits, safety costs, inflation radius, grade penalty, lookahead, frontier gain, closing-risk sensitivity and replan threshold. Every 12 simulated seconds the controller updates one context/arm sample mean. During training it tries unobserved arms first and otherwise maximizes mean reward plus √(2 ln(N + 1) / n), where N and n count context and arm samples respectively.

Let clip denote clamping to [0,1]. A window with less than 0.7 m of travel or fewer than one newly visited cell receives −1. Otherwise the following sum is clamped to [−1,1].

| Term | Contribution |
| --- | --- |
| New observed area A | +0.33 clip(A / 280) |
| Net displacement P | +0.23 clip(P / 16) |
| Displacement over path D | +0.15 clip(P / max(1,D)) |
| Goal arrivals G | +0.26 clip(G) |
| New visited cells V | +0.10 clip(V / 14) |
| Collisions C and failures F | −0.42 C − 0.34 F |
| Estimated energy E | −0.10 clip(E / 1.6 Wh) |
| Repeated travel | −0.21 (1 − clip(V / max(1,D))) |

The initial window can include the first sensor footprint. Incidents can affect multiple terms. The model selects discrete parameter sets using immediate feedback. It has no neural network, learned map representation or long-horizon credit assignment.

## Frontier history comparison

The day-long drive contained a [900 s interval](docs/VALIDATION.md#endurance) with no new observed area despite 11 arrivals. Older cells can disappear from the working map while the coverage counter still remembers them. At the end of the day the working map exposed 211 frontier cells within 36 m. Only 72 had a cardinal neighbor absent from both the current map and retained observation masks. Three of the ten ranked candidates had no new cells at all in the 4 m disk. This motivated a change to the information gain numerator. The original Local rule credits missing cells in the working grid. History checks the archive as well. The controller still needs a route through its sensed grid.

The [frontier study](scripts/frontier-study.ts) uses eight additional development seeds chosen before these paired runs. Both branches use D* Lite, ideal pose, a fixed Balanced driver, frozen terrain distribution and no scheduled events. Branch order alternates. Each drive starts with an empty map, runs for 1,800 simulated seconds and checks its initial geometry digest against its pair. Area is the primary outcome. Contacts count physical onsets. An empty target has no unseen cells in the 4 m disk when selected. A stall measures a run of 0.1 s control intervals without an increase in observed area.

| Start / seed | Local m² | History m² | Change m² | Local contacts | History contacts | Local longest stall (s) | History longest stall (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Grassland 66501 | 41,276 | 39,856 | −1,420 | 60 | 60 | 39.0 | 39.0 |
| Forest 66502 | 34,834 | 28,275 | −6,559 | 31 | 25 | 34.7 | 47.7 |
| Desert 66503 | 16,583 | 22,901 | +6,318 | 60 | 50 | 141.0 | 141.0 |
| Mountains 66504 | 19,543 | 27,284 | +7,741 | 35 | 38 | 68.6 | 37.9 |
| Urban 66505 | 30,949 | 35,198 | +4,249 | 34 | 30 | 29.9 | 85.3 |
| Warehouse 66506 | 36,272 | 39,604 | +3,332 | 53 | 56 | 37.9 | 53.0 |
| Ruins 66507 | 28,153 | 30,369 | +2,216 | 48 | 86 | 71.8 | 80.4 |
| Snow 66508 | 37,058 | 34,354 | −2,704 | 40 | 36 | 27.4 | 48.5 |

Mean observed area rose from 30,583.5 to 32,230.125 m² (+5.38%). Empty targets fell from 103 of 1,451 selections (7.10%) to 5 of 1,434 (0.35%). Five of eight worlds gained area. Three lost area. Each branch covered a distinct physical trajectory, so later sensor inputs and locations can differ even on a fixed world.

Pooled contacts rose from 361 over 21,920.39 m to 381 over 21,367.58 m, or 1.647 to 1.783 per 100 m (+8.27%). Just one Ruins pair accounted for 38 extra contacts. The average longest stall increased from 56.29 to 66.60 seconds. Arrivals fell from 743 to 718. Avoiding targets with low estimated gain can still increase time spent on risky approaches. A single seed per biome cannot separate seed effects from biome effects. The History option remains experimental.

Run `npm run frontiers:study` for all eight pairs. The [CSV](experiments/evidence/frontiers.csv) has one row per drive. The [JSON](experiments/evidence/frontiers.json) includes all initial signatures and 10-second traces. The [repeat](experiments/evidence/frontiers-repeat.json) matched all 2,880 trace rows. The [default benchmark repeat](experiments/evidence/frontier-default.json) checks that adding this option left the original 24 training and 32 held-out driving outcomes unchanged apart from timing. This development comparison does not modify the held-out protocol.

### Sensitivity to individual worlds

The paired area change had a median of +2,774 m² and ranged from −6,559 to +7,741 m². [Leaving out one seed at a time](experiments/evidence/frontiers-sensitivity.csv) gave mean gains between 776 and 2,818.86 m² (+2.41% to +9.40%). The change in pooled contact rate ranged from −3.45% to +14.41%. Omitting only Ruins reversed its sign. The full sample remains the primary analysis. With all eight pairs included, failures rose from 844 to 889 and both branches recorded zero upright resets. A fraction based on contacts per metre can rise even when the absolute contact count falls. Snow illustrates this with 40 versus 36 onsets and 1.260 versus 1.296 contacts per 100 m.

The two executions took 322.77 and 373.29 wall seconds for all 16 drives each. Within each pair the simulated time and physics tick budgets matched. The script does not measure isolated per-rule compute cost. History performs extra mask lookups and can cause a different number of planning attempts. Repeats check implementation consistency. The leave-one-out range describes sample sensitivity and is not a confidence interval.

### One desert case, three different trajectories

A second full drive instrumented every target assignment on seed 31415. The time from 84,300 to 85,200 s contains 48 new target choices, 11 arrivals and no gain in sensed area. Of these 48 choices, 46 had at least one local gap that the longer-lived map had already observed. Forty had no new cells in the scoring disk at all. These are retrospective measurements at selection. They do not establish that the score alone caused the stall.

The original drive used uninterrupted physics and planner state. The [recorded checkpoint](experiments/evidence/desert.json.gz) stores public state and the committed path at 23:25:00. Both continuation branches rebuild engine and search caches in a new process. Both keep the original learning and event settings. A closed-loop change of target can lead to different observations, future learning, events and generated geometry.

| 900 s segment | Area added (m²) | Travel (m) | Arrivals | Contacts | New failures | New chunks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Uninterrupted recording | 0 | 835.08 | 11 | 31 | 57 | 0 |
| Restore with Local | 128 | 913.24 | 13 | 10 | 43 | 0 |
| Restore with History | 6,397 | 1,040.78 | 28 | 13 | 50 | 3 |

Compare the two restored branches with each other. The Local restart itself gained 128 m². History added its first observed cell after 390.3 s, later than Local at 210.8 s. The longest uninterrupted stalls inside the two continuations were 390.2 s and 247.5 s respectively. History pursued four empty targets in 69 new choices, compared with 27 in 48 under Local. Contact rates were 1.249 and 1.095 per 100 m. An increase in total area can coexist with a longer wait, more incidents and more frequent contact.

Run `npm run frontiers:study -- --desert` for the pair. [Results](experiments/evidence/desert-pair.csv), [10 s observations and selected targets](experiments/evidence/desert-pair.json) and an [independent repeat](experiments/evidence/desert-pair-repeat.json) are included. A third execution used each CLI resume command in the [operator guide](docs/USAGE.md#inspect-coverage-and-compare-the-two-scoring-rules). All 15 readings per branch agreed at the corresponding 60 s instants. The incident journal carries one unfinished follow-up from before the checkpoint. It contributes one reopened entry to each journal and no new failure to either row. This case informed the intervention. Use independent worlds for any claim about general performance.

## Reading the metrics

| Metric | Definition |
| --- | --- |
| Observed area | Count of distinct sensed 1 m cells, including obstacle returns. Subject to the finite archive. |
| Unique visited area | Number of distinct cells containing the localized rover center |
| Travel and efficiency | Integrated physical horizontal displacement, and observed area per metre after 1 m of travel |
| Success | Arrivals / (arrivals + abandoned goals). Active goals and failures without a selected goal are excluded. The live summary uses at most 30 finished attempts. |
| Contacts / 100 m | Latched obstacle contact onsets per 100 m, including during recovery |
| Path efficiency | Mean of min(1, initial selected grid length / measured travel to arrival). It ignores failed routes and is sensitive to the 1.42 m arrival radius. |
| Replanning | Same-goal replans per simulated minute. D* repairs additionally require a retained search instance. |
| Maneuver success | Fraction ending in sufficient translation or rotation, or reaching the selected exit, without an impact on the final observation. This can overstate true escape. |
| Sustained recovery | At 30 simulated seconds after each maneuver, require at least 5 m of net physical displacement and at least 25 m² of new observations. Report the fraction over follow-ups with a complete window. Overlapping windows are correlated. A later incident does not erase the first record. |
| MTBF | Mean simulated gap between consecutive recorded failure events |
| Planning time | Wall milliseconds per search attempt, including graph update and frontier choice on the first attempt of a cycle |
| Difficulty | Active chunk's recipe level, not a calibrated physical hardness score |
| Energy | Approximate integrated electrical work in Wh |
| Policy reward | Last completed scored 12 s interval, undefined when learning is frozen or off |

The dashboard and exports distinguish undefined rates using a dash or null. Outcomes are a stress-test baseline. A large traveled distance, low contact count or a completed recovery can each coexist with poor exploration. Inspect the area curve and case replay before drawing conclusions.

## Repeat or extend

Run `npm run probes` for the physical fixtures, `npm run benchmark` for the frozen comparisons and `npm run measure` for rendering samples. Output from a benchmark goes to a new directory under `experiments/runs`. The optional `--train` and `--duration` values are per-scene simulated seconds. Use fresh seeds for any future confirmatory study after inspecting this set. See [validation](docs/VALIDATION.md) for endurance and browser evidence.

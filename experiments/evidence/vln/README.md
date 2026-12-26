# Depot v1 recordings

[Adapter, protocol and metric definitions](../../../docs/VLN.md) · [Evaluation in the lab](http://127.0.0.1:5173/?vln&example=evaluation) · [Wording replay](http://127.0.0.1:5173/?vln&example=wording)

Each archive is an original `run.json` compressed with gzip. Import it directly into VLN Lab. A is [Direct RGB-D](../../../examples/vln/direct.py). B is [Gate-aware RGB-D](../../../examples/vln/agent.py). Both are hand-written. No external model, learned policy or private data was involved. Recorded on 25 December 2026 UTC with Python 3.13.9, Node 24.18.0 and Rapier 0.19.3 on Windows.

| Recording | Run ID | Independent scenes | A complete | B complete | Decisions |
| --- | --- | ---: | ---: | ---: | ---: |
| [Quick](demo.json.gz) | `vln-20261225T185311553Z-15076a01` | 3 | 5/6 | 6/6 | 308 |
| [Development](development.json.gz) | `vln-20261225T185310991Z-9b635942` | 6 | 10/12 | 12/12 | 630 |
| [Evaluation](evaluation.json.gz) | `vln-20261225T185652061Z-6a896a4a` | 12 | 20/24 | 24/24 | 1,306 |
| [Evaluation repeat](evaluation-repeat.json.gz) | `vln-20261225T185750237Z-28022531` | same 12 | 20/24 | 24/24 | 1,306 |
| [Wording](wording.json.gz) | `vln-20261225T185913608Z-03c8dc53` | 6 | 6/12 | 7/12 | 644 |
| [Wording repeat](wording-repeat.json.gz) | `vln-20261225T185946293Z-ca17c840` | same 6 | 6/12 | 7/12 | 644 |

Quick is a subset of Development. Initial checks on these two ran partly concurrently. Evaluation and Wording use independent seeds. The Wording probe was added after observing ceiling performance on direct color names. Repeated drives measure reproducibility. They add no independent scenes. Host timings include process communication and vary with background load.

## What changed

[Evaluation report](evaluation-report.html) · [Summary](evaluation-summary.csv) · [Paired outcomes](evaluation-paired.csv) · [All attempts](evaluation-episodes.csv)

Both examples explicitly stopped within 1.5 m on all 24 commands. B improved instruction success by 16.7 percentage points, with four wins, zero regressions and twenty ties. All four wins came from the gate group. First-gate compliance rose from 4/8 to 8/8. The shortest geometric route can use either gate, so the mean SPL fell from 0.947 to 0.917 as B followed the requested route. The mean nDTW rose from 0.443 to 0.544. On the 20 common successes B traveled an extra 0.28 m on average. Neither controller contacted an obstacle in this comparison.

[Wording report](wording-report.html) · [Summary](wording-summary.csv) · [Paired outcomes](wording-paired.csv) · [All attempts](wording-episodes.csv)

For each of six other scenes, keep the destination and any required gate fixed. Replace explicit color names with a spatial description. A changed from 5/6 to 1/6. B changed from 6/6 to 1/6. In scene 92009 the direct command names the yellow door. The spatial command refers to the door immediately to the left of purple. B's final error was 0.61 m on the direct command and 8.04 m on the spatial command. This suggests a specific failure to inspect. It does not establish general language competence or the cause of an arbitrary model's errors.

[Sample images and actions](D92009-wording-rgbd.zip) include 25 named and 21 spatial decisions. Each observation contains the original command and two image paths. Use [read_trace.py](../../../examples/vln/read_trace.py) to decode all 46 image pairs, without extracting the archive.

## Checks

- `npm run verify:vln-evidence` checks the [manifest](manifest.json), entry sources, primary outcomes, recomputed CSVs, repeated traces, sample ZIP and every input hash, then verifies both controllers' physical transitions. The six archives include 90 matched instructions with repetitions, 180 drives, 4,838 decisions and 155,940 scored physics ticks.
- `npm run build` followed by `npm run test:vln-browser` exercises the local UI using an explicitly created temporary Python folder, seven report downloads, RGB-D ZIP exports, held and released policy processes, a canceled run and rejection of a malformed import. [Browser record](browser.json)
- `npm run test:offline` checks the compiled viewer, including all three bundled VLN examples with no local runner. [Offline record](offline.json)
- [Combined test results](../tests.json) include the physical, scoring, import, controller, image and packaging checks. The source tests independently decode PNGs and reconstruct policy packets. Browser and CLI exports are compared byte-for-byte for the sample above.
- `npm run vln:frames -- experiments/evidence/vln/evaluation.json.gz --out .local/example-images` regenerates all 24 pairs in a new output directory. The [bulk image check](image-check.json) records the independent Python decode of these images.

The archived CSVs use fractions for rates. Each HTML report is an original standalone interpretation. The browser also renders the numbers directly from the recording. The verifier checks archived HTML hashes and recomputes numerical tables. The [main validation record](../../../docs/VALIDATION.md) covers autonomous exploration separately.

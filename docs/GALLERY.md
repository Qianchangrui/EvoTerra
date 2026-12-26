# Environment gallery

All images were captured from the live application using [the gallery script](../scripts/gallery.ts). The biome starts use seed 42 except for the urban frame, which uses 75. Each biome also participates in the streamed world.

| Grassland · trail, grass and mud | Forest · dense trunks and fallen logs |
| --- | --- |
| ![Grassland](media/field.png) | ![Forest](media/forest.png) |
| **Desert · sand drag and dunes** | **Mountains · high slopes and valley floors** |
| ![Desert](media/desert.png) | ![Mountains](media/mountains.png) |
| **Urban · streets and moving traffic** | **Warehouse · open-air racks and freight** |
| ![Urban](media/urban.png) | ![Warehouse](media/warehouse.png) |
| **Ruins · broken structures and rubble** | **Snow · ice patches and reduced range** |
| ![Ruins](media/ruins.png) | ![Snow](media/snow.png) |

## Curriculum dashboard

![Recorded exposures and course changes](media/curriculum.png)

The time axis and event history are in simulation seconds. Select **Experiments → Curriculum** to inspect individual transitions.

| Physical enclosure at the fifth start | Same 312 locations after different histories |
| --- | --- |
| ![Sensor-driven reversal](media/passage.png) | ![Matched narrow passage study](media/passages.png) |

Open [the controlled trial](http://127.0.0.1:5173/?case=passage&pause) for a live continuation, or choose **Experiments → Passages** to inspect the recorded data by location.

## Diagnosing a stall

| Recorded collision geometry | Live recovery between two logs |
| --- | --- |
| ![Interactive collision geometry](media/incident.png) | ![Crab steering near two logs](media/crab.png) |

Load the [forest checkpoint](http://127.0.0.1:5173/?case=forest&pause) to continue the second case. The rover starts wedged between two logs in a forest reached from seed 31415.

## Paired benchmark viewer

![Area by training mode and development planner, with per-seed figures](media/benchmark.png)

These values come from [the frozen study](../experiments/evidence/paired.json). The live drive behind the dialog does not contribute any of the values in the comparison.

## Local and retained observations

| Coverage at the recorded desert stall | Two scoring rules in a separate desert world |
| --- | --- |
| ![Estimated path and observation history at second 84300](media/coverage.png) | ![Paired frontier scores on seed 66503](media/frontiers.png) |

The left image shows the [drive at second 84,300](http://127.0.0.1:5173/?case=desert&map=history&pause). Of the 34 gaps around the current target, only six were unseen in retained history. The right image compares another seed, 66503. The cursor shows 1,380 s of a 1,800 s test. The numbers below the chart summarize the full test. See [frontier history comparison](../RESEARCH.md#frontier-history-comparison) for the complete set of pairs and limitations.

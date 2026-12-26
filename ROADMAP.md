# Research and engineering roadmap

The first release is a synthetic, locally runnable exploration simulator. The immediate research question is whether the rover can resume useful exploration after a failure. A successful turn alone cannot answer it. These are proposed studies and engineering goals.

## 1. Recovery that restores exploration

- Use the [diagnostic comparison](scripts/recovery-study.ts) to find where reverse-and-pivot and sensor-based exit selection differ. Keep the original controller available via `--pivot-only`.
- Separate contact clearance, maneuver completion, sustained exploration and repeat failure at the same site. Use time to the next frontier alongside area and contacts per 100 m.
- Test a learned local cost penalty for repeatedly failed approaches. Compare equal time and compute budgets using fresh paired seeds. Preserve the current observation boundary. Report any extra contacts, even when coverage improves.
- Require more than one example in each biome. The current development worlds have already been inspected.
- The [frontier study](RESEARCH.md#frontier-history-comparison) reduced empty targets while increasing the pooled contact rate. Test whether a clearance constraint can preserve the gain in exploration without the Ruins contact spike. Use a new split and identical time budgets. Keep the original Local score as the control.

## 2. Localize before learning from the map

- Evaluate encoder drift against the recording-only reference pose as a function of distance, slip and turn count.
- Add scan matching as an optional estimator with pose covariance. Compare against wheel/gyro integration under the same dropout and noise schedules.
- Test loop closure acceptance and false matches on repeated warehouse aisles. Keep ground truth out of online feature extraction and alignment.
- Validate the RGB-D projection on known calibration targets before experimenting with visual odometry or semantic mapping. Include timestamps, depth invalids, calibration and source identifiers for dataset export.

## 3. Challenge distribution and online policy

- Measure the difference between requesting a challenge, actually generating its geometry and the robot encountering it. A recipe draw does not guarantee an exposure.
- Measure classification precision with labeled controlled failures, including ambiguous and overlapping causes. Retain an Unknown option.
- Compare the online profile selector against its strongest fixed profile. Separate the effect of more training encounters from changes in the mix.
- Predefine training, tuning and untouched testing splits. Vary policy and procedural seeds independently. Report paired variation and failure costs before claiming transfer.

## 4. World, dynamics and endurance

- Add multi-height traversable surfaces, moving doors and explicit road deck support. Track road connectivity across chunk boundaries in the generator's private validator.
- Compare the six suspension rays with measured braking, grade and turning data. Add load transfer and soil response only where measurements support them.
- Store evicted atlas tiles in a persistent, indexed backing store. Test continuity after a true multi-day wall-clock run, process restarts and disk pressure. Track rare long pauses and browser graphics resets.
- Extend case replay to include time-indexed dynamic actor states and follow-up frames. Keep recorded trajectory inspection available for cases where re-simulation deviates.

## 5. External interfaces

Exploration exposes the synchronous [MotionPolicy](src/robot/policy.ts) contract. [VLN Drive](docs/WORLD.md) and [VLN Lab](docs/VLN.md) share local Python and JavaScript adapters. Evaluate a new controller with identical inputs on paired seeds, then inspect separately the episodes where it arrived but missed STOP. Hold out additional room layouts and phrasing before drawing conclusions about language generalization.

A future ROS 2 adapter should specify coordinate frames, timestamps, inference deadlines, stale-message handling, recording and a bounded fallback. Test it with a disconnected process before evaluating heavier models. Physical robot integration would require its own hardware, safety and validation work.

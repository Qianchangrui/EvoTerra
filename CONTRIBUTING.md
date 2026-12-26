# Contributing to EvoTerra

问题和建议可以用中文或英文提交。请遵守[社区行为准则](CODE_OF_CONDUCT.md)。只有一句想法也可以直接去[置顶帖](https://github.com/Qianchangrui/EvoTerra/issues/1)留言。

We welcome feedback in English and Chinese. Please follow our [code of conduct](CODE_OF_CONDUCT.md). Share a quick idea in the [pinned thread](https://github.com/Qianchangrui/EvoTerra/issues/1), or [choose a form](https://github.com/Qianchangrui/EvoTerra/issues/new/choose) to give more detail.

| 提交反馈 · Feedback | What to include |
| --- | --- |
| [反馈故障 · Bug report](https://github.com/Qianchangrui/EvoTerra/issues/new?template=01-bug.yml) | Steps, expected behavior and what you saw |
| [接入 VLN 算法 · VLN integration](https://github.com/Qianchangrui/EvoTerra/issues/new?template=02-vln-algorithm.yml) | Model name, one instruction, sensors and a public reference if available |
| [建议仿真场景 · New scenario](https://github.com/Qianchangrui/EvoTerra/issues/new?template=03-scene.yml) | Starting location, obstacles, changes and a success condition |
| [提出新功能 · Feature request](https://github.com/Qianchangrui/EvoTerra/issues/new?template=04-feature.yml) | What you want to do and how you would recognize a good result |

Issues and pull requests are public. Remove credentials, private paths, weights and identifying data from examples, logs and screenshots. For security concerns, follow the [security policy](SECURITY.md). For abusive content, use the [moderation reporting instructions](CODE_OF_CONDUCT.md#reporting-and-moderation).

## Pull requests

The [pull request template](.github/pull_request_template.md) asks for the purpose, checks and limitations of a change. Omit sections that do not apply. A documentation fix can list the links or examples you checked. For a navigation result, include the starting conditions, sensors and action budget so another contributor can repeat the comparison.

The project uses strict TypeScript. Start by reading [the architecture](ARCHITECTURE.md) and [the evaluation protocol](RESEARCH.md). The worker and CLI should continue to use the same simulation code.

## Local development

Use Node 24 and npm from the project root. The lockfile pins the tested dependency tree.

```sh
npm ci
npm run dev
```

Use `npm.cmd` on Windows PowerShell if the system disallows npm's script wrapper. Stop the foreground dev process with Ctrl+C. Changes to worker code can restart the simulation. Save an important run before editing.

## Checks

```sh
npm run check
npm test
npm run build
npm run test:browser
npm run test:offline
npm run probes
npm run braking
npm run verify:evidence
npm run verify:media
```

`npm run build` includes type checking. The browser checks start their own Vite preview of the existing production build and use installed Chrome by default. For an isolated Playwright Chromium, run one of the following sequences.

**Windows PowerShell**

```powershell
npx.cmd playwright install chromium
$env:BROWSER_CHANNEL = "chromium"
npm.cmd run test:browser
```

**Bash**

```sh
npx playwright install chromium
BROWSER_CHANNEL=chromium npm run test:browser
```

On Linux CI the workflow also installs Chromium system dependencies. See [the workflow](.github/workflows/ci.yml). A software WebGL renderer can have much lower frame rates than the hardware reference. Describe which renderer was used when reporting a result.

Formatting uses Prettier. Run `npx prettier --check src scripts tests vite.config.ts` or `npm run format` for a local rewrite. Keep changes scoped to the feature. Do not include local run folders, caches, credentials, generated builds or unrelated formatting changes.

## Engineering expectations

- For a navigation change, provide a deterministic scenario, the observed failure, a regression test and a before/after outcome. Check whether collision and coverage metrics move in opposite directions.
- Keep privileged generator validation, physical state and the ground truth map outside decision modules. A policy can only consume its declared input. Exercise camera switching and occlusion when changing that boundary.
- Keep physics at 1/60 s with six substeps per control interval. Check body creation, collider disposal, checkpoints and stream re-entry after world changes.
- For a map or storage change, supply at least one round-trip fixture. State the version and behavior of older snapshots. Preserve original measurements and identify changes to metric definitions.
- For an experiment, record code revision, initial settings, seeds, budgets, observations and raw outcome rows. Do not tune on the held-out split. Any observed negative result belongs in the comparison.
- Keep asset sources and licenses in [the notices](THIRD_PARTY_NOTICES.md). Reuse local fonts and authored geometry. Include any required license files with the production build.

## Longer checks and media

| Command | Scope |
| --- | --- |
| `npm run benchmark` | Train and evaluate four regimes for both planners |
| `npm run recovery:study` | Eight paired development scenarios testing recovery |
| `npm run recovery:cases` | Continue the same two recorded physical states with each controller |
| `npm run capacity` | Fill both caches and check physics teardown independently of driving |
| `npm run verify:run -- experiments/runs/<folder>` | Compare a finished run, its checkpoint and its journals. Substitute the actual run folder. |
| `npm run simulate -- --seed 42 --duration 3660 --pace 2 --interval 30` | Approximately 30.5 wall minutes, provided the target pace is sustainable |
| `npm run soak:browser -- --duration 1805 --interval 30` | A separate Chrome soak with wall-time arguments, using an existing build |
| `npm run measure` | Build and record render-rate samples |
| `node --import tsx scripts/gallery.ts` | Capture a gallery from a built app |
| `npm run demo` | Build and record the scripted operator demonstration |

Use `npx playwright install ffmpeg` for video capture when the optional encoder is missing. Gallery and demo commands update media files. Review each frame and preserve the original recording when making a new edition. The live browser smoke test writes its own artifacts under `.local/browser`.

For a portable distribution, copy `dist/`, `scripts/offline.mjs`, `Start-Offline.cmd`, `docs/OFFLINE.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md` and `public/licenses/` into an empty directory, preserving paths. The compiled edition does not need node_modules. With development dependencies installed in the source checkout, `npm run test:offline -- path/to/extracted-folder` verifies that copy by starting its own packaged launcher on a free loopback port.

## Reproducing a simulation issue

Include the OS, Node and browser versions, GPU or software renderer, launch command, seed and starting biome. Give steps or a minimal snapshot, expected and actual outcomes, and an event time. Check logs for identifying local paths before sharing. Include the clock type when reporting duration. For a freeze, report the last time area, goal or collision counters changed.

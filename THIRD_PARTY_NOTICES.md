# Third-party notices

EvoTerra's original code and procedural artwork are MIT licensed. The browser build bundles the following components. The release copies their license texts from [public/licenses](public/licenses/) to `dist/licenses`. Preserve the entire directory when serving the build.

| Dependency | Installed version | License and notice |
| --- | --- | --- |
| React | 19.3.1 | [MIT](public/licenses/react.txt) |
| React DOM | 19.3.1 | [MIT](public/licenses/react-dom.txt) |
| Scheduler | 0.28.0 | [MIT](public/licenses/scheduler.txt) |
| fflate | 0.8.4 | [MIT](public/licenses/fflate.txt) |
| Three.js (including OrbitControls, RoundedBoxGeometry and BufferGeometryUtils) | 0.180.0 | [MIT](public/licenses/three.txt) |
| @dimforge/rapier3d-compat (including its bundled WASM) | 0.19.3 | [Apache 2.0](public/licenses/rapier.txt), [upstream license](https://github.com/dimforge/rapier.js/blob/master/LICENSE) |
| lucide-react | 1.96.0 | [ISC and MIT-derived Feather notices](public/licenses/lucide-react.txt) |
| @fontsource-variable/inter | 5.3.2 | [SIL OFL 1.1](public/licenses/inter.txt) |
| @fontsource-variable/space-grotesk | 5.3.1 | [SIL OFL 1.1](public/licenses/space-grotesk.txt) |

The npm manifests and installed license files were checked against the lockfile. The Rapier compat tarball declares Apache-2.0 and does not include a standalone license file. Its license text is reproduced from the official rapier.js repository. This project uses the published runtime unmodified.

The fonts are served locally, in original WOFF2 form. No third-party vehicle models, terrain data, recordings or map tiles are required. The mark, geometry, sky and materials are generated or authored here.

Development tools include TypeScript (Apache-2.0), Vite and Vitest (MIT), tsx (MIT), Playwright (Apache-2.0), Prettier (MIT) and TypeScript declarations. Their exact dependency graph is in [package-lock.json](package-lock.json). Browser testing and demo capture use a local browser and optionally Playwright's FFmpeg executable. No browser or FFmpeg binary is distributed in the repository.

The optional [CoW-Search example](examples/vln/cow/README.md) fetches [CoWs on Pasture](https://github.com/real-stanford/cow) by Gadre et al. and [OpenAI CLIP](https://github.com/openai/CLIP) ViT-B/32 into a local, Git-ignored installation. The project distribution excludes those external sources, model weights and Python dependencies. Review their upstream terms before using or distributing them separately.

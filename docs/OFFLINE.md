# EvoTerra offline viewer

The compiled edition includes the local web application, robot simulation worker, four saved starts, study data, fonts and license notices. It requires Node.js 24 and a recent WebGL 2 browser. It uses the Node standard library. No dependency installation, cloud connection, API key or GPU service is required to run this edition.

## Start on Windows

1. Extract the **entire** archive to a normal folder.
2. Double-click **Start-Offline.cmd**. Keep the terminal open. It displays a loopback address and opens the default browser.
3. If the browser does not open automatically, copy the displayed address into Chrome or Edge. The preferred address is [http://127.0.0.1:5174/](http://127.0.0.1:5174/). When the port is in use, the launcher chooses a free port.
4. Press Ctrl+C in the terminal to stop the server.

From any platform with Node.js installed, run the following in the extracted directory.

```sh
node scripts/offline.mjs
```

For a source checkout, run `npm ci` and `npm run build` once to prepare the compiled files. Then use the same launch command or `npm run offline`.

## First drive

The robot starts automatically. Space pauses and resumes. Launch a fresh drive by adding `?fresh&seed=42&pause` to the displayed address. Advance seven 0.1-second steps, choose **Block route** and step once to see a route repair. **Sensors** shows the depth, RGB and LiDAR views. **Experiments** contains the live measurements, saved passage study, frozen benchmark and journal viewer.

In **Settings** choose **Between fallen logs**, **Between boulders**, **Controlled passage** or **Desert revisit**. These cases open separately with automatic saving disabled. Press **Resume** to let the same physical controller continue. **Experiments → Frontiers** compares past observations with local scoring. Its recorded stall has links for trying either rule on the same saved desert state.

## Saving and limitations

**VLN Drive** offers scene previews and local recording review. Try `/?drive&seed=42&lang=zh&review=example` for a missed stop or replace `example` with `lidar` for a paired laser and depth recording. **History** can open a single complete trial ZIP, the bundled `/assets/world-report.html` with 24 matched trials and `/assets/world-100.html` with 100 changing-world trials. For an exported batch, extract its outer archive and choose a ZIP under `trials/`. The slider inspects recorded policy inputs. The **Run** button is disabled in this edition. Use `Start-VLN-World.cmd` from the source edition for live inference.

**VLN Lab** opens in report viewer mode. Use `/?vln&lang=zh` on this local port for the Chinese view. The menu includes the six-command example, 24-command evaluation and twelve-command wording probe. Import a local `run.json` or `run.json.gz`, inspect a trajectory and export a selected pair of RGB-D recordings. The offline server never imports or executes a user controller. To run your own algorithm, use the full source edition and its VLN Lab launcher.

The ordinary session saves to IndexedDB in the current browser profile and origin. Different ports and browsers keep separate stores. Export a **Snapshot** before moving a run to another browser or switching ports. A new package does not include anyone's personal browser data.

The offline edition is a browser application. It includes no development server, source test runner or unattended CLI. Use the full source edition for headless jobs, raw journals, research documentation and source changes. The launcher reads only compiled site assets into memory and serves them through a local loopback address. It has no file upload or network publishing feature. Do not open the HTML by double-clicking it.

The original project is MIT licensed. The distribution includes the original license and the third-party notices. Keep the bundled license texts when redistributing the compiled files.

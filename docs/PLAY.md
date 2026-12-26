# Drive EvoTerra in your browser · 网页试玩

**[中文试玩](https://qianchangrui.github.io/EvoTerra/?lang=zh) · [Play in English](https://qianchangrui.github.io/EvoTerra/?lang=en) · [Suggest a task / 留言](https://github.com/Qianchangrui/EvoTerra/issues/1)**

## 第一次发车

1. 用支持 WebGL 2 的浏览器打开中文版，保持「蓝色」选中。点击「发送指令并出发」，只需发一次“帮我找到蓝色板子，在它前面的圈里停下。”
2. 可以在跟随、第一视角和俯视之间切换。左下角的小窗是算法最近一次决策收到的图像。点「深度」查看距离，越亮越近，黑色表示无效或超出量程。观众打开的参考路线不会出现在算法画面里。
3. 等小车发出停车动作并完成制动，查看是否进入目标圈。点「导出报告」下载本轮 ZIP，解压后打开 `report.html` 看路线。用 `turns.csv` 比较多次记录，`report.json` 包含指令、轨迹、参考路线和传感器声明。请在开始下一轮、重置或关闭网页前保存报告。
4. 点「下个目标」会从当前姿态继续。想比较同一起点的效果，请先「回到起点」，再选绿色或橙色。换一个起点或朝向，相同算法也可能停在圈外。

| 想试什么 | 怎么操作 |
| --- | --- |
| 换个说法 | 输入含有一个颜色词的句子，如“去绿色板子前停下”。示例算法支持蓝色、绿色、橙色及对应的英文单词。它按颜色词和图像匹配目标，不能理解任意自然语言。 |
| 点击地图 | 选「地图选点」，在俯视图中点空地即可发车。系统把规划路线写成一句话，算法只用这句话和相对运动信息行驶。 |
| 自己驾驶 | 按住 WASD、方向键或屏幕上的箭头，松开减速，按中间方块刹车。自动驾驶中按方向键或点「停止」会接管车辆，本轮不计分。 |
| 暂停观察 | 正在自动驾驶时点「暂停」或按 Esc。切换到其他标签页时也会暂停。点「继续」接着跑。 |

## 看懂数据

| 指标 | 用来判断什么 |
| --- | --- |
| 停车误差 | 车身中心与目标中心的水平距离。目标圈半径为 1.65 米，完成停车时距离不超过这个值才算成功。路过圈内却在圈外停车也算失败。 |
| 行驶 / 碰撞 | 实际走过的距离和新发生的接触次数。可检查绕路和碰撞，成功到达也可能有碰撞。 |
| 仿真用时 | 物理引擎推进的时间。浏览器渲染速度会影响实际等待时长。 |
| SPL | 成功时用起点的网格参考路程除以实际路程，最高为 1，失败为 0。缺少有效参考路程时不计算。 |
| 成功率 | 同一评测设置下，成功次数除以有评分的任务数。单次试玩只能展示一次结果。 |

动图只展示一次种子 42 的草原任务。小车行驶 11.7 米，停车误差 1.17 米，碰撞 0 次，仿真用时 8.0 秒，SPL 约 0.91。浏览器和显卡的渲染差异可能略微改变结果。

## English guide

- **Send rover** starts one run. The built-in [Station RGB-D](../examples/vln/field.mjs) example recognizes one color word in English or Chinese and looks for the corresponding panel in the rover's color and depth images. Try “Stop by the orange sign.” This example has a limited vocabulary. The camera inset shows its latest input, with brighter depth pixels indicating closer surfaces.
- **Pick a point** switches to the overhead view. Click clear ground to start. The planner turns the route into one sentence. [Prompt + odometry](../examples/vln/odometry.mjs) uses that sentence and relative motion. The map, goal coordinates and reference route stay with the evaluator.
- **Take over** by pressing WASD or an arrow key. On a touchscreen, press **Stop**, then hold the on-screen arrows. Release to slow down. A takeover ends scoring for that attempt. **Pause** or Esc keeps the task available to resume.
- **Report** downloads a ZIP of the latest completed attempt. Open `report.html` for the path plot, `turns.csv` for a spreadsheet or `report.json` for the underlying data. Save it before starting the next run, resetting or leaving the page. **Next goal** keeps the current pose. **Start over** returns to the original pose.

A successful STOP ends within 1.65 m of the center after braking. Check goal error, travel, contacts and simulated time separately. A successful route earns the initial grid reference length divided by the longer of the reference and actual lengths. A miss earns zero. This is the per-run SPL score. Compare success rates over multiple scored tasks with the same protocol.

## Scope and local checks

The browser demo uses the grassland start with seed 42 and scheduled world events disabled. A search is interrupted after 90 actions and excluded from scoring. Instructions and simulation data stay in the tab. No model upload, backend or API key is needed. Enable WebGL 2 and hardware acceleration if the 3D scene cannot load.

For custom models, multi-run experiments and larger worlds, use the [local application](../README.md#quick-start), [VLN Lab](VLN.md), [VLN Drive](WORLD.md) or [continuous world guide](CONTINUOUS.md).

From a clean checkout with Node.js 24, run `npm ci`, then `npm run build:pages` and `npm run preview:pages`. To test the project subpath in Chrome, run `npm run test:pages` after the build. To use Playwright Chromium, install it with `npx playwright install chromium` and set `BROWSER_CHANNEL` to `chromium`. On Windows PowerShell you can use `npm.cmd` and `npx.cmd`.

The [manual Pages workflow](../.github/workflows/pages.yml) tests the built site before deploying only `dist/pages` from `main`. The console and local model runner use their own entry point.

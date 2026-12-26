import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import {
  ArrowLeft,
  Box,
  Check,
  ChevronDown,
  Compass,
  FolderOpen,
  History,
  House,
  LoaderCircle,
  MapPin,
  Play,
  RefreshCw,
  Route,
  ScanLine,
  Shuffle,
  Square,
  Undo2,
  Waves,
  X,
} from "lucide-react"
import type { Frame } from "../workers/frames"
import type { Chunk } from "../world/generate"
import { BIOMES, type Biome, type Weather } from "../core/config"
import type { Quality } from "../visualization/batches"
import type { WorldClient } from "./client"
import { RouteMap, Inputs } from "./RouteMap"
import { Results, ResultActions, Totals, TrialGrid } from "./Results"
import { conditions, MAX_FIELD_STEPS, sideLabel } from "./types"
import { sceneIndex, sceneAt } from "./types"
import { targetName } from "./targets"
import { fmt, outcomes, sensorNames, sensorsText } from "./summary"
import "./drive.css"
import { Gauge, PenLine } from "lucide-react"
import { UploadPolicy } from "../vln/UploadPolicy"
import { EvaluatorModal } from "../vln/EvaluatorModal"
import roverSource from "../../examples/vln/rover.py?raw"
import fieldSource from "../../examples/vln/field.mjs?raw"

type Props = {
  continuous:(here?:boolean)=>void
  client: WorldClient
  f: Frame
  quality: Quality
  choose: (q: Quality) => void
  chunks: Chunk[]
}
const locales: Record<string, string> = {
  Grassland: "草原",
  Forest: "森林",
  Mountains: "山地",
  Snow: "雪地",
  Desert: "沙漠",
  Ruins: "废墟",
  Urban: "城市",
  Warehouse: "仓库",
  Clear: "晴天",
  Rain: "雨天",
  Dust: "沙尘",
  Fog: "雾天",
  Night: "夜晚",
}
const word = (zh: boolean) => (en: string, cn: string) => (zh ? cn : en)
function Panel({ client, quality, choose,continuous:openContinuous }: Props) {
  const [perScene, per] = useState(8)
  const [evalOpen, setEvalOpen] = useState(false)
  const s = client.snapshot(),
    {
      zh,
      start,
      menu,
      goal,
      via,
      plan,
      steps,
      instruction,
      candidate,
      baseline,
      inspect,
      count,
      continuous,
      edited,
    } = s
  if (!start) return null
  const t = word(zh)
  const cfg = start.snapshot.config
  const room = !!cfg.room,
    changing = !!cfg.volatile
  const scene = room ? "room" : changing ? "changing" : "world"
  const stations = start.targets.filter((v) => v.kind === "pad"),
    other = start.targets.filter((v) => v.kind === "landmark")
  const pad = stations.some((v) => v.id === goal)
  const current = start.source === "current",
    multi = count !== 1
  const local = menu?.agents.filter((a) => !a.example) ?? []
  const list = (exclude?: string) => (
    <>
      {menu?.agents
        .filter((a) => a.id !== exclude)
        .map((a) => (
          <option value={a.id} key={a.id}>
            {a.example ? "" : t("My · ", "我的 · ")}
            {a.name} · {a.kind === "python" ? "PY" : "JS"}
          </option>
        ))}
    </>
  )
  const seed = (n: number) => {
    if (Number.isInteger(n) && Math.abs(n) <= 2147483647 && n !== cfg.seed)
      client.reconfigure({ source: "new", seed: n })
  }
  return (
    <>
      <section className="fd-part">
        <div className="fd-row">
          <h3>
            <span>01</span>
            {t("Environment", "评测场景")}
          </h3>
          <button
            className={"fd-inline" + (current ? " on" : "")}
            data-testid="world-current"
            onClick={() => client.switchScene("current")}
          >
            <Compass />
            {current ? t("Current pose", "当前车位") : t("Use current pose", "接入当前车位")}
          </button>
        </div>
        <div className="fd-segment" role="group" aria-label="Scenario">
          {(["room", "world", "changing"] as const).map((k, i) => {
            const Icon = [House, Box, Shuffle][i]
            return (
              <button
                key={k}
                data-testid={"scene-" + k}
                aria-pressed={k === scene && !current}
                onClick={() => client.switchScene(k)}
              >
                <Icon />
                {[t("Room", "室内房间"), t("World", "开放世界"), t("Changing", "无序世界")][i]}
              </button>
            )
          })}
        </div>
        {current ? (
          <p>
            {t(
              "Uses an isolated copy of the current rover, terrain, weather and moving obstacles.",
              "已复制当前车况、地图、天气与动态障碍。返回时原车位不变。",
            )}
          </p>
        ) : (
          <div className="fd-columns fd-config">
            {!room && (
              <label>
                {t("Terrain", "环境")}
                <select
                  aria-label="World biome"
                  value={cfg.biome}
                  onChange={(e) => client.reconfigure({ source: "new", biome: e.target.value as Biome })}
                >
                  {BIOMES.map((b) => (
                    <option key={b} value={b}>
                      {zh ? locales[b] : b}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {t("Seed", "地图种子")}
              <input
                aria-label="World seed"
                type="number"
                key={cfg.seed}
                defaultValue={cfg.seed}
                min={-2147483647}
                max={2147483647}
                onBlur={(e) => seed(e.target.valueAsNumber)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur()
                }}
              />
            </label>
            {!room && (
              <label>
                {t("Weather", "初始天气")}
                <select
                  aria-label="World weather"
                  value={start.snapshot.events.weather}
                  onChange={(e) => client.reconfigure({ weather: e.target.value as Weather })}
                >
                  {conditions.map((w) => (
                    <option key={w} value={w}>
                      {zh ? locales[w] : w}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {room && <p>{t("Furnished studio with physical doorways.", "带实体隔断与家具的室内空间。")}</p>}
          </div>
        )}
        {changing && (
          <p>
            {t(
              "Frequent temporary obstacles and weather changes. Run from the last endpoint or vary seeds.",
              "临时障碍和天气会更频繁地变化。可从上轮终点继续，也可换种子单独评测。",
            )}
          </p>
        )}
      </section>
      <section className="fd-part">
        <div className="fd-row">
          <h3>
            <span>02</span>
            {t("Controller", "装载算法")}
          </h3>
          <button className="fd-inline" onClick={() => client.folder()} title={menu?.folder} disabled={!menu}>
            <FolderOpen />
            {t("Open folder", "打开目录")}
          </button>
          <button aria-label="Refresh algorithms" className="fd-icon" onClick={() => client.refresh(true)}>
            <RefreshCw />
          </button>
        </div>
        {menu === null ? (
          <p className="fd-warning">
            {t(
              "Preview only. Start the source edition with Start-VLN-World.cmd to run controllers.",
              "当前为预览版。运行源码版 Start-VLN-World.cmd 即可加载算法。",
            )}
          </p>
        ) : (
          <>
            <label>
              {t("B · Test policy", "B · 待测算法")}
              <select
                aria-label="World candidate"
                value={candidate}
                onChange={(e) =>
                  client.update({
                    candidate: e.target.value,
                    baseline: e.target.value === baseline ? "" : baseline,
                    inspect: undefined,
                    error: "",
                  })
                }
              >
                {!candidate && (
                  <option value="" disabled>
                    {t("Select an installed policy", "请重新选择一个已登记的算法")}
                  </option>
                )}
                {list()}
              </select>
            </label>
            <div className="fd-columns fd-agents">
              <label>
                {t("A · Compare against", "A · 对照算法")}
                <select
                  aria-label="World baseline"
                  value={baseline}
                  onChange={(e) => client.update({ baseline: e.target.value })}
                >
                  <option value="">{t("Single policy", "只运行 B")}</option>
                  {list(candidate)}
                </select>
              </label>
              <button
                className="fd-secondary"
                disabled={!menu || !candidate || !!s.busy}
                data-testid="world-inspect"
                onClick={() => client.inspect()}
              >
                <ScanLine />
                {t("Check B", "检测 B")}
              </button>
            </div>
            {inspect && (
              <div className="fd-capabilities" data-testid="sensor-check">
                <p>
                  <Check />
                  {inspect.sensorSource === "declared"
                    ? t("Declared", "算法已声明")
                    : t("Detected", "代码检测")}{" "}
                  ·{" "}
                  {inspect.sensors?.length
                    ? sensorsText(inspect.sensors)
                    : t("Text + motion", "指令与运动信息")}
                </p>
                <div>
                  {(["rgb", "depth_mm", "lidar"] as const).map((k) => (
                    <span key={k} className={inspect.sensors?.includes(k) ? "on" : ""}>
                      {sensorNames[k]} {inspect.sensors?.includes(k) ? "ON" : "OFF"}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <p>
              {t("Auto-check at launch. Only load trusted code.", "启动时自动检测输入。仅运行可信代码。")}
            </p>
            {(((candidate === "field" || candidate === "rover") && !pad) ||
              candidate === "guided" ||
              candidate === "direct") && (
              <p className="fd-warning">
                {candidate === "field" || candidate === "rover"
                  ? t("This example recognizes colored stations only.", "此示例只识别彩色停靠区。")
                  : t(
                      "This depot example expects Lab signs. Try Station RGB-D for outdoor pads.",
                      "此算法针对 Lab 的门牌设计。彩色停靠区可试 Station RGB-D。",
                    )}
              </p>
            )}
            <details className="fd-cohort">
              <summary>{t("Test all three scenarios", "三场景连测")}</summary>
              <p>
                {t(
                  "Room → rotating outdoor maps → changing world from B’s last finish within that scene. Uses the selected policies and step limit. Each scene starts at seed ",
                  "室内房间 → 轮换开放地图 → 无序世界内连续接力。沿用选定算法与步数上限。各场景从种子 ",
                )}
                {cfg.seed}
                {t(
                  " with clear weather and fresh instructions for nearby colored stations.",
                  " 和晴天开始，每轮自动生成附近彩色停靠区的指令。",
                )}
              </p>
              <div className="fd-columns">
                <label>
                  {t("Trials per scene", "每个场景轮数")}
                  <select
                    aria-label="Trials per scene"
                    value={perScene}
                    onChange={(e) => per(+e.target.value)}
                  >
                    {[1, 2, 3, 5, 8, 10, 20].map((n) => (
                      <option value={n} key={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="fd-secondary"
                  data-testid="world-cohort"
                  disabled={
                    !!s.busy ||
                    !menu ||
                    !candidate ||
                    !Number.isInteger(steps) ||
                    steps < 1 ||
                    steps > MAX_FIELD_STEPS
                  }
                  onClick={() => client.run(perScene)}
                >
                  <Play />
                  {zh ? "连测 " + 3 * perScene + " 轮" : "Run " + 3 * perScene + " trials"}
                </button>
              </div>
            </details>
            {evalOpen && (
              <EvaluatorModal
                token={menu?.token}
                zh={zh}
                evaluators={menu?.evaluators ?? []}
                onChange={(next) => client.applyEvaluators(next)}
                onClose={() => setEvalOpen(false)}
              />
            )}
            <button className="fd-secondary" data-testid="drive-continuous" disabled={!!s.busy} onClick={()=>openContinuous()}>
              {t("Use this policy in the original continuous world","用此算法进入连续世界（原探索车位）")}
            </button>
            <UploadPolicy
              token={menu?.token}
              selectedId={candidate}
              zh={zh}
              onUploaded={(u, agents) => client.applyUploaded(u, agents)}
              onRemoved={(agents) => client.applyRemoved(agents)}
              onError={(message) => client.update({ error: message })}
            />
            <button type="button" className="fd-secondary" data-testid="world-custom-eval" onClick={() => setEvalOpen(true)}>
              <Gauge />
              {t("Custom eval (OE…)", "自定义评测 (OE…)")}
              {(menu?.evaluators ?? []).some((m) => m.enabled)
                ? " · " + (menu?.evaluators ?? []).filter((m) => m.enabled).length
                : ""}
            </button>
            <details>
              <summary>
                {t("Install your policy", "接入自己的算法")} · {local.length} {t("local", "个本地入口")}
              </summary>
              <p className="fd-path">{menu?.folder ?? "algorithms/vln/"}</p>
              {menu && (
                <p className="fd-path">Python · {menu.python ?? t("No interpreter found", "未找到解释器")}</p>
              )}
              <p>
                {t(
                  "Drop in a .py or .mjs file with act(obs), or a folder containing agent.py or agent.mjs. Refresh and select B. Code runs locally with your account permissions.",
                  "放入含 act(obs) 的 .py 或 .mjs 文件，或包含 agent.py / agent.mjs 的目录。刷新后选为 B。程序会以你的本机账户权限运行。",
                )}
              </p>
              <p>
                {t(
                  "For indirect input keys, declare SENSORS. Use an empty list for text and motion only.",
                  "动态读取字段时，请用 SENSORS 声明需要的输入。只用文字和运动信息时填空列表。",
                )}
              </p>
              <code>SENSORS = ["rgb", "depth_mm", "lidar"]</code>
              <div className="fd-downloads">
                <button
                  onClick={() => void import("../vln/view").then((m) => m.save(roverSource, "my_rover.py"))}
                >
                  {t("Python sample", "Python 示例")}
                </button>
                <button
                  onClick={() => void import("../vln/view").then((m) => m.save(fieldSource, "my_rover.mjs"))}
                >
                  {t("JS sample", "JS 示例")}
                </button>
              </div>
            </details>
          </>
        )}
      </section>
      <section className="fd-part">
        <div className="fd-row">
          <h3>
            <span>03</span>
            {t("One instruction", "单次指令")}
          </h3>
          {!room && (
            <button
              data-testid="world-range"
              title={t("Switch between nearby and cross-region tasks", "切换短线与跨区任务")}
              className={"fd-inline" + (start.far ? " on" : "")}
              onClick={() => client.reconfigure({ far: !start.far })}
            >
              <Route />
              {start.far ? t("Cross-region", "跨区长线") : t("Nearby", "附近短线")}
              <RefreshCw />
            </button>
          )}
        </div>
        <div className="fd-segment fd-prompt-mode" role="group" aria-label="Instruction mode">
          {(["goal", "route"] as const).map((mode) => (
            <button
              key={mode}
              data-testid={"prompt-" + mode}
              disabled={!plan || !goal}
              aria-pressed={s.prompt === mode && !edited && !!goal}
              onClick={() => client.choosePrompt(mode)}
            >
              {mode === "goal" ? <ScanLine /> : <Route />}
              {mode === "goal" ? t("Find an object", "自然找物") : t("Follow directions", "按路线走")}
            </button>
          ))}
          <button
            type="button"
            data-testid="prompt-custom"
            aria-pressed={s.custom}
            onClick={() => client.chooseCustom()}
          >
            <PenLine />
            {t("Custom prompt", "自定义提示词")}
          </button>
        </div>
        {s.custom && (
          <>
            <p>
              {t(
                "Write your own prompt. With several tasks each line is one round, and the lines repeat.",
                "写你自己的提示词。多轮任务时每行对应一轮，行数不够就循环使用。",
              )}
            </p>
            <div className="fd-downloads">
              {(
                [
                  ["Find the blue sign and stop in front of it.", "找到蓝色板子，停在它前面。"],
                  ["Turn left, go about 10 m, then stop.", "向左转，前进约 10 米后停车。"],
                  ["Avoid obstacles and park beside the nearest object.", "绕开障碍，停在最近的物体旁边。"],
                ] as const
              ).map(([en, cn]) => (
                <button key={en} type="button" onClick={() => client.chooseCustom(zh ? cn : en)}>
                  {zh ? cn : en}
                </button>
              ))}
            </div>
          </>
        )}
        {pad && !edited && s.prompt === "goal" && (
          <p>
            {t(
              "The rover chooses its route. Scoring requires a STOP inside the circle in front of the sign.",
              "小车自己找板子和选路。验收时要主动停进板子前的圈里。",
            )}
          </p>
        )}
        {pad && !edited && s.prompt === "goal" && [candidate, baseline].includes("odometry") && (
          <p className="fd-caution">
            {t(
              "Prompt + odometry needs distances and turns. With only a goal it stops at the start.",
              "Prompt + odometry 只能按距离和角度行驶。只给目标时，它会在起点停车。",
            )}
          </p>
        )}
        <div className="fd-columns">
          <label>
            {t("Destination", "验收目标")}
            <select value={goal} aria-label="World goal" onChange={(e) => client.plan(e.target.value)}>
              <option value="">{t("Free · no score", "自由指令 · 不计分")}</option>
              {[...stations, ...other].map((g) => (
                <option key={g.id} value={g.id}>
                  {targetName(g, zh)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("Via", "先经过")}
            <select
              disabled={!pad}
              aria-label="World waypoint"
              value={via}
              onChange={(e) => client.plan(goal, e.target.value)}
            >
              <option value="">{t("Direct", "直接前往")}</option>
              {stations
                .filter((g) => g.id !== goal)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {targetName(g, zh)}
                  </option>
                ))}
            </select>
          </label>
        </div>
        {pad && !via && !edited && s.prompt === "goal" && (
          <label className="fd-checkbox">
            <input
              type="checkbox"
              aria-label="Include parking instruction"
              disabled={!plan || !!s.busy}
              checked={s.includeParking}
              onChange={(e) => client.choosePrompt("goal", e.target.checked)}
            />
            {t("Say where to park", "在指令里补充停车要求")}
          </label>
        )}
        {(pad || start.outOfView) && (
          <label className="fd-checkbox">
            <input
              type="checkbox"
              aria-label="Start with signs out of view"
              disabled={!!s.busy}
              checked={client.signsOutOfView}
              onChange={(e) => client.reconfigure({ outOfView: e.target.checked })}
            />
            {t("Start with signs out of view", "把标牌放在初始视野外")}
          </label>
        )}
        <label className="fd-instruction">
          <span>
            {t("Sent once at the start", "任务开始时发送一次")}
            {edited && (
              <button type="button" className="fd-inline" onClick={() => (s.goal ? client.choosePrompt(s.prompt) : client.update({ instruction: "", edited: false, custom: false }))}>
                <Undo2 />
                {t("Auto", "重新生成")}
              </button>
            )}
          </span>
          <textarea
            aria-label="World instruction"
            value={instruction}
            maxLength={800}
            rows={s.custom && count !== 1 ? 5 : 3}
            spellCheck={false}
            onChange={(e) =>
              client.update({ instruction: e.target.value, edited: true, count: s.custom ? count : 1 })
            }
            placeholder={t(
              "Enter your instruction. No automatic score without a destination.",
              "输入要小车执行的指令。不指定目标时仅记录数据。",
            )}
          />
        </label>
        {goal && plan?.reference?.distance == null && plan && (
          <p className="fd-warning">
            {t(
              "No route with this clearance. Change the start or destination.",
              "当前净距限制下没有参考路线，请换起点或目标。",
            )}
          </p>
        )}
        {edited && goal && (
          <p>{t("The selected destination still determines the score.", "自定义指令仍按已选目标验收。")}</p>
        )}
        <div className="fd-columns">
          <label>
            {t("Tasks", "任务数量")}
            <select
              value={count}
              aria-label="World rounds"
              disabled={!goal || (edited && !s.custom)}
              onChange={(e) => client.update({ count: +e.target.value })}
            >
              {[1, 2, 3, 5, 8, 10, 20, 50, 100, 0].map((n) => (
                <option key={n} value={n}>
                  {n ? n + " " + t(n === 1 ? "task" : "tasks", "轮") : t("Until stopped", "持续至手动停止")}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("Action budget", "每轮步数上限")}
            <input
              aria-label="World step budget"
              type="number"
              min="1"
              max={MAX_FIELD_STEPS}
              value={steps || ""}
              onChange={(e) => client.update({ steps: +e.target.value })}
            />
          </label>
        </div>
        {multi && (
          <>
            <label>
              {t("Next starting state", "下一轮从哪里开始")}
              <select
                aria-label="World continuation"
                value={continuous ? "continuous" : "independent"}
                onChange={(e) =>
                  client.update({ continuous: e.target.value === "continuous", rotate: false })
                }
              >
                <option value="continuous">{t("Continue at B’s endpoint", "接着 B 的终点继续走")}</option>
                <option value="independent">{t("New seed each round", "每轮换新种子")}</option>
              </select>
            </label>
            {!continuous && !room && (
              <label className="fd-checkbox">
                <input
                  aria-label="Cycle terrains"
                  type="checkbox"
                  checked={s.rotate}
                  onChange={(e) => client.update({ rotate: e.target.checked })}
                />
                {t("Cycle all eight terrains", "按顺序轮换八种环境")}
              </label>
            )}
            {pad && (
              <label className="fd-checkbox">
                <input
                  aria-label="Cycle goals"
                  type="checkbox"
                  checked={s.cycleGoals}
                  onChange={(e) => client.update({ cycleGoals: e.target.checked })}
                />
                {t("Rotate station colors", "轮换可用的目标颜色")}
              </label>
            )}
            <p>
              {t(
                "A fresh single prompt is generated for each task. Each completed trial is saved to disk.",
                "每轮只生成一条新指令，已完成的轮次会自动写入磁盘。",
              )}
            </p>
          </>
        )}
        <details>
          <summary>{t("Advanced controls", "高级设置")}</summary>
          <div className="fd-columns">
            <label>
              {t("Timeout · s", "单步超时 · 秒")}
              <input
                type="number"
                step=".05"
                min=".05"
                max="600"
                value={s.timeoutMs / 1000 || ""}
                onChange={(e) => client.update({ timeoutMs: Math.round(+e.target.value * 1000) })}
              />
            </label>
            <label>
              {t("Visual quality", "画质")}
              <select
                aria-label="World quality"
                value={quality}
                onChange={(e) => choose(e.target.value as Quality)}
              >
                {["Research", "Low", "Medium", "High"].map((q) => (
                  <option value={q} key={q}>
                    {q}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!room && !changing && !current && (
            <label className="fd-checkbox">
              <input
                type="checkbox"
                checked={cfg.events}
                onChange={(e) => client.reconfigure({ events: e.target.checked })}
              />
              {t("Temporary obstacles and weather", "临时障碍和天气事件")}
            </label>
          )}
          <p>
            {t(
              "A* · 0.75 m grid · 1.40 m clearance. The reference and scoring map stay with the referee.",
              "A* · 0.75 米栅格 · 1.40 米净距。参考路线和评分地图仅评测端可见。",
            )}
          </p>
        </details>
      </section>
    </>
  )
}

function Live({ client, f }: Props) {
  const { live, sequence: seq, zh, steps, rows, decision, sample, instruction, busy } = client.snapshot()
  const t = word(zh),
    status = f.field!
  return (
    <section className="fd-part" data-testid="world-live">
      <div className="fd-row">
        <h3>{t("In progress", "任务进行中")}</h3>
        <span>
          {seq?.index} / {seq?.total || "∞"}
        </span>
      </div>
      {seq?.perScene && (
        <b>
          {zh ? { room: "室内房间", world: "开放世界", changing: "无序世界" }[sceneAt(seq)!] : sceneAt(seq)} ·{" "}
          {sceneIndex(seq)} / {seq.perScene}
        </b>
      )}
      <p className="fd-prompt">{instruction}</p>
      <div className="fd-box">
        <div className="fd-row">
          <b>{live ? sideLabel(live.role) + " · " + live.controller.name : t("Preparing", "准备中")}</b>
          <span>
            {busy === "stop"
              ? t("Stopping", "停止中")
              : busy === "save"
                ? t("Saving", "存档中")
                : busy === "launch"
                  ? t("Loading", "加载中")
                  : f.paused
                    ? t("Paused", "暂停")
                    : status.phase === "thinking"
                      ? t("Inferring", "推理中")
                      : t("Driving", "行驶中")}
          </span>
        </div>
        <p>
          {live && sensorsText(live.controller.sensors)} · {t("Decision", "决策")} {status.step} / {steps}
        </p>
        <progress max={steps} value={status.step} />
        <div className="fd-metrics">
          <div>
            <span>{t("To goal", "终点距离")}</span>
            <b>{fmt(status.error, 1)} m</b>
          </div>
          <div>
            <span>{t("Travel", "实走")}</span>
            <b>{fmt(status.travel, 1)} m</b>
          </div>
          <div>
            <span>{t("Contacts", "接触")}</span>
            <b>{status.collisions}</b>
          </div>
        </div>
        <div className="fd-metrics">
          <div>
            <span>{t("Sim time", "仿真时间")}</span>
            <b>{fmt(status.elapsed, 1)} s</b>
          </div>
          <div>
            <span>{t("Latency", "本步耗时")}</span>
            <b>{fmt(decision?.ms ?? null, 0)} ms</b>
          </div>
          <div>
            <span>{t("Replans", "路线重算")}</span>
            <b>{Math.max(0, status.step - (status.phase === "done" ? 1 : 0))}</b>
          </div>
        </div>
        {decision && (
          <p>
            {decision.action.stop
              ? "STOP"
              : fmt(decision.action.speed) + " m/s  ·  " + fmt(decision.action.turn) + " rad/s"}
          </p>
        )}
      </div>
      {live && (
        <>
          <h3>{t("Policy inputs", "算法实际输入")}</h3>
          <Inputs sample={sample} />
          <p>
            {live.controller.instructionMode === "callback"
              ? t("Single instruction callback.", "开场指令回调一次。")
              : t("The adapter caches the one initial instruction.", "适配器缓存开场指令，兼容旧算法。")}{" "}
            {t("Updated paths stay with the evaluator.", "重算路线仅供评测端查看。")}
          </p>
        </>
      )}
      <div className="fd-row">
        <Waves />
        <span>{zh ? locales[f.weather] : f.weather}</span>
        <span>{f.mutation}</span>
      </div>
      <Totals rows={rows} zh={zh} />
    </section>
  )
}
export default function Dock(props: Props) {
  const { client, f } = props
  const s = useSyncExternalStore(client.subscribe, client.snapshot)
  const { zh, busy, menu, rows, history, result, start } = s,
    t = word(zh)
  const [library, setLibrary] = useState(false)
  const upload = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const active =
    !!s.live ||
    busy === "launch" ||
    busy === "drive" ||
    busy === "stop" ||
    busy === "save" ||
    (!!s.sequence && busy === "prepare" && (!!rows.length || !!s.sequence.perScene))
  const report = !!result && !busy
  const valid =
    menu &&
    s.candidate &&
    s.plan &&
    s.instruction.trim() &&
    (!s.goal || s.plan.reference?.distance != null) &&
    s.steps > 0 &&
    s.steps <= MAX_FIELD_STEPS &&
    Number.isInteger(s.steps)
  const phase = library ? "library" : report ? "report" : active ? "live" : "setup"
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [phase])
  useEffect(() => {
    document.title = "EvoTerra · VLN Drive"
    return () => {
      document.title = "EvoTerra"
    }
  }, [])
  return (
    <>
      <RouteMap client={client} state={s} f={f} chunks={props.chunks} />
      {!s.historic && (
        <div className="fd-location">
          <MapPin />
          <b>
            {f.config.room
              ? t("Studio", "室内房间")
              : zh
                ? locales[f.obs.surface.biome]
                : f.obs.surface.biome}
          </b>
          <i />
          {zh ? locales[f.weather] : f.weather}
          <span>·</span>
          {t("Simulation", "三维仿真")}
        </div>
      )}
      <aside className="fd" aria-label="VLN Drive" data-phase={phase}>
        <div className="fd-head">
          <div className="fd-mark">
            <Route />
          </div>
          <h2>{library ? t("Saved runs", "评测历史") : report ? t("Results", "评测结果") : "VLN Drive"}</h2>
          <button
            className="fd-icon"
            data-testid="world-history"
            aria-label="World history"
            disabled={!!busy}
            title={t("History and import", "历史与导入")}
            onClick={() => {
              setLibrary(!library)
              if (!library && menu) void client.refresh()
            }}
          >
            {library ? <X /> : <History />}
          </button>
          <button className="fd-lang" aria-label="World language" onClick={() => client.toggleLanguage()}>
            {zh ? "EN" : "中文"}
          </button>
        </div>
        {(s.error || s.note) && (
          <div role={s.error ? "alert" : "status"} className={"fd-note" + (s.error ? " error" : "")}>
            <span>{s.error || s.note}</span>
            <button
              className="fd-icon"
              aria-label="Dismiss"
              onClick={() => client.update({ error: "", note: "" })}
            >
              <X />
            </button>
          </div>
        )}
        <div className="fd-body" ref={body}>
          {library ? (
            <section className="fd-part">
              <div className="fd-downloads">
                <button data-testid="world-import" onClick={() => upload.current?.click()}>
                  <FolderOpen />
                  {t("Open ZIP", "打开 ZIP")}
                </button>
                <a
                  className="fd-secondary"
                  href="./assets/world-report.html"
                  target="_blank"
                  rel="noopener"
                  data-testid="world-sample-report"
                >
                  {t("24 paired trials", "24 轮对照报告")}
                </a>
                <a
                  className="fd-secondary"
                  href="./assets/world-100.html"
                  target="_blank"
                  rel="noopener"
                  data-testid="world-endurance-report"
                >
                  {t("100 changing trials", "无序世界 100 轮")}
                </a>
                <button
                  data-testid="world-example"
                  onClick={() => {
                    setLibrary(false)
                    void client.importFile()
                  }}
                >
                  <Route />
                  {t("Missed stop", "停车失败示例")}
                </button>
                <button
                  data-testid="world-lidar"
                  onClick={() => {
                    setLibrary(false)
                    void client.importFile(undefined, true)
                  }}
                >
                  <ScanLine />
                  {t("RGB-D + LiDAR", "雷达与深度示例")}
                </button>
                <input
                  hidden
                  ref={upload}
                  aria-label="Import world recording"
                  type="file"
                  accept=".zip"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0]
                    e.currentTarget.value = ""
                    if (file) {
                      setLibrary(false)
                      void client.importFile(file)
                    }
                  }}
                />
              </div>
              <p>
                {t(
                  "Choose a full trial ZIP. The browser checks the recording locally without running a policy.",
                  "选择单轮完整数据包，浏览器会在本机核对存档，全程无需运行算法。",
                )}
              </p>
              {!history.length && menu && (
                <p>{t("Completed drives will appear here.", "完成的任务会出现在这里。")}</p>
              )}
              {history.map((r) => (
                <button
                  className="fd-history"
                  key={r.id}
                  onClick={() => {
                    setLibrary(false)
                    void client.history(r.id)
                  }}
                >
                  <div>
                    <b>{r.candidate.name}</b>
                    <span>{zh ? outcomes[r.candidate.outcome] : r.candidate.outcome}</span>
                  </div>
                  <small>
                    {r.sequence.index > 1 && t(`${r.sequence.index} trials · `, `${r.sequence.index} 轮 · `)}
                    {r.sequence.perScene
                      ? t("Three scenes", "三场景")
                      : r.setting === "room"
                        ? t("Room", "室内")
                        : zh
                          ? locales[r.biome]
                          : r.biome}{" "}
                    · {r.seed} · {new Date(r.created).toLocaleString()}
                  </small>
                </button>
              ))}
            </section>
          ) : report ? (
            <Results client={client} continuous={()=>props.continuous(true)} />
          ) : active ? (
            <Live {...props} />
          ) : (
            <>
              {!busy && rows.length > 0 && (
                <section className="fd-part">
                  <Totals rows={rows} zh={zh} />
                  <TrialGrid client={client} />
                  <div className="fd-downloads">
                    <button onClick={() => client.download("series.html")}>{t("Series", "汇总报告")}</button>
                    <button onClick={() => client.download("series.csv")}>{t("All rows", "全批 CSV")}</button>
                    <button onClick={() => client.download("series.json")}>
                      {t("All scores", "全批 JSON")}
                    </button>
                    <button onClick={() => client.download("series.zip")}>
                      {t("All trials", "全批原始包")}
                    </button>
                  </div>
                </section>
              )}
              <Panel {...props} />
            </>
          )}
        </div>
        <div className="fd-foot">
          {library ? (
            <button className="fd-secondary" onClick={() => setLibrary(false)}>
              <ArrowLeft />
              {t("Back", "返回")}
            </button>
          ) : report ? (
            <ResultActions client={client} />
          ) : busy ? (
            <button
              className="fd-secondary"
              data-testid="world-cancel"
              disabled={busy === "history" || busy === "stop" || (busy === "prepare" && !active)}
              onClick={() => client.cancel()}
            >
              {busy === "prepare" ||
              busy === "history" ||
              busy === "launch" ||
              busy === "stop" ||
              busy === "save" ||
              busy === "inspect" ? (
                <LoaderCircle className="fd-spin" />
              ) : (
                <Square />
              )}
              {busy === "stop"
                ? t("Stopping", "停止中")
                : busy === "prepare"
                  ? t("Planning", "规划中")
                  : busy === "history"
                    ? t("Loading", "读取中")
                    : t("Cancel", "停止运行")}
            </button>
          ) : (
            <>
              <button
                className="fd-secondary"
                data-testid="world-return"
                onClick={() => client.returnToWorld()}
              >
                <ArrowLeft />
                {t("Explore", "返回探索")}
              </button>
              <button
                className="fd-primary"
                data-testid="world-run"
                disabled={!valid}
                onClick={() => client.run()}
              >
                <Play fill="currentColor" />
                {s.count === 1
                  ? s.baseline
                    ? t("Run A / B", "运行 A / B")
                    : t("Run policy", "运行算法")
                  : t("Run series", "连续运行")}
              </button>
            </>
          )}
        </div>
        {!busy && !library && start && (
          <button
            className="fd-scroll"
            aria-label="More controls"
            onClick={() => body.current?.scrollBy({ top: 280, behavior: "smooth" })}
          >
            <ChevronDown />
          </button>
        )}
      </aside>
    </>
  )
}

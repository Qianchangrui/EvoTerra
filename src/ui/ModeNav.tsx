import { Compass, FlaskConical, Route } from "lucide-react"

type Policies = { candidate: string; baseline: string }
type ModeProps = { zh: boolean } & (
  | ({ active: "lab" } & Policies)
  | ({ active: "drive"; onExplore: () => void; locked: boolean } & Policies)
  | { active: "explore"; onDrive: () => void }
)

// Exploration and Drive share a simulation worker. Use its in-memory
// handoff for those two destinations. Lab has an independent runner.
export function ModeNav(props: ModeProps) {
  const { active, zh } = props
  const params = new URLSearchParams({ lang: zh ? "zh" : "en" })
  if (active !== "explore") {
    params.set("agent", props.candidate)
    params.set("base", props.baseline)
  }
  const lab = (
    <>
      <FlaskConical aria-hidden="true" />
      VLN Lab
    </>
  )
  const drive = (
    <>
      <Route aria-hidden="true" />
      VLN Drive
    </>
  )
  const explore = (
    <>
      <Compass aria-hidden="true" />
      {zh ? "开放世界探索" : "Open World"}
    </>
  )
  return (
    <nav className="mode-nav" aria-label={zh ? "模式切换" : "Simulation modes"} lang={zh ? "zh-CN" : "en"}>
      {active === "lab" ? (
        <span aria-current="page">{lab}</span>
      ) : (
        <a
          href={"?vln&" + params}
          target="_blank"
          rel="noopener"
          title={zh ? "在新标签页对比导航算法" : "Compare navigation algorithms in a new tab"}
        >
          {lab}
        </a>
      )}
      {active === "drive" ? (
        <span aria-current="page">{drive}</span>
      ) : active === "lab" ? (
        <a
          href={"?drive&seed=42&" + params}
          target="_blank"
          rel="noopener"
          title={zh ? "在新标签页用所选算法驾驶小车" : "Drive with the selected controllers in a new tab"}
        >
          {drive}
        </a>
      ) : (
        <button
          type="button"
          onClick={props.onDrive}
          title={zh ? "从当前车位开始评测" : "Run VLN on this rover"}
        >
          {drive}
        </button>
      )}
      {active === "explore" ? (
        <span aria-current="page">{explore}</span>
      ) : active === "lab" ? (
        <a href={zh ? "./?lang=zh" : "./?lang=en"} title={zh ? "打开自主探索世界" : "Explore the open world"}>
          {explore}
        </a>
      ) : (
        <button
          type="button"
          onClick={props.onExplore}
          disabled={props.locked}
          title={
            props.locked
              ? zh
                ? "请先结束或停止当前驾驶任务"
                : "Finish or cancel the current drive first"
              : zh
                ? "返回原来的探索进度"
                : "Return to the original simulation"
          }
        >
          {explore}
        </button>
      )}
    </nav>
  )
}

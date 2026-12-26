import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Square } from "lucide-react"
import type { Direction, Input } from "./messages"

type Send = (m: Input) => void
const keys: Record<string, Direction> = {
  KeyW: "up",
  KeyS: "down",
  KeyA: "left",
  KeyD: "right",
  ArrowUp: "up",
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowDown: "down",
}
const buttons = [
  ["up", ArrowUp, "Forward", "前进"],
  ["left", ArrowLeft, "Turn left", "左转"],
  ["right", ArrowRight, "Turn right", "右转"],
  ["down", ArrowDown, "Reverse", "后退"],
] as const

export function useSteering(send: Send) {
  const pressed = useRef(new Map<string, Direction>())
  const [held, setHeld] = useState<Set<Direction>>(new Set())
  const change = useCallback(
    (key: string, d?: Direction) => {
      const c = pressed.current
      if (d) c.set(key, d)
      else if (!c.delete(key)) return
      const set = new Set(c.values())
      setHeld(set)
      send({
        type: "steer",
        speed: (set.has("up") ? 2.5 : 0) - (set.has("down") ? 1.5 : 0),
        turn: (Number(set.has("left")) - Number(set.has("right"))) * 1.36,
      })
    },
    [send],
  )
  const clear = useCallback(() => {
    if (!pressed.current.size) return
    pressed.current.clear()
    setHeld(new Set())
    send({ type: "steer", speed: 0, turn: 0 })
  }, [send])
  const brake = useCallback(() => {
    clear()
    send({ type: "brake" })
  }, [send, clear])
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return
      if (
        e.target instanceof HTMLElement &&
        (e.target.matches("textarea,input,select") || e.target.isContentEditable)
      )
        return
      if (e.code === "Space" && !(e.target instanceof HTMLElement && e.target.closest("button,a"))) {
        e.preventDefault()
        if (!e.repeat) brake()
      }
      if (!Object.hasOwn(keys, e.code)) return
      e.preventDefault()
      if (!e.repeat) change(e.code, keys[e.code])
    }
    const up = (e: KeyboardEvent) => change(e.code)
    window.addEventListener("keydown", down)
    window.addEventListener("keyup", up)
    window.addEventListener("blur", clear)
    window.addEventListener("pagehide", clear)
    document.addEventListener("visibilitychange", clear)
    return () => {
      window.removeEventListener("keydown", down)
      window.removeEventListener("keyup", up)
      window.removeEventListener("blur", clear)
      window.removeEventListener("pagehide", clear)
      document.removeEventListener("visibilitychange", clear)
    }
  }, [change, clear, brake])
  return { held, change, clear, brake }
}

export function Pad({ zh, driver }: { zh: boolean; driver: ReturnType<typeof useSteering> }) {
  return (
    <div className="pad" role="group" aria-label={zh ? "手动驾驶" : "Manual drive"}>
      {buttons.map(([id, Icon, en, cn]) => (
        <button
          key={id}
          className={id}
          aria-pressed={driver.held.has(id)}
          aria-label={zh ? cn : en}
          title={zh ? cn : en}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.preventDefault()
            e.currentTarget.setPointerCapture(e.pointerId)
            driver.change("p" + e.pointerId, id)
          }}
          onPointerUp={(e) => driver.change("p" + e.pointerId)}
          onLostPointerCapture={(e) => driver.change("p" + e.pointerId)}
          onPointerCancel={(e) => driver.change("p" + e.pointerId)}
          onKeyDown={(e) => {
            if (["Space", "Enter"].includes(e.code)) {
              e.preventDefault()
              if (!e.repeat) driver.change(e.code, id)
            }
          }}
          onBlur={driver.clear}
        >
          <Icon size={22} strokeWidth={2.2} />
        </button>
      ))}
      <button
        className="stop"
        onClick={driver.brake}
        title={zh ? "刹车" : "Brake"}
        aria-label={zh ? "刹车" : "Brake"}
      >
        <Square size={15} fill="currentColor" />
      </button>
    </div>
  )
}

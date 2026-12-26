export type Profile = {
  name: string
  speed: number
  turn: number
  safety: number
  terrain: number
  inflation: number
  lookahead: number
  gain: number
  replan: number
  dynamic: number
}
export const profiles: Profile[] = [
  {
    name: "Balanced",
    speed: 3.1,
    turn: 1.48,
    safety: 0.68,
    terrain: 1.8,
    inflation: 1.5,
    lookahead: 2.65,
    gain: 1,
    replan: 1.45,
    dynamic: 1,
  },
  {
    name: "Cautious",
    speed: 2.1,
    turn: 1.19,
    safety: 0.92,
    terrain: 2.9,
    inflation: 1.95,
    lookahead: 2.05,
    gain: 0.84,
    replan: 1.93,
    dynamic: 1.6,
  },
  {
    name: "Survey",
    speed: 3.65,
    turn: 1.64,
    safety: 0.54,
    terrain: 1.31,
    inflation: 1.41,
    lookahead: 2.85,
    gain: 1.32,
    replan: 1.39,
    dynamic: 0.82,
  },
  {
    name: "Traction",
    speed: 1.82,
    turn: 1.02,
    safety: 0.71,
    terrain: 3.4,
    inflation: 1.5,
    lookahead: 2.3,
    gain: 1.12,
    replan: 1.6,
    dynamic: 1.23,
  },
]

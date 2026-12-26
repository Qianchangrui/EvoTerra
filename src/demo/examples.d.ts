// JS examples remain directly usable by the command-line evaluator.
declare module "*examples/vln/field.mjs" {
  export const SENSORS: import("../vln/protocol").Sensor[]
  export class Agent {
    on_instruction(text: string): void
    act(
      obs: import("../vln/protocol").Motion & {
        dt: number
        width?: number
        height?: number
        hfov_deg?: number
        rgb?: Uint8Array
        depth_mm?: Uint16Array
      },
    ): unknown
  }
}
declare module "*examples/vln/odometry.mjs" {
  export { Agent, SENSORS } from "*examples/vln/field.mjs"
}
declare const __STATION_HASH__: string
declare const __ODOMETRY_HASH__: string

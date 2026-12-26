/** A diagnostic control. It sees depth but ignores the instruction. */
export function act({depth_mm, width, height}) {
  const d=depth_mm[Math.floor(height/2)*width+Math.floor(width/2)]
  return d>0&&d<3250 ? "STOP":"MOVE_FORWARD"
}

// A deliberately small, local example for marked stations. It cannot read
// the evaluator map, target pose, reference or trial seed.
export const SENSORS = ["rgb", "depth_mm"]
const clamp = (x,limit) => Math.max(-limit,Math.min(limit,x))
const angle = a => Math.atan2(Math.sin(a), Math.cos(a))
const hues = {blue:[35,123,249],orange:[255,103,25],green:[39,216,99]}
function board(obs, color) {
  const {width:w,height:h,rgb,depth_mm:d,hfov_deg:fov}=obs
  const [r,g,b]=hues[color]
  let sum=0
  const ranges=[]
  for(let y=0;y<Math.floor(.64*h);y++) for(let x=0;x<w;x++){
    const i=y*w+x
    if(!d[i]||Math.abs(rgb[i*3]-r)+Math.abs(rgb[i*3+1]-g)+Math.abs(rgb[i*3+2]-b)>61)continue
    sum+=x+.5
    ranges.push(d[i]/1000)
  }
  if(ranges.length<6)return null
  ranges.sort((a,b)=>a-b)
  const z=ranges[Math.floor(ranges.length*.5)]
  const turn=Math.atan((1-2*sum/(ranges.length*w))*Math.tan(fov*Math.PI/360))
  return {turn,distance:z/Math.cos(turn)}
}

// Reconstruct coarse *relative* legs from the single spoken instruction.
// Do not turn early just because the next clause mentions a turn.
function legs(text){
  let yaw=0,x=0,z=0
  const points=[]
  for(const phrase of text.toLowerCase().split(/, then |，再|。|\.\s+/)){
    const length=phrase.match(/(?:about |约 )(\d+)\s*(?:m\b|米)/)
    if(!length)continue
    const turn=phrase.match(/(\d+)°/)
    if(turn)yaw+=/left|左/.test(phrase)?Number(turn[1])*Math.PI/180:-Number(turn[1])*Math.PI/180
    else if(/around|掉头/.test(phrase))yaw+=Math.PI
    x+=Math.sin(yaw)*Number(length[1])
    z+=Math.cos(yaw)*Number(length[1])
    points.push({x,z,yaw})
  }
  return points
}
export class Agent {
  on_instruction(text){
    this.goals=Array.from(text.toLowerCase().replaceAll("蓝色","blue").replaceAll("绿色","green").replaceAll("橙色","orange")
      .matchAll(/\b(blue|green|orange)\b/g),m=>m[1])
    // Adjacent Chinese characters are non-word boundaries in JS.
    if(!this.goals.length) this.goals=["blue"]
    this.path=legs(text)
    this.x=this.z=this.heading=this.speed=0
    this.course=this.path[0]?.yaw??0
    this.seen=false
    this.lost=0
    this.back=0
    this.lastTurn=1
  }
  act(obs){
    const target=board(obs,this.goals[0])
    const yaw=this.heading+angle(obs.heading-this.heading)*.5
    const travel=(this.speed+obs.speed)*.5*obs.dt
    this.x+=travel*Math.sin(yaw)
    this.z+=travel*Math.cos(yaw)
    this.heading=obs.heading
    this.speed=obs.speed
    let aim
    while(this.path.length){
      const p=this.path[0],dx=p.x-this.x,dz=p.z-this.z
      if(Math.hypot(dx,dz)<1.1||dx*Math.sin(p.yaw)+dz*Math.cos(p.yaw)<-.25)this.path.shift()
      else{aim=Math.atan2(dx,dz);break}
    }
    if(obs.collision&&this.back===0)this.back=3
    if(this.back>0){
      this.back--
      return {speed:-1.15,turn:.76*this.lastTurn}
    }
    if(target&&(target.distance<11||this.path.length<=1)){
      const {distance,turn}=target
      this.seen=true
      this.course=obs.heading+turn
      this.lost=0
      if(distance<2.32 && Math.abs(turn)<.52){
        if(this.goals.length===1)return "STOP"
        this.goals.shift()
        this.seen=false
        this.course=obs.heading+this.lastTurn*1.25
        return "WAIT"
      }
      const steer=clamp(turn*1.85,1.45)
      this.lastTurn=turn>=0?1:-1
      const speed=Math.abs(turn)>.48?.36:Math.min(2.18,Math.max(.62,(distance-1.6)*.73))
      return {speed,turn:steer}
    }
    if(aim!==undefined){
      const error=angle(aim-obs.heading)
      const speed=Math.abs(error)>.67?.12:Math.abs(error)>.34?.92:1.84
      const steer=clamp(error*1.64,1.34)
      this.lastTurn=steer>=0?1:-1
      return {speed,turn:steer}
    }
    this.lost++
    const error=angle(this.course-obs.heading)
    if(this.lost<5||(!this.seen&&this.lost<14)){
      return {speed:Math.abs(error)>.55?0:1.34,turn:clamp(error*1.6,1.15)}
    }
    return {speed:.1,turn:this.lastTurn*.92}
  }
}

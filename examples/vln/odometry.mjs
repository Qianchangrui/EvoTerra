// A text + odometry baseline. It reads only the single generated prompt
// and integrates measured forward velocity. No camera or LiDAR.
export const SENSORS=[]
const norm=x=>Math.atan2(Math.sin(x),Math.cos(x))
export class Agent {
 on_instruction(text){
  this.legs=[]
  this.heading=0
  this.distance=0
  for(const part of text.toLowerCase().split(/, then |，再|。|\.\s+/)){
   const length=part.match(/(?:about |约 )(\d+)\s*(?:m\b|米)/)
   if(!length)continue
   const turn=part.match(/(\d+)°/)
   const delta=turn?(part.includes("right")||part.includes("右")?-1:1)*Number(turn[1])*Math.PI/180:/around|掉头/.test(part)?Math.PI:0
   this.heading=norm(this.heading+delta)
   this.legs.push({heading:this.heading,length:Number(length[1])})
  }
  if(this.legs.length)this.legs.at(-1).length+=.8
 }
 act(obs){
  if(!this.legs.length)return "STOP"
  this.distance+=Math.max(0,obs.speed)*obs.dt
  if(this.distance>=this.legs[0].length-.22){
    this.distance=0;this.legs.shift()
    if(!this.legs.length)return "STOP"
  }
  const error=norm(this.legs[0].heading-obs.heading)
  return {speed:Math.abs(error)>.38?0:Math.min(1.85,Math.max(.66,this.legs[0].length-this.distance)),turn:Math.max(-1.15,Math.min(1.15,error*1.65))}
 }
}

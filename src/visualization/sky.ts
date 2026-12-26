import * as T from "three"
import { clamp, noise, rng, smooth, TAU } from "../core/math"
import type { Biome, Weather } from "../core/config"

const skyMaterial = () =>
  new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      sun: { value: new T.Vector3(0.5, 0.48, -0.57) },
      zenith: { value: new T.Color() },
      horizon: { value: new T.Color() },
      daylight: { value: 1 },
      time: { value: 0 },
    },
    vertexShader: `
 varying vec3 ray;
 void main(){
  ray=position;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
 }`,
    fragmentShader: `
 varying vec3 ray;
 uniform float time, daylight;
 uniform vec3 sun,zenith,horizon;
 float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 float value(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
 }
 void main(){
   vec3 dir=normalize(ray);
   float alt=max(0.0,dir.y);
   float s=max(0.0,dot(dir,normalize(sun)));
   vec3 col=mix(horizon,zenith,pow(clamp(alt*1.34,0.,1.),.58));
   vec2 p=dir.xz/max(.08,dir.y)*1.35+time*.001;
   float a=.5*value(p)+.25*value(p*2.15)+.14*value(p*4.2)+.06*value(p*9.23)+.05*value(p*18.);
   float cloud=smoothstep(.49,.73,a)*smoothstep(.04,.23,alt);
   col=mix(col,vec3(1.,.98,.91)*(.11+.95*daylight),cloud*.95);
   col+=vec3(1.,.72,.4)*(pow(s,11.)*.34+pow(s,170.)*.65+smoothstep(.99949,.99967,s)*2.7)*daylight;
   gl_FragColor=vec4(col,1.);
   #include <colorspace_fragment>
 }`,
  })
// A non-colliding far field beyond the instrumented world. The relief is
// generated from the scene seed, with separate rocky and snow strata.
function peaks(seed: number) {
  const xyz: number[] = [],
    colors: number[] = [],
    ids: number[] = []
  const steps = 264,
    layers = 18
  for (let j = 0; j <= layers; j++)
    for (let i = 0; i <= steps; i++) {
      const theta = (i * TAU) / steps,
        sn = Math.sin(theta),
        cs = Math.cos(theta)
      const r = 29 + j * 6.4
      const n = noise(seed + 527, cs * 7, sn * 7),
        rock = noise(seed + 93, cs * 25 + j * 0.23, sn * 25 + j * 0.5)
      const grain = noise(seed + 62, sn * 68 + j, cs * 68 + j * 0.48)
      const height = (4 + smooth((j - 2) / 13) * (16 + 10 * n + 5 * rock + 2 * grain)) * smooth(j / 5) - 3
      xyz.push(r * sn, height, r * cs)
      const stone = new T.Color(0x74828b)
        .lerp(new T.Color(0x414e61), clamp(0.47 * rock + 0.4))
        .multiplyScalar(0.78 + grain * 0.22)
      const low = new T.Color(0x39594c).lerp(new T.Color(0x69805a), clamp(rock))
      low.lerp(stone, smooth((height + rock * 3 - 3) / 6))
      low.lerp(new T.Color(0xe8eee9), smooth((height + rock * 3 + grain * 4 - 16) / 5))
      colors.push(low.r, low.g, low.b)
      if (j && i) {
        const k = j * (steps + 1) + i
        ids.push(k - steps - 2, k - steps - 1, k, k - steps - 2, k, k - 1)
      }
    }
  const g = new T.BufferGeometry()
  g.setAttribute("position", new T.Float32BufferAttribute(xyz, 3))
  g.setAttribute("color", new T.Float32BufferAttribute(colors, 3))
  g.setIndex(ids)
  return new T.Mesh(
    g,
    new T.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: T.DoubleSide }),
  )
}
export class Atmosphere {
  sky = new T.Mesh(new T.SphereGeometry(285, 36, 22), skyMaterial())
  ridge: T.Mesh
  light = new T.DirectionalLight(0xffe2ae, 2.3)
  ambient = new T.HemisphereLight(0xe4f3ff, 0xd8be94, 1.85)
  fog = new T.FogExp2(0xd0e3ec, 0.014)
  rain: T.Points<T.BufferGeometry, T.PointsMaterial>
  constructor(scene: T.Scene, seed: number) {
    const light = this.light
    light.castShadow = true
    Object.assign(light.shadow.camera, { near: 2, far: 105, left: -21, right: 21, top: 21, bottom: -21 })
    light.shadow.camera.updateProjectionMatrix()
    light.shadow.mapSize.set(1536, 1536)
    light.shadow.normalBias = 0.022
    light.shadow.bias = -0.00032
    this.ridge = peaks(seed)
    const random = rng(seed),
      drops = Array.from({ length: 1800 * 3 }, () => random() * 32 - 16)
    const g = new T.BufferGeometry()
    g.setAttribute("position", new T.Float32BufferAttribute(drops, 3))
    this.rain = new T.Points(
      g,
      new T.PointsMaterial({
        color: 0xccdbe8,
        transparent: true,
        opacity: 0.76,
        size: 0.047,
        depthWrite: false,
      }),
    )
    this.sky.renderOrder = -100
    scene.add(this.ridge, this.sky, light, light.target, this.ambient, this.rain)
    scene.fog = this.fog
  }
  update(p: T.Vector3, camera: T.Camera, t: number, weather: Weather, biome: Biome) {
    const snow = biome === "Snow"
    const cloudy = weather === "Rain" || weather === "Fog",
      dust = weather === "Dust"
    const day = weather === "Night" ? 0 : smooth((Math.cos(t * 0.008 - 0.48) + 0.45) * 1.12)
    const uniforms = this.sky.material.uniforms
    this.sky.position.copy(camera.position)
    this.ridge.position.set(p.x, Math.min(p.y - 1, 0), p.z)
    this.ridge.scale.y = biome === "Mountains" ? 1.6 : biome === "Desert" ? 0.56 : 1
    ;(this.ridge.material as T.MeshLambertMaterial).color.setHex(biome === "Desert" ? 0xffba89 : 0xffffff)
    const a = -1.07 + t * 0.004
    const dir = new T.Vector3(Math.sin(a), 0.27 + day * 0.59, Math.cos(a)).normalize()
    this.light.position.copy(p).addScaledVector(dir, 49)
    this.light.target.position.copy(p)
    this.light.intensity = (cloudy ? 1.38 : 2.91) * day + 0.16
    this.ambient.intensity = 0.44 + (cloudy ? 1.42 : 1.44) * day
    this.ambient.color.set(0x789ad6).lerp(new T.Color(0xe0f1ff), day)
    this.light.color.set(0xffce91).lerp(new T.Color(0xffe7c4), day)
    this.fog.density =
      weather === "Fog"
        ? 0.055
        : dust
          ? 0.046
          : weather === "Rain"
            ? 0.026
            : snow
              ? 0.025
              : 0.0123 + (1 - day) * 0.013
    this.fog.color.set(0x17263d).lerp(new T.Color(cloudy ? 0xc6d3dc : dust ? 0xe8c097 : 0xdce9e9), day)
    uniforms.sun.value.copy(dir)
    uniforms.time.value = t
    uniforms.daylight.value = day
    uniforms.horizon.value.copy(this.fog.color)
    uniforms.zenith.value.set(0x08152c).lerp(new T.Color(cloudy ? 0x72899b : dust ? 0x98aeb2 : 0x418aca), day)
    this.rain.visible = weather === "Rain" || dust || snow
    if (this.rain.visible) {
      this.rain.material.color.setHex(dust ? 0xffcb86 : snow ? 0xffffff : 0xc9e0f3)
      this.rain.material.size = dust ? 0.039 : snow ? 0.073 : 0.042
      this.rain.position.copy(p)
      const v = this.rain.geometry.getAttribute("position")
      for (let i = 0; i < v.count; i++) {
        const m = i * 87.31
        v.setY(i, ((m + 32 - ((t * (dust ? 0.35 : snow ? 1.56 : 12)) % 32)) % 32) - 16)
        v.setX(i, ((m * 1.63 + t * (dust ? 9 : 1.2)) % 32) - 16)
      }
      v.needsUpdate = true
    }
    return 1 - day
  }
}

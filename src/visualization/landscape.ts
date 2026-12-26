import * as T from "three"
import { clamp, hash, noise, rng } from "../core/math"
import type { Biome } from "../core/config"
import type { Land } from "../terrain/land"
import type { Chunk, Obstacle } from "../world/generate"
import { prop } from "./props"
import { ceiling, interior } from "./interior"
import { addPiece, Batches, type Batch, type Quality } from "./batches"

const soils: Record<Biome, [number, number, number]> = {
  Grassland: [0x4f773d, 0xabb859, 0xc4a77a],
  Forest: [0x314c34, 0x718448, 0x998065],
  Desert: [0xc38c50, 0xeece87, 0xeac58a],
  Mountains: [0x58614d, 0x89906d, 0xb6a489],
  Snow: [0xb5cad9, 0xf3f8f6, 0xe1ebf1],
  Ruins: [0x746b5d, 0xaa967f, 0xaba394],
  Urban: [0x7d8282, 0x888980, 0x484c51],
  Warehouse: [0x757b80, 0x91908a, 0x626a70],
}
function texture(seed: number) {
  const random = rng(seed),
    bytes = new Uint8Array(256 * 256 * 4)
  for (let i = 0; i < 65536; i++) {
    const a = random(),
      x = i % 256,
      z = i >> 8
    const v = clamp(
      228 + (a - 0.5) * 35 + noise(seed, x * 0.25, z * 0.25) * 17 + (a < 0.027 ? -52 : 0),
      10,
      255,
    )
    bytes.set([v, v, v, 255], 4 * i)
  }
  const tex = new T.DataTexture(bytes, 256, 256)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.magFilter = T.LinearFilter
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}
function floor(land: Land, chunk: Chunk) {
  const { xyz, idx } = land.mesh(chunk.i, chunk.j),
    seed = land.config.seed
  const colors = new Float32Array(xyz.length),
    uv = new Float32Array((xyz.length / 3) * 2)
  const color = new T.Color(),
    a = new T.Color(),
    b = new T.Color()
  for (let k = 0; k < xyz.length; k += 3) {
    const x = xyz[k],
      z = xyz[k + 2]
    const { types, weights } = land.blend(x, z)
    const value = clamp(
      0.52 + noise(seed + 313, x / 5, z / 5) * 0.49 + noise(seed + 102, x * 0.85, z * 0.85) * 0.18,
    )
    color.set(0)
    const wet = noise(seed + 129, x / 7, z / 7)
    for (let j = 0; j < 4; j++) {
      if (!weights[j]) continue
      const biome = types[j],
        [dark, light, path] = soils[biome]
      const road = land.road(x, z, biome)
      a.setHex(dark).lerp(b.setHex(light), value).lerp(b.setHex(path), road)
      if (wet > 0.5 && biome === "Grassland") a.lerp(b.setHex(0x6f593e), clamp((wet - 0.5) * 3) * 0.87)
      if (
        (biome === "Snow" || chunk.recipe.challenge === "Slippery") &&
        land.surface({ x, z }, "Clear", chunk.recipe).material === "Ice"
      )
        a.lerp(b.setHex(0x94bdca), 0.66)
      color.add(a.multiplyScalar(weights[j]))
    }
    const scale = 0.92 + noise(seed + 8, x / 1.42, z / 1.42) * 0.074
    colors.set([color.r * scale, color.g * scale, color.b * scale], k)
    uv.set([x / 5, z / 5], (k / 3) * 2)
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute("position", new T.BufferAttribute(xyz, 3))
  geo.setIndex(new T.BufferAttribute(idx, 1))
  geo.setAttribute("color", new T.BufferAttribute(colors, 3))
  geo.setAttribute("uv", new T.BufferAttribute(uv, 2))
  geo.computeVertexNormals()
  return geo
}
function scatter(land: Land, chunk: Chunk, quality: Quality, near: boolean) {
  const batch: Batch[] = [],
    seed = land.config.seed,
    rand = rng(hash(seed + 401, chunk.i, chunk.j))
  const count = quality === "Research" ? 0 : quality === "Low" ? 480 : quality === "High" ? 6000 : 3200
  for (let j = 0; j < (near ? count : count * 0.2); j++) {
    const x = chunk.i * 32 + rand() * 32 - 16,
      z = chunk.j * 32 + rand() * 32 - 16
    const biome = land.biome(x, z),
      road = land.road(x, z, biome)
    if (biome === "Warehouse" || biome === "Urban") continue
    const y = land.height(x, z)
    const grass = biome === "Grassland" || biome === "Forest" || biome === "Mountains"
    if (grass && road < 0.37 && rand() > 0.13) {
      const size = 0.13 + rand() * 0.37
      const hue = rand()
      const c = hue < 0.29 ? 0x819842 : hue < 0.69 ? 0x52672d : 0xadb351
      addPiece(batch, "needle", c, x, y - 0.018, z, size * 1.26, size, size, rand() * 6)
      if (near && rand() < 0.085)
        addPiece(
          batch,
          "flower",
          rand() < 0.64 ? 0xfbd357 : 0xf6f3ce,
          x,
          y + size * 0.82,
          z,
          0.08,
          0.052,
          0.08,
        )
    } else if (rand() < (grass ? 0.33 : 0.27)) {
      const v = 0.035 + rand() ** 2 * (road > 0.4 ? 0.095 : 0.35)
      addPiece(
        batch,
        "stone",
        biome === "Snow" ? 0xe4f2f9 : rand() > 0.55 ? 0xb4a083 : 0x796e5e,
        x,
        y + 0.04 * v,
        z,
        v * 1.6,
        v * 0.78,
        v,
        rand() * 6,
      )
    }
  }
  if (chunk.biome === "Urban" || chunk.biome === "Warehouse") {
    for (const x of [-8, 8])
      for (let j = -14; j < 16; j += 4) {
        const x0 = chunk.i * 32 + x + (chunk.biome === "Warehouse" ? 3.97 : 8),
          z0 = chunk.j * 32 + j
        addPiece(
          batch,
          "box",
          chunk.biome === "Warehouse" ? 0xeeb948 : 0xece3bc,
          x0,
          land.height(x0, z0) + 0.035,
          z0,
          0.14,
          0.025,
          2.3,
        )
      }
  }
  return batch
}

export class Landscape {
  private roof?: ReturnType<typeof ceiling>
  root = new T.Group()
  material: T.MeshLambertMaterial
  floors = new Map<string, T.Mesh>()
  stored = new Map<string, { near: boolean; list: Batch[] }>()
  statics = new Batches(this.root)
  actors = new Batches(this.root)
  obstacles: Obstacle[] = []
  fixed: Obstacle[] = []
  constructor(
    readonly land: Land,
    readonly quality: Quality,
  ) {
    this.material = new T.MeshLambertMaterial({ map: texture(land.config.seed), vertexColors: true })
    if (land.config.room) this.root.add((this.roof = ceiling()))
  }
  sync(chunks: Chunk[], center: string) {
    for (const [key, obj] of this.floors)
      if (!chunks.some((c) => c.key === key)) {
        obj.removeFromParent()
        obj.geometry.dispose()
        this.floors.delete(key)
        this.stored.delete(key)
      }
    const list: Batch[] = []
    this.fixed = []
    for (const chunk of chunks) {
      if (!this.floors.has(chunk.key)) {
        const ground = new T.Mesh(floor(this.land, chunk), this.material)
        ground.receiveShadow = true
        this.root.add(ground)
        this.floors.set(chunk.key, ground)
      }
      const near = center === chunk.key
      const props = chunk.obstacles.filter((b) => !b.motion)
      this.fixed.push(...props)
      const cached = this.stored.get(chunk.key)
      if (!cached || cached.near !== near) {
        const items = this.land.config.room ? [] : scatter(this.land, chunk, this.quality, near)
        if (this.land.config.room) {
          if (chunk.key === "0,0") interior(items, props)
        } else
          for (const b of props)
            prop(items, b, !near || this.quality === "Low", this.land.biome(b.x, b.z) === "Snow")
        this.stored.set(chunk.key, { near, list: items })
      }
      list.push(...this.stored.get(chunk.key)!.list)
    }
    this.statics.update(list)
  }
  dynamic(movers: Obstacle[], events: Obstacle[]) {
    const batch: Batch[] = []
    const active = [...movers, ...events.filter((o) => !o.motion)]
    for (const b of active) prop(batch, b)
    this.actors.update(batch)
    this.obstacles = this.fixed.concat(active)
  }
  dispose() {
    this.roof?.geometry.dispose()
    this.roof?.material.map?.dispose()
    this.roof?.material.dispose()
    this.root.removeFromParent()
    for (const o of this.floors.values()) o.geometry.dispose()
    this.material.map?.dispose()
    this.material.dispose()
    this.statics.dispose()
    this.actors.dispose()
  }
}

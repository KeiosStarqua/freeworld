import palette from './biomes.json' with { type: 'json' }
import type { StreamChunkData } from '../streamWorld.ts'
import { NO_WATER, surfaceAt, validateSurface } from './sampling.ts'

export type SurfaceLod = 0 | 1 | 2
export interface MeshData {
  positions: Float32Array
  indices: Uint16Array
  normals: Float32Array
  colors: Float32Array
}
export interface SurfaceData {
  land: MeshData & { shadows: Float32Array }
  water: MeshData & { depths: Float32Array }
  cover: MeshData & { clusters: Int32Array }
}

type RGB = readonly [number, number, number]

function linear(hex: number): RGB {
  const channel = (n: number) => {
    const s = (n & 255) / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return [channel(hex >> 16), channel(hex >> 8), channel(hex)]
}

// Biome order in crates/worldgen/src/geography.rs. Material overrides choose
// the visible surface even when biome and effective material disagree.
const roles = [
  palette.ocean,
  palette.coast,
  palette.meadow,
  palette.forest,
  palette.highland,
  palette.wetland,
  palette.desert,
  palette.snow,
  palette.soil,
].map((role) => {
  function parse(hex: string) {
    if (!/^#[a-fA-F0-9]{6}$/.test(hex)) throw RangeError('Invalid terrain palette')
    return linear(Number.parseInt(hex.slice(1), 16))
  }
  return {
    ground: parse(role.ground),
    shadow: parse(role.shadow),
    foliage: parse(role.foliage),
    accent: parse(role.accent),
  }
})
const ivory = linear(0xffefcf)
const waterTint = linear(0x68b6ae)

function terrainRole(material: number, biome: number) {
  switch (material) {
    case 0:
      return 0
    case 1:
      return biome === 6 ? 6 : 1
    case 2:
      return biome === 3 ? 3 : 2
    case 3:
      return 8
    case 4:
      return 4
    case 5:
      return 7
    default:
      return 5
  }
}

// Each builder is bounded by a 32×32 chunk. Accumulating cross products
// keeps normal generation off the GPU upload path.
class Mesh {
  positions: number[] = []
  colors: number[] = []
  indices: number[] = []
  vertex(x: number, y: number, z: number, c: RGB, tint = 1) {
    this.colors.push(c[0] * tint, c[1] * tint, c[2] * tint)
    return this.positions.push(x, y, z) / 3 - 1
  }
  finish(): MeshData {
    const positions = Float32Array.from(this.positions)
    const indices = Uint16Array.from(this.indices)
    const normals = new Float32Array(positions.length)
    for (let k = 0; k < indices.length; k += 3) {
      const a = indices[k] * 3,
        b = indices[k + 1] * 3,
        c = indices[k + 2] * 3
      const bx = positions[b] - positions[a],
        by = positions[b + 1] - positions[a + 1],
        bz = positions[b + 2] - positions[a + 2]
      const cx = positions[c] - positions[a],
        cy = positions[c + 1] - positions[a + 1],
        cz = positions[c + 2] - positions[a + 2]
      const x = by * cz - bz * cy,
        y = bz * cx - bx * cz,
        z = bx * cy - by * cx
      for (let j = k; j < k + 3; j++) {
        const p = indices[j] * 3
        normals[p] += x
        normals[p + 1] += y
        normals[p + 2] += z
      }
    }
    for (let p = 0; p < normals.length; p += 3) {
      const length = Math.hypot(normals[p], normals[p + 1], normals[p + 2])
      normals[p] /= length
      normals[p + 1] /= length
      normals[p + 2] /= length
    }
    return { positions, indices, normals, colors: Float32Array.from(this.colors) }
  }
}

/** Exact simplification only. Sloping planar ramps qualify, but a one-eighth
 * edit anywhere off the plane forces this patch back to canonical triangles. */
function terrain(chunk: StreamChunkData, lod: SurfaceLod) {
  const { size, halo, heights, biomes, materials } = chunk
  const mesh = new Mesh()
  const step = size % (1 << lod) ? 1 : 1 << lod
  const merged = new Uint8Array(size * size)
  function planar(x: number, z: number) {
    const i = z * halo + x,
      c = z * size + x
    const h = heights[i],
      dx = heights[i + 1] - h,
      dz = heights[i + halo] - h
    for (let v = 0; v <= step; v++)
      for (let u = 0; u <= step; u++) {
        if (heights[i + v * halo + u] !== h + dx * u + dz * v) return false
        if (
          u < step &&
          v < step &&
          (biomes[c + v * size + u] !== biomes[c] || materials[c + v * size + u] !== materials[c])
        )
          return false
      }
    return true
  }
  if (step > 1)
    for (let z = 0; z < size; z += step)
      for (let x = 0; x < size; x += step) {
        if (planar(x, z)) merged[z * size + x] = 1
      }
  // Duplicate only material boundaries, where the same point needs two colors.
  const ids = new Map<number, number>()
  const shadows: number[] = []
  function vertex(x: number, z: number, role: number) {
    const i = z * halo + x
    const key = i * roles.length + role
    let id = ids.get(key)
    if (id === undefined) {
      id = mesh.vertex(x, heights[i] / 8, z, roles[role].ground)
      shadows.push(...roles[role].shadow)
      ids.set(key, id)
    }
    return id
  }
  function quad(x: number, z: number, width: number) {
    const cell = z * size + x
    const role = terrainRole(materials[cell], biomes[cell])
    const a = vertex(x, z, role),
      b = vertex(x + width, z, role)
    const c = vertex(x, z + width, role),
      d = vertex(x + width, z + width, role)
    mesh.indices.push(a, c, b, b, c, d)
  }
  for (let z = 0; z < size; z += step)
    for (let x = 0; x < size; x += step) {
      const i = z * size + x
      if (!merged[i]) {
        for (let v = 0; v < step; v++) for (let u = 0; u < step; u++) quad(x + u, z + v, 1)
        continue
      }
      // Every chunk edge stays at step 1, regardless of neighbor availability.
      const left = x === 0 || !merged[i - step]
      const right = x + step === size || !merged[i + step]
      const top = z === 0 || !merged[i - size * step]
      const bottom = z + step === size || !merged[i + size * step]
      if (!left && !right && !top && !bottom) {
        quad(x, z, step)
        continue
      }
      const role = terrainRole(materials[i], biomes[i])
      const center = vertex(x + step / 2, z + step / 2, role)
      let prev = vertex(x, z, role)
      function edge(px: number, pz: number) {
        const next = vertex(px, pz, role)
        mesh.indices.push(center, prev, next)
        prev = next
      }
      for (let k = left ? 1 : step; k <= step; k++) edge(x, z + k)
      for (let k = bottom ? 1 : step; k <= step; k++) edge(x + k, z + step)
      for (let k = right ? 1 : step; k <= step; k++) edge(x + step, z + step - k)
      for (let k = top ? 1 : step; k <= step; k++) edge(x + step - k, z)
    }
  return { ...mesh.finish(), shadows: Float32Array.from(shadows) }
}

type Bed = { x: number; z: number; h: number }

function waterSurface({ size, halo, heights, water }: StreamChunkData) {
  const mesh = new Mesh()
  const depths: number[] = []
  function emit(p: Bed, level: number) {
    mesh.vertex(p.x, level / 8, p.z, waterTint)
    depths.push((level - p.h) / 8)
  }
  // Clip the bed triangle against h < level and project the result to level.
  // Always interpolate from the submerged endpoint, even across chunk seams.
  function clip(points: Bed[], level: number) {
    // A shoreline vertex belongs to both of its incident edges. Include it
    // once, and only intersect edges whose endpoints straddle the plane.
    if (points.every((p) => p.h >= level)) return
    const start = depths.length
    let prev = points[2]
    for (const p of points) {
      const wet = p.h < level
      if ((wet && prev.h > level) || (prev.h < level && p.h > level)) {
        const low = wet ? p : prev,
          high = wet ? prev : p
        const t = (level - low.h) / (high.h - low.h)
        emit({ x: low.x + t * (high.x - low.x), z: low.z + t * (high.z - low.z), h: level }, level)
      }
      if (p.h <= level) emit(p, level)
      prev = p
    }
    for (let j = start + 2; j < depths.length; j++) mesh.indices.push(start, j - 1, j)
  }
  for (let z = 0; z < size; z++)
    for (let x = 0; x < size; x++) {
      const level = water[z * size + x]
      if (level === NO_WATER) continue
      const i = z * halo + x
      const a = { x, z, h: heights[i] },
        b = { x: x + 1, z, h: heights[i + 1] }
      const c = { x, z: z + 1, h: heights[i + halo] },
        d = { x: x + 1, z: z + 1, h: heights[i + halo + 1] }
      if (Math.max(a.h, b.h, c.h, d.h) < level) {
        const base = depths.length
        emit(a, level)
        emit(b, level)
        emit(c, level)
        emit(d, level)
        mesh.indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3)
      } else {
        clip([a, c, b], level)
        clip([b, c, d], level)
      }
    }
  return { ...mesh.finish(), depths: Float32Array.from(depths) }
}

// Fixed unsigned cosmetic substreams for a single candidate per global cell.
function roll(x: number, z: number, salt: number) {
  let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca77) ^ Math.imul(salt, 0xc2b2ae3d)
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function cover(chunk: StreamChunkData, lod: SurfaceLod) {
  const mesh = new Mesh()
  const clusters: number[] = []
  const finish = () => ({ ...mesh.finish(), clusters: Int32Array.from(clusters) })
  if (lod === 2) return finish()
  const { size, halo, heights, biomes, materials, water, entities } = chunk
  const ox = chunk.cx * size,
    oz = chunk.cz * size
  const occupied = new Uint8Array(size * size)
  // Settlement radii match worldgen/entities.rs, including intersecting lots.
  for (const e of entities) {
    const radius = [0, 5, 3, 4, 2][e.template] ?? 0
    const x = Math.floor(e.x / 8) - ox,
      z = Math.floor(e.z / 8) - oz
    for (let j = Math.max(0, z - radius - 1); j <= Math.min(size - 1, z + radius); j++)
      for (let i = Math.max(0, x - radius - 1); i <= Math.min(size - 1, x + radius); i++)
        occupied[j * size + i] = 1
  }
  let count = 0
  for (let z = 0; z < size; z++)
    for (let x = 0; x < size; x++) {
      const cell = z * size + x
      if (
        occupied[cell] ||
        water[cell] !== NO_WATER ||
        (materials[cell] !== 2 && materials[cell] !== 6)
      )
        continue
      const gx = ox + x,
        gz = oz + z
      const density = roll(gx, gz, 1)
      if (density > 0.46 || (lod === 1 && density > 0.12)) continue
      const i = z * halo + x
      const a = heights[i],
        b = heights[i + 1],
        c = heights[i + halo],
        d = heights[i + halo + 1]
      if (Math.max(a, b, c, d) - Math.min(a, b, c, d) > 3) continue
      const px = x + 0.19 + (x === size - 1 ? 0.18 : 0.62) * roll(gx, gz, 2),
        pz = z + 0.19 + (z === size - 1 ? 0.18 : 0.62) * roll(gx, gz, 3)
      const y = surfaceAt(chunk, ox + px, oz + pz)
      const height = 0.14 + 0.16 * roll(gx, gz, 4)
      const yaw = roll(gx, gz, 5) * 2 * Math.PI
      const biome = roles[biomes[cell]]
      const leaf = biome.foliage
      const flower = roll(gx, gz, 6) < 0.14
      const petal = roll(gx, gz, 7) < 0.35 ? ivory : biome.accent
      const blades = lod === 1 ? 3 : 5
      for (let k = 0; k < blades; k++) {
        const angle = yaw + (k * 2 * Math.PI) / blades
        const dx = Math.cos(angle),
          dz = Math.sin(angle)
        const u = px + 0.035 * dx,
          v = pz + 0.035 * dz
        const base = mesh.vertex(u - dz * 0.045, y - 0.026, v + dx * 0.045, leaf, 0.75)
        mesh.vertex(u + dz * 0.045, y - 0.026, v - dx * 0.045, leaf, 0.75)
        mesh.vertex(u + 0.09 * dx, y + height * (1 - k * 0.11), v + 0.09 * dz, leaf, 1.85)
        mesh.indices.push(base, base + 1, base + 2)
        if (flower) {
          const p = mesh.vertex(px, y + height * 0.83, pz, petal)
          mesh.vertex(
            u + dx * 0.05 - dz * 0.04,
            y + height + 0.02,
            v + dz * 0.05 + dx * 0.04,
            petal,
          )
          mesh.vertex(
            u + dx * 0.05 + dz * 0.04,
            y + height + 0.02,
            v + dz * 0.05 - dx * 0.04,
            petal,
          )
          mesh.indices.push(p, p + 1, p + 2)
        }
      }
      clusters.push(Math.round(ox + px), Math.round(oz + pz), mesh.indices.length)
      if (++count >= (lod === 0 ? 600 : 150)) return finish()
    }
  return finish()
}

export function prepareSurface(chunk: StreamChunkData, lod: SurfaceLod): SurfaceData {
  validateSurface(chunk)
  if (lod !== 0 && lod !== 1 && lod !== 2) throw RangeError('Invalid Strata LOD')
  return { land: terrain(chunk, lod), water: waterSurface(chunk), cover: cover(chunk, lod) }
}

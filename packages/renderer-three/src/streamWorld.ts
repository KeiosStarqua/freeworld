// Pure Three.js builders for streamed World Storage chunks (32x32 cells + 33x33 halo).
// No persistence, networking or world-storage imports: callers pass resolved chunk data.
import * as T from 'three'
import { streamModel } from './streamModels.ts'
import { geometries, materials, random } from './art.ts'

export interface StreamEntity {
  id: string
  template: number
  /** Quantized coordinates in 1/8 tile units. */
  x: number
  y: number
  z: number
  rot: number
  /** 1024 = 1.0 scale. */
  scale: number
}

export interface StreamChunkData {
  status?: "generated"|"pending"|"synced"|"offline"
  cx: number
  cz: number
  size: number
  halo: number
  heights: ArrayLike<number>
  biomes: ArrayLike<number>
  materials: ArrayLike<number>
  water: ArrayLike<number>
  entities: readonly StreamEntity[]
}

const NO_WATER = -2147483648
const WATER = 0

const MATERIAL_COLORS = [0x48aaa8, 0xeac486, 0x89b849, 0xa6b958, 0x999588, 0xf1f3ee, 0x719054]

// Ground details share a single draw per chunk. Sample within the first
// triangle of each cell so the base follows the actual rendered slope.
function groundCover(chunk: StreamChunkData): T.Mesh | undefined {
  const positions: number[] = []
  const colors: number[] = []
  const n = chunk.size + 1
  const shade = new T.Color()
  for (let z = 0; z < chunk.size; z++) {
    for (let x = 0; x < chunk.size; x++) {
      const cell = z * chunk.size + x
      const mat = chunk.materials[cell]
      const sand = mat === 1
      if ((!sand && mat !== 2 && mat !== 3 && mat !== 6) || chunk.water[cell] !== NO_WATER) continue
      const gx = chunk.cx * chunk.size + x
      const gz = chunk.cz * chunk.size + z
      const roll = random(gx, gz, 1)
      if (roll > (sand ? 0.075 : 0.33)) continue
      const u = 0.08 + random(gx, gz, 2) * 0.65
      const v = 0.08 + random(gx, gz, 3) * (0.84 - u)
      const i = z * n + x
      const a = chunk.heights[i] ?? 0
      const y =
        (a + ((chunk.heights[i + 1] ?? a) - a) * u + ((chunk.heights[i + n] ?? a) - a) * v) / 8
      if (y < 0.04) continue
      const px = x + u,
        pz = z + v
      const flower = !sand && roll < 0.044
      const h = (sand ? 0.04 : 0.12) * (1 + random(gx, gz, 4))
      if (flower) {
        positions.push(px - 0.014, y - 0.02, pz, px + 0.014, y - 0.02, pz, px, y + h + 0.015, pz)
        shade.setHex(0x518632)
        for (let k = 0; k < 3; k++) colors.push(shade.r, shade.g, shade.b)
      }
      for (let j = 0; j < 5; j++) {
        const angle = u * 10 + j * Math.PI * 0.4
        const dx = Math.cos(angle),
          dz = Math.sin(angle)
        const radius = sand ? 0.105 : 0.055
        const bx = px + dx * radius,
          bz = pz + dz * radius
        if (sand) {
          positions.push(
            bx,
            y - 0.015,
            bz,
            px,
            y + h,
            pz,
            px + radius * Math.cos(angle + Math.PI * 0.4),
            y - 0.015,
            pz + radius * Math.sin(angle + Math.PI * 0.4),
          )
          shade.setHex(j % 2 ? 0xc79566 : 0xdba976)
        } else {
          positions.push(
            bx - dz * 0.036,
            y - 0.035,
            bz + dx * 0.036,
            bx + dz * 0.036,
            y - 0.035,
            bz - dx * 0.036,
            bx + dx * 0.086,
            y + h * (1 - 0.13 * j),
            bz + dz * 0.086,
          )
          shade.setHex(j % 2 ? 0x639337 : 0x95be42)
          if (flower) {
            for (let k = 0; k < 3; k++) colors.push(shade.r, shade.g, shade.b)
            positions.push(
              px,
              y + h,
              pz,
              bx - dz * 0.042,
              y + h + 0.035,
              bz + dx * 0.042,
              bx + dz * 0.042,
              y + h + 0.035,
              bz - dx * 0.042,
            )
            shade.setHex(roll < 0.022 ? 0xffb51e : 0xfff4df)
          }
        }
        for (let k = 0; k < 3; k++) colors.push(shade.r, shade.g, shade.b)
      }
    }
  }
  if (!positions.length) return
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  const mesh = new T.Mesh(
    geometry,
    new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }),
  )
  mesh.receiveShadow = true
  mesh.position.set(chunk.cx * chunk.size, 0, chunk.cz * chunk.size)
  mesh.name = 'ground-cover'
  mesh.raycast = () => {} // Cosmetic grass must never intercept terrain clicks.
  return mesh
}

/** Build the 33x33 terrain mesh for a 32x32 chunk with halo heights/colors. */
export function buildStreamTerrainMesh(chunk: StreamChunkData): T.Mesh {
  const N = chunk.size + 1
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  for (let lz = 0; lz <= chunk.size; lz++) {
    for (let lx = 0; lx <= chunk.size; lx++) {
      const h = (chunk.heights[lz * N + lx] ?? 0) / 8
      positions.push(lx, h, lz)
      const cx = Math.min(lx, chunk.size - 1)
      const cz = Math.min(lz, chunk.size - 1)
      const cell = cz * chunk.size + cx
      const mat = chunk.materials[cell] ?? 2
      const wet = chunk.water[cell] !== NO_WATER || mat === WATER
      const color = new T.Color(
        wet ? MATERIAL_COLORS[WATER] : (MATERIAL_COLORS[mat] ?? MATERIAL_COLORS[2]),
      )
      const gx = chunk.cx * chunk.size + lx
      const gz = chunk.cz * chunk.size + lz
      const patch = Math.sin(gx * 0.57 + Math.cos(gz * 0.67)) * Math.cos(gz * 0.43)
      if (!wet && mat === 3) color.lerp(new T.Color(0xc99355), Math.max(0, patch * 0.9))
      color.multiplyScalar(0.95 + patch * 0.09 + random(gx, gz) * 0.1)
      colors.push(color.r, color.g, color.b)
    }
  }
  for (let lz = 0; lz < chunk.size; lz++) {
    for (let lx = 0; lx < chunk.size; lx++) {
      const a = lz * N + lx
      const b = a + 1
      const c = a + N
      const d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  const mesh = new T.Mesh(
    geometry,
    new T.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }),
  )
  mesh.receiveShadow = true
  mesh.position.set(chunk.cx * chunk.size, 0, chunk.cz * chunk.size)
  mesh.name = `stream-terrain:${chunk.cx},${chunk.cz}`
  return mesh
}

/** Build one Group with instanced entity meshes for a chunk (dedupes by stable ID). */
export function buildStreamEntities(
  chunk: StreamChunkData,
  blocked?: ReadonlySet<string>,
  extra?: readonly StreamEntity[],
): T.Group {
  const group = new T.Group()
  group.position.set(chunk.cx * chunk.size, 0, chunk.cz * chunk.size)
  const seen = new Set<string>()
  const byTemplate = new Map<number, StreamEntity[]>()
  for (const e of extra ? [...chunk.entities, ...extra] : chunk.entities) {
    if (seen.has(e.id)) continue
    seen.add(e.id)
    const tx = e.x / 8,
      tz = e.z / 8
    if (blocked && e.x % 8 === 0 && e.z % 8 === 0 && blocked.has(tx + ',' + tz)) continue
    const list = byTemplate.get(e.template) ?? []
    list.push(e)
    byTemplate.set(e.template, list)
  }
  const dummy = new T.Object3D()
  for (const [template, list] of byTemplate) {
    const model = streamModel(template)
    const geometry = model ?? geometries.box
    const material = new T.MeshStandardMaterial({
      vertexColors: !!model,
      color: model ? 0xffffff : 0xaaaaaa,
      roughness: 1,
      flatShading: true,
    })
    const mesh = new T.InstancedMesh(geometry, material, list.length)
    mesh.castShadow = true
    mesh.receiveShadow = true
    for (let i = 0; i < list.length; i++) {
      const e = list[i]!
      dummy.position.set(e.x / 8 - chunk.cx * chunk.size, e.y / 8, e.z / 8 - chunk.cz * chunk.size)
      dummy.rotation.set(0, (e.rot / 65536) * Math.PI * 2, 0)
      const s = e.scale / 1024
      dummy.scale.setScalar(model ? s : s * 0.8)
      if (template === 5 || template === 6) {
        const tint = random(e.x, e.z, 7)
        mesh.setColorAt(i, new T.Color(0.78 + tint * 0.45, 0.85 + tint * 0.2, 1 - tint * 0.4))
      }
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere?.()
    group.add(mesh)
  }
  return group
}

export function buildStreamedChunkGroup(
  chunk: StreamChunkData,
  blocked?: ReadonlySet<string>,
  extra?: readonly StreamEntity[],
): T.Group {
  const group = new T.Group()
  group.name = `stream-chunk:${chunk.cx},${chunk.cz}`
  group.add(buildStreamTerrainMesh(chunk), buildStreamEntities(chunk, blocked, extra))
  const cover = groundCover(chunk)
  if (cover) group.add(cover)
  return group
}

export { materials }

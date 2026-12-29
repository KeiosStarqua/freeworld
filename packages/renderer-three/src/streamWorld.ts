// Pure Three.js builders for streamed World Storage chunks (32x32 cells + 33x33 halo).
// No persistence, networking or world-storage imports: callers pass resolved chunk data.
import * as T from 'three'
import { geometries, materials } from './art.ts'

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

const MATERIAL_COLORS = [0x2d9fc4, 0xe4d39a, 0x8fbd5a, 0x9a7b54, 0x8b918d, 0xf1f3ee, 0x6c8c5a]

function templateShape(template: number): [string, readonly [number, number, number], number] {
  switch (template) {
    case 1:
      return ['box', [1.8, 1.4, 1.5], 0xd9c9a3]
    case 2:
      return ['box', [1.15, 1.0, 1.15], 0xcfad82]
    case 3:
      return ['round', [1.2, 1.7, 1.2], 0xb99b72]
    case 4:
      return ['ring', [1.0, 1.0, 1.0], 0x8a8f8c]
    case 5:
      return ['cone', [1.1, 2.1, 1.1], 0x247462]
    case 6:
      return ['round', [1.1, 1.7, 1.1], 0x4f8f45]
    case 7:
      return ['round', [0.5, 1.4, 0.5], 0x4f8f45]
    case 8:
      return ['rock', [0.9, 0.7, 0.9], 0x949a91]
    case 9:
      return ['cone', [0.45, 0.9, 0.45], 0x7ea63f]
    default:
      return ['box', [0.8, 0.8, 0.8], 0xaaaaaa]
  }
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
export function buildStreamEntities(chunk: StreamChunkData): T.Group {
  const group = new T.Group()
  group.position.set(chunk.cx * chunk.size, 0, chunk.cz * chunk.size)
  const seen = new Set<string>()
  const byTemplate = new Map<number, StreamEntity[]>()
  for (const e of chunk.entities) {
    if (seen.has(e.id)) continue
    seen.add(e.id)
    const list = byTemplate.get(e.template) ?? []
    list.push(e)
    byTemplate.set(e.template, list)
  }
  const dummy = new T.Object3D()
  for (const [template, list] of byTemplate) {
    const [shape, size, colorHex] = templateShape(template)
    const geometry = geometries[shape as keyof typeof geometries]
    if (!geometry) continue
    const material = new T.MeshStandardMaterial({
      color: colorHex,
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
      dummy.scale.set(size[0] * s, size[1] * s, size[2] * s)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere?.()
    group.add(mesh)
  }
  return group
}

export function buildStreamedChunkGroup(chunk: StreamChunkData): T.Group {
  const group = new T.Group()
  group.name = `stream-chunk:${chunk.cx},${chunk.cz}`
  group.add(buildStreamTerrainMesh(chunk), buildStreamEntities(chunk))
  return group
}

export { materials }

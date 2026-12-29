import type { StreamChunkData } from '../streamWorld.ts'

// The renderer receives decoded snapshots only. Bounds match world-types v1.
export const NO_WATER = -2147483648

function integer(n: number, min: number, max: number) {
  return Number.isInteger(n) && n >= min && n <= max
}

export function validateSurface(chunk: StreamChunkData): void {
  const { cx, cz, size, halo, heights, biomes, materials, water, entities } = chunk
  if (
    !integer(size, 1, 32) ||
    halo !== size + 1 ||
    !integer(cx, -32768, 32767) ||
    !integer(cz, -32768, 32767) ||
    heights.length !== halo * halo ||
    biomes.length !== size * size ||
    materials.length !== size * size ||
    water.length !== size * size ||
    !Array.isArray(entities) ||
    entities.length > 2048
  ) {
    throw RangeError('Invalid Strata chunk dimensions or limits')
  }
  for (let i = 0; i < heights.length; i++) {
    if (!integer(heights[i], -2048, 8192)) throw RangeError('Invalid Strata height')
  }
  for (let i = 0; i < water.length; i++) {
    if (
      !integer(biomes[i], 0, 7) ||
      !integer(materials[i], 0, 6) ||
      (water[i] !== NO_WATER && !integer(water[i], -2048, 8192))
    ) {
      throw RangeError('Invalid Strata surface cell')
    }
  }
  const ids = new Set<string>()
  for (const e of entities) {
    if (
      !e ||
      typeof e.id !== 'string' ||
      !e.id.length ||
      e.id.length > 128 ||
      ids.has(e.id) ||
      !integer(e.template, 1, 15) ||
      !integer(e.x, -8388608, 8388607) ||
      !integer(e.z, -8388608, 8388607) ||
      !integer(e.y, -2048, 8192) ||
      !integer(e.scale, 1, 65535) ||
      !integer(e.rot, 0, 65535)
    ) {
      throw RangeError('Invalid Strata entity')
    }
    ids.add(e.id)
  }
}

/** Visual interpolation on the existing SW–NE diagonal. Includes closed halo edges. */
export function surfaceAt(chunk: StreamChunkData, worldX: number, worldZ: number): number {
  const { cx, cz, size, heights } = chunk
  const x = worldX - cx * size,
    z = worldZ - cz * size
  if (!(x >= 0 && z >= 0 && x <= size && z <= size)) return 0
  const ix = Math.min(Math.floor(x), size - 1),
    iz = Math.min(Math.floor(z), size - 1)
  const u = x - ix,
    v = z - iz
  const n = size + 1,
    i = iz * n + ix
  const a = heights[i],
    b = heights[i + 1],
    c = heights[i + n],
    d = heights[i + n + 1]
  return (
    (u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v)) / 8
  )
}

/** v1 edits belong to interior vertices. Copy only changed consumer edges. */
export function withHalo(
  chunk: StreamChunkData,
  chunks: ReadonlyMap<string, StreamChunkData>,
): StreamChunkData {
  const { cx, cz, size, halo } = chunk
  const east = chunks.get(`${cx + 1},${cz}`)
  const south = chunks.get(`${cx},${cz + 1}`)
  const corner = chunks.get(`${cx + 1},${cz + 1}`)
  let heights: Int32Array | undefined
  function copy(dest: number, owner: StreamChunkData | undefined, src: number) {
    if (!owner || owner.size !== size || chunk.heights[dest] === owner.heights[src]) return
    heights ??= Int32Array.from(chunk.heights)
    heights[dest] = owner.heights[src]
  }
  for (let i = 0; i < size; i++) {
    copy(i * halo + size, east, i * halo)
    copy(size * halo + i, south, i)
  }
  copy(size * halo + size, corner, 0)
  return heights ? { ...chunk, heights } : chunk
}

/**
 * Isolated preview only. Freeze borders (unknown adjacent hydrology) and
 * vertices touching water. The unchanged diagonal forms sloped connectors.
 */
export function previewTerraces(chunk: StreamChunkData, step8: 4 | 8 = 4): StreamChunkData {
  validateSurface(chunk)
  if (step8 !== 4 && step8 !== 8) throw RangeError('Invalid terrace step')
  const { size, water, halo } = chunk
  const heights = Int32Array.from(chunk.heights)
  for (let z = 1; z < size; z++)
    for (let x = 1; x < size; x++) {
      const c = z * size + x
      if (
        water[c] !== NO_WATER ||
        water[c - 1] !== NO_WATER ||
        water[c - size] !== NO_WATER ||
        water[c - size - 1] !== NO_WATER
      )
        continue
      const i = z * halo + x
      heights[i] = Math.floor(heights[i] / step8) * step8
    }
  return { ...chunk, heights }
}

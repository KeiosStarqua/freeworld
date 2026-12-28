// Pure chunk math for the 145 x 145 world (-72..72). No three.js dependency.
export const WORLD_MIN = -72
export const WORLD_MAX = 72
export const WORLD_SIZE = 145
export const CHUNK_SIZE = 16
export const CHUNKS_PER_AXIS = Math.ceil(WORLD_SIZE / CHUNK_SIZE)

export const tileToChunk = (tile: number): number => Math.floor((tile + 72) / CHUNK_SIZE)
export const chunkId = (cx: number, cz: number): number => cz * CHUNKS_PER_AXIS + cx
export const parseChunkId = (id: number): { cx: number; cz: number } => ({
  cx: id % CHUNKS_PER_AXIS,
  cz: Math.floor(id / CHUNKS_PER_AXIS),
})
export const tileKey = (x: number, z: number): string => x + ',' + z
export type TileKeyLike = string | readonly [unknown, unknown] | readonly unknown[]
export const parseTileKey = (key: TileKeyLike): [number, number] => {
  if (Array.isArray(key)) return [Number(key[0]), Number(key[1])]
  const [x = NaN, z = NaN] = String(key).split(',').map(Number)
  return [x, z]
}
export const isTileInBounds = (x: number, z: number): boolean =>
  Number.isInteger(x) &&
  Number.isInteger(z) &&
  x >= WORLD_MIN &&
  x <= WORLD_MAX &&
  z >= WORLD_MIN &&
  z <= WORLD_MAX
export const tileChunkId = (x: number, z: number): number =>
  chunkId(tileToChunk(x), tileToChunk(z))
export const chunkTileMin = (c: number): number => WORLD_MIN + c * CHUNK_SIZE
export const chunkTileMax = (c: number): number =>
  Math.min(WORLD_MAX, WORLD_MIN + (c + 1) * CHUNK_SIZE - 1)
export interface ChunkBounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}
export function chunkBounds(cx: number, cz: number): ChunkBounds {
  return {
    minX: chunkTileMin(cx),
    maxX: chunkTileMax(cx),
    minZ: chunkTileMin(cz),
    maxZ: chunkTileMax(cz),
  }
}
export function chunkDistanceToPoint(cx: number, cz: number, px: number, pz: number): number {
  const b = chunkBounds(cx, cz)
  const dx = px < b.minX ? b.minX - px : px > b.maxX ? px - b.maxX : 0
  const dz = pz < b.minZ ? b.minZ - pz : pz > b.maxZ ? pz - b.maxZ : 0
  return Math.hypot(dx, dz)
}
export function chunkCenter(cx: number, cz: number): [number, number] {
  const b = chunkBounds(cx, cz)
  return [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2]
}

// Return every chunk that must be rebuilt for the changed tiles. A tile in the
// interior of a chunk only dirties that chunk; a tile on a chunk seam also
// dirties the adjacent chunk(s) whose border cell can be affected.
export function invalidatedChunksForTiles(tiles?: Iterable<TileKeyLike> | null): number[] {
  const out = new Set<number>()
  for (const key of tiles || []) {
    const [x, z] = parseTileKey(key)
    if (!isTileInBounds(x, z)) continue
    const cx = tileToChunk(x)
    const cz = tileToChunk(z)
    out.add(chunkId(cx, cz))
    const lx = (x - WORLD_MIN) % CHUNK_SIZE
    const lz = (z - WORLD_MIN) % CHUNK_SIZE
    const left = lx === 0 && cx > 0
    const right = lx === CHUNK_SIZE - 1 && cx < CHUNKS_PER_AXIS - 1
    const top = lz === 0 && cz > 0
    const bottom = lz === CHUNK_SIZE - 1 && cz < CHUNKS_PER_AXIS - 1
    if (left) out.add(chunkId(cx - 1, cz))
    if (right) out.add(chunkId(cx + 1, cz))
    if (top) out.add(chunkId(cx, cz - 1))
    if (bottom) out.add(chunkId(cx, cz + 1))
    if (left && top) out.add(chunkId(cx - 1, cz - 1))
    if (right && top) out.add(chunkId(cx + 1, cz - 1))
    if (left && bottom) out.add(chunkId(cx - 1, cz + 1))
    if (right && bottom) out.add(chunkId(cx + 1, cz + 1))
  }
  return [...out].sort((a, b) => a - b)
}

export function allChunkIds(): number[] {
  const out: number[] = []
  for (let cz = 0; cz < CHUNKS_PER_AXIS; cz++)
    for (let cx = 0; cx < CHUNKS_PER_AXIS; cx++) out.push(chunkId(cx, cz))
  return out
}

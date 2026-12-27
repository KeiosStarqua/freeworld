// Pure chunk math for the 145 x 145 world (-72..72). No three.js dependency.
export const WORLD_MIN = -72
export const WORLD_MAX = 72
export const WORLD_SIZE = 145
export const CHUNK_SIZE = 16
export const CHUNKS_PER_AXIS = Math.ceil(WORLD_SIZE / CHUNK_SIZE)

export const tileToChunk = (tile) => Math.floor((tile + 72) / CHUNK_SIZE)
export const chunkId = (cx, cz) => cz * CHUNKS_PER_AXIS + cx
export const parseChunkId = (id) => ({
  cx: id % CHUNKS_PER_AXIS,
  cz: Math.floor(id / CHUNKS_PER_AXIS),
})
export const tileKey = (x, z) => x + ',' + z
export const parseTileKey = (key) => {
  if (Array.isArray(key)) return [Number(key[0]), Number(key[1])]
  const [x, z] = String(key).split(',').map(Number)
  return [x, z]
}
export const isTileInBounds = (x, z) =>
  Number.isInteger(x) &&
  Number.isInteger(z) &&
  x >= WORLD_MIN &&
  x <= WORLD_MAX &&
  z >= WORLD_MIN &&
  z <= WORLD_MAX
export const tileChunkId = (x, z) =>
  chunkId(tileToChunk(x), tileToChunk(z))
export const chunkTileMin = (c) => WORLD_MIN + c * CHUNK_SIZE
export const chunkTileMax = (c) =>
  Math.min(WORLD_MAX, WORLD_MIN + (c + 1) * CHUNK_SIZE - 1)
export function chunkBounds(cx, cz) {
  return {
    minX: chunkTileMin(cx),
    maxX: chunkTileMax(cx),
    minZ: chunkTileMin(cz),
    maxZ: chunkTileMax(cz),
  }
}
export function chunkDistanceToPoint(cx, cz, px, pz) {
  const b = chunkBounds(cx, cz)
  const dx = px < b.minX ? b.minX - px : px > b.maxX ? px - b.maxX : 0
  const dz = pz < b.minZ ? b.minZ - pz : pz > b.maxZ ? pz - b.maxZ : 0
  return Math.hypot(dx, dz)
}
export function chunkCenter(cx, cz) {
  const b = chunkBounds(cx, cz)
  return [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2]
}

// Return every chunk that must be rebuilt for the changed tiles. A tile in the
// interior of a chunk only dirties that chunk; a tile on a chunk seam also
// dirties the adjacent chunk(s) whose border cell can be affected.
export function invalidatedChunksForTiles(tiles) {
  const out = new Set()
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

export function allChunkIds() {
  const out = []
  for (let cz = 0; cz < CHUNKS_PER_AXIS; cz++)
    for (let cx = 0; cx < CHUNKS_PER_AXIS; cx++) out.push(chunkId(cx, cz))
  return out
}

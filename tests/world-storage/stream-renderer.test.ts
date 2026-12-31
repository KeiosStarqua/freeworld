import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHUNK_SIZE,
  chunkKey,
  chunkLocal,
  chunkWindow,
  followRouteStep,
  sampleHeightAt,
  tileToChunk,
  type Tile2,
} from '../../packages/renderer-three/src/streamRenderer.ts'
import {
  findNavPath,
  positionToTile,
  validateSweptSegment,
} from '../../packages/motion/src/index.ts'
import type { StreamChunkData } from '../../packages/renderer-three/src/streamWorld.ts'

test('click-to-walk follows tile centers without cutting blocked corners', () => {
  const blocked = new Set(['-1,1', '0,3', '1,4'])
  const blockedAt = (x: number, z: number) => blocked.has(`${x},${z}`)
  const found = findNavPath(
    {
      cellState: (x, z) =>
        (x === 2 && z === 7) || !blockedAt(x, z) ? 'walkable' : 'blocked',
    },
    { x: 0, z: 0 },
    { x: 2, z: 7 },
  )
  assert.equal(found.ok, true)
  const goal: Tile2 = [2, 7]
  const route = found.path.slice(1).map((t) => [t.x, t.z] as Tile2)
  const pos = { x: 0, z: 0 }
  const seen = new Set<string>()
  for (let i = 0; i < 400; i++) {
    const step = followRouteStep(pos, route, goal, 2.86 * 0.095)
    if (step.stop) break
    const from = { x: Math.round(pos.x * 100), z: Math.round(pos.z * 100) }
    const to = {
      x: Math.round((pos.x + step.dx) * 100),
      z: Math.round((pos.z + step.dz) * 100),
    }
    const start = positionToTile(from)
    const res = validateSweptSegment(
      {
        heightAt: () => 10,
        isBlocked: (t) =>
          t.x === start.x && t.z === start.z ? false : blockedAt(t.x, t.z),
      },
      from,
      to,
    )
    pos.x = res.end.x / 100
    pos.z = res.end.z / 100
    for (const k of [`${Math.floor(pos.x)},${Math.floor(pos.z)}`]) {
      assert.ok(!blocked.has(k), `entered blocked tile ${k}`)
      seen.add(k)
    }
  }
  assert.ok(Math.hypot(pos.x - goal[0], pos.z - goal[1]) < 0.85, 'reached goal')
  assert.ok(seen.size > 2)
})

function fakeChunk(
  cx: number,
  cz: number,
  fill = 0,
): StreamChunkData {
  const size = CHUNK_SIZE
  const heights = new Float32Array((size + 1) * (size + 1)).fill(fill)
  return {
    cx,
    cz,
    size,
    halo: 1,
    heights,
    biomes: new Uint8Array(size * size),
    materials: new Uint8Array(size * size).fill(2),
    water: new Int32Array(size * size).fill(-2147483648),
    entities: [],
  }
}

test('tileToChunk and chunkLocal handle negative coordinates', () => {
  assert.deepEqual(tileToChunk(0, 0), [0, 0])
  assert.deepEqual(tileToChunk(31, 31), [0, 0])
  assert.deepEqual(tileToChunk(32, -1), [1, -1])
  assert.deepEqual(tileToChunk(-1, -32), [-1, -1])
  assert.deepEqual(tileToChunk(-33, 64), [-2, 2])
  assert.equal(chunkLocal(-1), 31)
  assert.equal(chunkLocal(-32), 0)
  assert.equal(chunkLocal(-33), 31)
  assert.equal(chunkLocal(31), 31)
  assert.equal(chunkLocal(32), 0)
  assert.equal(chunkKey(-1, -2), '-1,-2')
})

test('chunkWindow is a square 5x5 window with nearest chunk first', () => {
  const win = chunkWindow(-2, 3, 2)
  assert.equal(win.length, 25)
  assert.deepEqual(win[0], [-2, 3])
  const seen = new Set(win.map(([cx, cz]) => `${cx},${cz}`))
  assert.equal(seen.size, 25)
  assert.ok(seen.has('-4,1'))
  assert.ok(seen.has('0,5'))
  for (const [cx, cz] of win) {
    assert.ok(Math.abs(cx + 2) <= 2)
    assert.ok(Math.abs(cz - 3) <= 2)
  }
  const distances = win.map(
    ([cx, cz]) => (cx + 2) ** 2 + (cz - 3) ** 2,
  )
  assert.deepEqual(distances, [...distances].sort((a, b) => a - b))
  assert.equal(chunkWindow(0, 0, 0).length, 1)
})

test('sampleHeightAt reads halo heights from negative chunks', () => {
  const chunks = new Map<string, StreamChunkData>()
  const neg = fakeChunk(-1, -2)
  const N = neg.size + 1
  // Tile (-1, -33) -> chunk (-1, -2), local (31, 31).
  neg.heights[31 * N + 31] = 80
  // Tile (-32, -63) -> chunk (-1, -2), local (0, 1).
  neg.heights[1 * N + 0] = 16
  chunks.set(chunkKey(-1, -2), neg)
  const origin = fakeChunk(0, 0)
  // Tile (5, 7) -> chunk (0, 0), local (5, 7).
  origin.heights[7 * N + 5] = -16
  chunks.set(chunkKey(0, 0), origin)

  assert.equal(sampleHeightAt(chunks, -1, -33), 10)
  assert.equal(sampleHeightAt(chunks, -0.2, -32.5), 10)
  assert.equal(sampleHeightAt(chunks, -32, -63), 2)
  assert.equal(sampleHeightAt(chunks, 5, 7), -2)
  assert.equal(sampleHeightAt(chunks, 100, 100), 0)
})

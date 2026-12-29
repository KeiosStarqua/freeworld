import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import {
  buildSurface,
  maskCover,
  prepareSurface,
  previewTerraces,
  surfaceAt,
  withHalo,
} from '../../packages/renderer-three/src/terrain/index.ts'
import type { MeshData } from '../../packages/renderer-three/src/terrain/prepare.ts'
import {
  sampleHeightAt,
  chunkLocal,
  tileToChunk,
} from '../../packages/renderer-three/src/streamRenderer.ts'

const dry = -2147483648
const lods = [0, 1, 2] as const
function chunk(cx = -1, cz = -1, size = 32) {
  const halo = size + 1
  return {
    cx,
    cz,
    size,
    halo,
    heights: new Int32Array(halo * halo).fill(8),
    biomes: new Uint8Array(size * size).fill(2),
    materials: new Uint8Array(size * size).fill(2),
    water: new Int32Array(size * size).fill(dry),
    entities: [],
  }
}
function area({ positions: p, indices, colors, normals }: MeshData) {
  assert.equal(p.length, colors.length)
  assert.equal(p.length, normals.length)
  assert.ok(
    p.every(Number.isFinite) && normals.every(Number.isFinite) && colors.every(Number.isFinite),
  )
  let sum = 0
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i],
      b = 3 * indices[i + 1],
      c = 3 * indices[i + 2]
    const doubleArea = (p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2])
    assert.ok(doubleArea > 0, 'each triangle faces up and covers a nonzero projected area')
    sum += doubleArea / 2
  }
  return sum
}

test('GEO-01 floor ownership on either side of the origin', () => {
  for (const t of [-65, -33, -32, -1, 0, 31, 32, 63, 64]) {
    const [cx, cz] = tileToChunk(t, t),
      local = chunkLocal(t)
    assert.equal(cx, cz)
    assert.ok(local >= 0 && local < 32)
    assert.equal(32 * cx + local, t)
  }
})

test('GEO-03/05 10000 positions on canonical triangles, steep spans and exact band heights', () => {
  const data = chunk()
  for (let i = 0; i < data.heights.length; i++) data.heights[i] = ((i * 79) % 101) - 50
  data.heights[0] = -2048
  data.heights[1] = 8192
  const original = data.heights.slice()
  const chunks = new Map([['-1,-1', data]])
  const { positions: p, indices } = prepareSurface(data, 0).land
  for (let i = 0; i < 10000; i++) {
    const k = 3 * (i % (indices.length / 3))
    const a = 3 * indices[k],
      b = 3 * indices[k + 1],
      c = 3 * indices[k + 2]
    const u = ((i * 71) % 113) / 113
    const v = i % 5 === 0 ? 1 - u : ((1 - u) * ((i * 11) % 97)) / 97
    const sample = (d: number) => p[a + d] * (1 - u - v) + p[b + d] * u + p[c + d] * v
    assert.ok(Math.abs(surfaceAt(data, sample(0) - 32, sample(2) - 32) - sample(1)) < 1e-8)
  }
  for (let z = -32; z < 0; z++)
    for (let x = -32; x < 0; x++) assert.equal(surfaceAt(data, x, z), sampleHeightAt(chunks, x, z))
  // The legacy query intentionally floors, even though the displayed triangles interpolate.
  assert.equal(sampleHeightAt(chunks, -31.5, -32), -256)
  assert.equal(surfaceAt(data, -31.5, -32), 384)
  for (const lod of lods) {
    const land = prepareSurface(data, lod).land
    assert.equal(area(land), 1024)
    assert.ok(land.indices.length <= 6144)
  }
  assert.deepEqual(data.heights, original)
})

function edge(mesh: MeshData, axis: 0 | 2, side: number) {
  const samples = new Map<number, number>()
  for (let i = 0; i < mesh.positions.length; i += 3) {
    if (mesh.positions[i + axis] === side)
      samples.set(mesh.positions[i + 2 - axis], mesh.positions[i + 1])
  }
  return samples
}
test('GEO-04/06 edited east, south and diagonal owner samples stitch across all LOD pairs', () => {
  const nw = chunk(),
    east = chunk(0, -1),
    south = chunk(-1, 0),
    se = chunk(0, 0)
  const map = new Map([
    ['0,-1', east],
    ['-1,0', south],
    ['0,0', se],
  ])
  assert.equal(withHalo(nw, map), nw)
  east.heights[33 * 8] = -7
  south.heights[17] = 23
  se.heights[0] = 42
  const fixed = withHalo(nw, map)
  assert.equal(fixed.heights[1088], 42)
  assert.equal(nw.heights[1088], 8)
  assert.deepEqual(fixed, withHalo(nw, new Map([...map].reverse())))
  for (const lod of lods) {
    const land = prepareSurface(fixed, lod).land
    assert.equal(area(land), 1024)
    assert.equal(edge(land, 0, 32).size, 33)
    assert.equal(edge(land, 2, 32).size, 33)
    if (lod) assert.ok(land.indices.length < 6144)
    for (const neighbor of lods) {
      assert.deepEqual(
        edge(land, 0, 32),
        edge(prepareSurface(withHalo(east, map), neighbor).land, 0, 0),
      )
      assert.deepEqual(
        edge(land, 2, 32),
        edge(prepareSurface(withHalo(south, map), neighbor).land, 2, 0),
      )
    }
  }
})

test('GEO-07 canonical water clips below hills, preserves dry cells and meets at negative chunk edges', () => {
  const data = chunk(-1, -1, 1)
  data.materials[0] = 0
  assert.equal(prepareSurface(data, 0).water.indices.length, 0)
  data.water[0] = 8
  assert.equal(prepareSurface(data, 0).water.indices.length, 0)
  for (const level of [-8, 0, 16]) {
    data.heights.set([level - 8, level + 8, level - 8, level + 8])
    data.water[0] = level
    const water = prepareSurface(data, 0).water
    assert.equal(area(water), 0.5)
    for (let k = 0; k < water.depths.length; k++) {
      const x = water.positions[k * 3],
        y = water.positions[k * 3 + 1],
        z = water.positions[k * 3 + 2]
      assert.equal(y, level / 8)
      assert.equal(y - surfaceAt(data, x - 1, z - 1), water.depths[k])
      assert.ok(x <= 0.5)
    }
    data.heights.fill(level - 4)
    const next = chunk(0, -1, 1)
    next.water[0] = level
    next.heights.fill(level - 4)
    const full = prepareSurface(data, 0).water
    assert.equal(area(full), 1)
    assert.deepEqual(edge(full, 0, 1), edge(prepareSurface(next, 2).water, 0, 0))
    data.water[0] = dry
    assert.equal(prepareSurface(data, 0).water.indices.length, 0)
  }
})

test('GEO-08 cover is bounded, deterministic and absent over water or occupied lots. Only land picks', () => {
  const data = chunk()
  const cover = prepareSurface(data, 0).cover
  assert.ok(cover.indices.length > 0 && cover.indices.length <= 600 * 10 * 3)
  assert.deepEqual(cover, prepareSurface(data, 0).cover)
  assert.ok(prepareSurface(data, 1).cover.indices.length <= 150 * 6 * 3)
  assert.equal(prepareSurface(data, 2).cover.indices.length, 0)
  const occupied = {
    ...chunk(0, 0, 8),
    entities: [{ id: 'hall', template: 1, x: 32, y: 8, z: 32, rot: 0, scale: 1024 }],
  }
  assert.equal(prepareSurface(occupied, 0).cover.indices.length, 0)
  data.water.fill(16)
  assert.equal(prepareSurface(data, 0).cover.indices.length, 0)
  const group = buildSurface(data, 0)
  group.updateMatrixWorld()
  assert.ok(group.getObjectByName('strata-water'))
  const ray = new T.Raycaster(new T.Vector3(-2.4, 4, -1.3), new T.Vector3(0, -1, 0))
  const hits = ray.intersectObject(group, true)
  assert.equal(hits.length, 1)
  assert.equal(hits[0].object.name, 'stream-terrain:-1,-1')
  assert.equal(hits[0].point.y, 1)
})

test('GEO-09 gallery preview floors negatives, keeps wet vertices and seams, never mutates source', () => {
  const data = chunk()
  data.heights.fill(-1)
  data.water[0] = 0
  const preview = previewTerraces(data, 8)
  assert.equal(preview.heights[68], -8)
  assert.equal(preview.heights[34], -1)
  assert.equal(preview.heights[32], -1)
  assert.equal(data.heights[68], -1)
  assert.deepEqual(data.water, preview.water)
  assert.equal(surfaceAt(preview, -30, -30), -1)
  assert.equal(surfaceAt(preview, -30.5, -30), -1)
  assert.equal(surfaceAt(preview, -30, -31.5), -0.5625)
})

test('surface rejects invalid dimensions, coordinates, heights, materials and malformed entities', () => {
  const data = chunk()
  const e = { id: 'pine', template: 5, x: -8, y: 8, z: -8, rot: 0, scale: 1024 }
  for (const bad of [
    { cx: 32768 },
    { cz: -32769 },
    { size: 33 },
    { halo: 32 },
    { water: [0] },
    { heights: Array(1089).fill(NaN) },
    { materials: Array(1024).fill(7) },
    { entities: [e, e] },
    { entities: [{ ...e, scale: Infinity }] },
  ]) {
    assert.throws(() => prepareSurface({ ...data, ...bad }, 0), RangeError)
  }
})

test('GEO-08 player occupancy masks are reversible without rebuilding terrain', () => {
  const data = chunk(-1, 0)
  const prepared = prepareSurface(data, 0)
  const group = buildSurface(data, 0, prepared)
  const cover = group.getObjectByName('ground-cover') as T.Mesh
  const [x, z] = prepared.cover.clusters
  const full = prepared.cover.indices.length
  maskCover(group, new Set([x + ',' + z]))
  const partial = cover.geometry.drawRange.count
  assert.ok(partial < full && partial > 0)
  const grid: Array<readonly [number, number]> = []
  grid[(z + 72) * 145 + (x + 72)] = [8, 2]
  maskCover(group, new Set(), grid)
  assert.equal(cover.geometry.drawRange.count, partial)
  maskCover(group, new Set())
  assert.equal(cover.geometry.drawRange.count, full)
  assert.deepEqual(cover.geometry.index?.array, prepared.cover.indices)
})

test('GEO-07 shoreline corners are emitted once across all 81 submerged, dry and equal combinations', () => {
  const data = chunk(0, 0, 1)
  data.water[0] = 0
  for (let code = 0; code < 81; code++) {
    for (let j = 0; j < 4; j++) data.heights[j] = (Math.floor(code / 3 ** j) % 3) - 1
    const result = area(prepareSurface(data, 0).water)
    assert.ok(result <= 1)
    assert.equal(
      result > 0,
      data.heights.some((h) => h < 0),
    )
  }
})

import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  buildStreamedChunkGroup,
  buildStreamTerrainMesh,
} from '../../packages/renderer-three/src/streamWorld.ts'
import { WorldGenerator, fromHex, resolveChunk } from '../../packages/world-storage/src/index.ts'

test('streamed chunk builds 33x33 terrain mesh and instanced entities from generated data', async () => {
  const gen = await WorldGenerator.fromBytes(fs.readFileSync('artifacts/wasm/worldgen.wasm'))
  const world = {
    worldId: new Uint8Array(32).fill(0xab),
    epoch: 1,
    seed: fromHex('00112233445566778899aabbccddeeff'),
  }
  const base = gen.chunk(world, -1, 2)
  const resolved = resolveChunk({
    key: '-1,2',
    cx: -1,
    cz: 2,
    base,
    records: [],
    status: 'generated',
  })
  const mesh = buildStreamTerrainMesh(resolved)
  assert.equal(mesh.geometry.getAttribute('position').count, 33 * 33)
  assert.equal(mesh.geometry.getIndex()?.count, 32 * 32 * 6)
  assert.equal(mesh.position.x, -32)
  assert.equal(mesh.position.z, 64)
  const group = buildStreamedChunkGroup(resolved)
  assert.equal(group.name, 'stream-chunk:-1,2')
  const instanced = group.children.filter((c) => 'isInstancedMesh' in c)
  assert.ok(instanced.length <= 10)
  // Changing a height override changes the mesh vertex deterministically.
  const a = resolved.heights[0]
  const resolved2 = resolveChunk({
    key: '-1,2',
    cx: -1,
    cz: 2,
    base,
    records: [
      {
        worldId: world.worldId,
        epoch: 1,
        cx: -1,
        cz: 2,
        page: 0,
        layer: 0,
        cell: 0,
        value: (a ?? 0) + 8,
        revision: 1n,
        writer: new Uint8Array(32),
        sig: new Uint8Array(64),
      },
    ],
    status: 'pending',
  })
  const mesh2 = buildStreamTerrainMesh(resolved2)
  const p1 = mesh.geometry.getAttribute('position').getY(0)
  const p2 = mesh2.geometry.getAttribute('position').getY(0)
  assert.equal(p2, p1 + 1)
})

test('all nine streamed templates use shared multicolor geometry and deduplicate IDs', () => {
  const entities = Array.from({ length: 9 }, (_, i) => ({
    template: i + 1,
    id: String(i),
    x: i * 8,
    y: 0,
    z: 0,
    rot: 0,
    scale: 1024,
  }))
  const chunk = {
    cx: 0,
    cz: 0,
    size: 1,
    halo: 1,
    heights: [0, 0, 0, 0],
    materials: [0],
    biomes: [0],
    water: [0],
    entities: [...entities, ...entities],
  }
  const first = buildStreamedChunkGroup(chunk).children[1]!
  const second = buildStreamedChunkGroup(chunk).children[1]!
  assert.equal(first.children.length, 9)
  for (const [index, child] of first.children.entries()) {
    const mesh = child as import('three').InstancedMesh
    assert.equal(mesh.count, 1)
    assert.equal(mesh.geometry, (second.children[index] as import('three').InstancedMesh).geometry)
    const colors = mesh.geometry.getAttribute('color')
    assert.equal(colors.count, mesh.geometry.getAttribute('position').count)
    assert.ok(new Set(colors.array).size > 3)
  }
})

test('ground cover follows its terrain into negative chunks and skips water', () => {
  const chunk = {
    cx: -2,
    cz: 3,
    size: 8,
    halo: 1,
    heights: new Int32Array(81).fill(8),
    materials: new Uint8Array(64).fill(2),
    biomes: new Uint8Array(64),
    water: new Int32Array(64).fill(-2147483648),
    entities: [],
  }
  const group = buildStreamedChunkGroup(chunk)
  const cover = group.getObjectByName('ground-cover')
  assert.ok(cover)
  assert.deepEqual(cover.position.toArray(), [-16, 0, 24])
  chunk.water.fill(8)
  assert.equal(buildStreamedChunkGroup(chunk).getObjectByName('ground-cover'), undefined)
})

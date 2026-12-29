import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  HALO_SAMPLES,
  NO_WATER,
  WorldGenerator,
  fromHex,
} from '../../packages/world-storage/src/index.ts'

const wasm = fs.readFileSync('artifacts/wasm/worldgen.wasm')
const fx = JSON.parse(
  fs.readFileSync('tests/fixtures/world-storage/v1/worldgen-golden.json', 'utf8'),
)

test('WASM generator matches its golden vectors and is deterministic', async () => {
  const gen = await WorldGenerator.fromBytes(wasm)
  assert.equal(gen.generatorInfo().generator, 'fw-geography-1')
  const world = {
    worldId: fromHex('a'.repeat(64)),
    epoch: 1,
    seed: fromHex('0123456789abcdef0123456789abcdef'),
  }
  for (const m of fx.macros) {
    const got = gen.macro(world, m.x, m.z)
    assert.equal(got.continentalness, m.continentalness)
    assert.equal(got.elevation, m.elevation)
    assert.equal(got.temperature, m.temperature)
    assert.equal(got.moisture, m.moisture)
    assert.equal(got.height, m.height)
  }
  assert.equal(gen.region(world, 0, 0).digest, fx.region.digest)
  for (const c of fx.chunks) {
    const got = gen.chunk(world, c.cx, c.cz)
    assert.equal(got.heights.length, HALO_SAMPLES)
    assert.deepEqual(Array.from(got.heights), c.heights)
    assert.deepEqual(Array.from(got.biomes), c.biomes)
    assert.deepEqual(Array.from(got.materials), c.materials)
    assert.deepEqual(Array.from(got.water), c.water)
    assert.deepEqual(got.entities, c.entities)
    assert.ok(Array.from(got.water).some((w) => w === NO_WATER || w >= -2048))
    const again = gen.chunk(world, c.cx, c.cz)
    assert.deepEqual(Array.from(again.heights), c.heights)
  }
})

test('negative-coordinate chunks share halo vertices and beyond-old-map chunks work', async () => {
  const gen = await WorldGenerator.fromBytes(wasm)
  const world = { worldId: new Uint8Array(32), epoch: 1, seed: new Uint8Array(16).fill(7) }
  const a = gen.chunk(world, -1, -1)
  const b = gen.chunk(world, 0, -1)
  const c = gen.chunk(world, -1, 0)
  for (let i = 0; i <= 32; i++) {
    assert.equal(a.heights[i * 33 + 32], b.heights[i * 33], `east halo ${i}`)
    assert.equal(a.heights[32 * 33 + i], c.heights[i], `south halo ${i}`)
  }
  // Move > 20 old 145x145 maps away; chunk coordinates stay bounded and deterministic.
  const farA = gen.chunk(world, 3000, -3000)
  const farB = gen.chunk(world, 3000, -3000)
  assert.deepEqual(Array.from(farA.heights), Array.from(farB.heights))
  assert.deepEqual(
    farA.entities.map((e) => e.id),
    [...farA.entities.map((e) => e.id)].sort(),
  )
})

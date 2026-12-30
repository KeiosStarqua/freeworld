import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  HALO_SAMPLES,
  NO_WATER,
  WorldGenerator,
  defaultWorld,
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

test('canonical sites are deterministic, bounded and validate coordinates/radius', async () => {
  const gen = await WorldGenerator.fromBytes(wasm)
  const world = defaultWorld()
  const before = gen.chunk(world, 0, 0)
  const sites = gen.sites(world, 0, 0, 1024)
  assert.ok(sites.length > 0 && sites.length <= 64)
  assert.deepEqual(gen.sites(world, 0, 0, 1024), sites)
  // Radius is clamped to the canonical 0..1024 window.
  assert.deepEqual(gen.sites(world, 0, 0, 9999), sites)
  assert.ok(gen.sites(world, 0, 0, 0).length <= 1)
  assert.deepEqual(gen.sites(world, 0, 0, -25), gen.sites(world, 0, 0, 0))
  for (const site of sites) {
    assert.equal(typeof site.id, 'string')
    assert.equal(typeof site.template_id, 'string')
    assert.ok(site.id.length > 0 && site.template_id.length > 0)
    assert.ok(Number.isInteger(site.x) && Number.isInteger(site.z))
    assert.ok(Number.isInteger(site.y))
    assert.ok(Array.isArray(site.resource_spawns))
    assert.ok(Array.isArray(site.service_npc_templates))
    assert.equal(typeof site.safe_zone, 'boolean')
    assert.ok(site.encounter_template_id === null || typeof site.encounter_template_id === 'string')
  }
  // Negative border queries stay deterministic and distinct from the origin.
  const neg = gen.sites(world, -512, -512, 1024)
  assert.ok(neg.length > 0 && neg.length <= 64)
  assert.deepEqual(gen.sites(world, -512, -512, 1024), neg)
  assert.notDeepEqual(
    neg.map((s) => s.id),
    sites.map((s) => s.id),
  )
  assert.throws(() => gen.sites(world, 0.5, 0), RangeError)
  assert.throws(() => gen.sites(world, 0, 0.5), RangeError)
  assert.throws(() => gen.sites(world, 1_048_576, 0), RangeError)
  assert.throws(() => gen.sites(world, 0, -1_048_577), RangeError)
  assert.throws(() => gen.sites(world, 0, 0, Number.NaN), RangeError)
  assert.throws(() => gen.sites(world, 0, 0, Number.POSITIVE_INFINITY), RangeError)
  // Site queries never alter frozen chunk output.
  assert.deepEqual(Array.from(gen.chunk(world, 0, 0).heights), Array.from(before.heights))
  assert.deepEqual(gen.chunk(world, 0, 0).entities, before.entities)
})

test('canonical wildlife is deterministic per chunk, handles negative chunks and validates bounds', async () => {
  const gen = await WorldGenerator.fromBytes(wasm)
  const world = defaultWorld()
  const rabbit = gen.wildlife(world, 5, 0)
  assert.ok(rabbit.length > 0 && rabbit.length <= 6)
  assert.deepEqual(gen.wildlife(world, 5, 0), rabbit)
  assert.deepEqual(
    rabbit.map((w) => w.id),
    [...rabbit.map((w) => w.id)].sort(),
  )
  assert.equal(rabbit[0]!.chunk_x, 5)
  assert.equal(rabbit[0]!.chunk_z, 0)
  assert.equal(rabbit[0]!.wildlife_id, 'rabbit')
  assert.equal(typeof rabbit[0]!.behavior, 'string')
  assert.equal(typeof rabbit[0]!.species, 'string')
  assert.ok(Number.isInteger(rabbit[0]!.x) && Number.isInteger(rabbit[0]!.z))
  const deer = gen.wildlife(world, -5, -4)
  assert.ok(deer.length > 0)
  assert.deepEqual(gen.wildlife(world, -5, -4), deer)
  assert.equal(deer[0]!.chunk_x, -5)
  assert.equal(deer[0]!.chunk_z, -4)
  assert.ok(deer[0]!.x < 0 && deer[0]!.z < 0)
  assert.throws(() => gen.wildlife(world, 0.5, 0), RangeError)
  assert.throws(() => gen.wildlife(world, 32_768, 0), RangeError)
  assert.throws(() => gen.wildlife(world, 0, -32_769), RangeError)
})

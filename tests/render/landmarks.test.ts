import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import * as T from 'three'
import { createEngine } from '../../packages/wasm-bindings/src/core.ts'
import { defaultWorld, gameDomain } from '../../packages/world-storage/src/ids.ts'
import { WorldGenerator } from '../../packages/world-storage/src/generator.ts'
import {
  LandmarkQueries,
  MAX_SITE_MARKERS,
  MAX_WILDLIFE_PER_CHUNK,
  anchorYaw,
  mergeWildlife,
  planSites,
  planWildlife,
  siteVisual,
  wildlifePose,
  wildlifeVisual,
  type SiteDescriptorLike,
  type WildlifeDescriptorLike,
} from '../../packages/renderer-three/src/render/landmarks.ts'
import {
  LandmarkModelStore,
  animateWildlifeGroup,
  buildSiteMarker,
  buildWildlifeGroup,
} from '../../packages/renderer-three/src/streamLandmarks.ts'
import {
  strataSiteModel,
  strataWildlife,
} from '../../packages/renderer-three/src/procedural/index.ts'
import type { StreamChunkData } from '../../packages/renderer-three/src/streamWorld.ts'

const world = defaultWorld()
const engine = await createEngine(
  fs.readFileSync('artifacts/wasm/world-storage-engine.wasm'),
  gameDomain(world.worldId, world.epoch),
)
const generator = await WorldGenerator.fromBytes(
  fs.readFileSync('artifacts/wasm/worldgen.wasm'),
)

function site(
  id: string,
  templateId: string,
  template: number,
  x: number,
  z: number,
  y = 16,
): SiteDescriptorLike {
  return {
    id,
    template,
    template_id: templateId,
    name: templateId,
    x,
    y,
    z,
    footprint_radius: 2,
  }
}

function wildlife(
  id: string,
  wildlifeId: string,
  cx: number,
  cz: number,
  x: number,
  z: number,
  behavior = 'passive',
): WildlifeDescriptorLike {
  return {
    id,
    template: 1,
    wildlife_id: wildlifeId,
    species: wildlifeId,
    behavior,
    x,
    y: 24,
    z,
    chunk_x: cx,
    chunk_z: cz,
  }
}

function chunk(cx: number, cz: number): StreamChunkData {
  return {
    cx,
    cz,
    size: 32,
    halo: 33,
    heights: new Int32Array(33 * 33),
    biomes: new Uint8Array(32 * 32),
    materials: new Uint8Array(32 * 32),
    water: new Int32Array(32 * 32),
    entities: [],
  }
}

test('site and wildlife visuals map all canonical templates deterministically', () => {
  const expectedSites: Record<string, [number, string]> = {
    village: [1, 'hall'],
    abandoned_camp: [2, 'tent'],
    ore_deposit: [3, 'ore'],
    ruins: [4, 'cairn'],
    scenic_viewpoint: [5, 'beacon'],
    forest_grove: [6, 'grove'],
  }
  const siteModels = new Set<string>()
  for (const [id, [template, strataModel]] of Object.entries(expectedSites)) {
    const visual = siteVisual(id, template)
    assert.equal(visual.id, id)
    assert.equal(visual.strataModel, strataModel)
    assert.ok(visual.label.length > 0)
    assert.ok(Number.isFinite(visual.color) && Number.isFinite(visual.accent))
    assert.ok(visual.scale > 0)
    assert.equal(siteVisual('', template).id, id)
    assert.equal(siteVisual(id, 999).id, id)
    siteModels.add(visual.strataModel)
  }
  assert.equal(siteModels.size, 6)
  assert.equal(siteVisual('unknown_site', 99).id, 'unknown')

  const rabbits = wildlifeVisual({ wildlife_id: 'rabbit', behavior: 'passive' })
  const deer = wildlifeVisual({ wildlife_id: 'deer', behavior: 'passive' })
  const boar = wildlifeVisual({ wildlife_id: 'boar', behavior: 'territorial' })
  const guardian = wildlifeVisual({
    wildlife_id: 'stone_guardian',
    behavior: 'hostile',
  })
  assert.equal(rabbits.kind, 'rabbit')
  assert.equal(deer.kind, 'deer')
  assert.equal(boar.kind, 'boar')
  assert.equal(guardian.kind, 'guardian')
  assert.equal(guardian.hostile, true)
  assert.equal(rabbits.hostile, false)
  assert.equal(new Set([rabbits.color, deer.color, boar.color, guardian.color]).size, 4)
  assert.equal(wildlifeVisual({ behavior: 'territorial' }).kind, 'boar')
  assert.equal(wildlifeVisual({ behavior: 'hostile' }).kind, 'guardian')
  assert.equal(wildlifeVisual('rabbit').kind, 'rabbit')
})

test('renderer landmark queries match canonical engine/worldgen and cache deterministically', () => {
  const queries = new LandmarkQueries(engine)
  const sites = queries.sitesNear(0, 0, 1024)
  assert.ok(sites.length > 0 && sites.length <= 64)
  assert.deepEqual(queries.sitesNear(0, 0, 1024), sites)
  assert.equal(queries.stats.siteQueries, 1)
  assert.equal(queries.stats.siteCacheHits, 1)
  assert.equal(queries.siteCacheSize, 1)
  // Returned arrays are copies; callers cannot mutate the bounded cache.
  const copy = queries.sitesNear(0, 0, 1024)
  copy.length = 0
  assert.equal(queries.sitesNear(0, 0, 1024).length, sites.length)
  // Radius clamps to 0..1024; negative coords remain deterministic.
  assert.deepEqual(queries.sitesNear(0, 0, 9999), sites)
  assert.ok(queries.sitesNear(0, 0, -50).length <= 1)
  const negative = queries.sitesNear(-512, -512, 1024)
  assert.ok(negative.length > 0)
  assert.deepEqual(queries.sitesNear(-512, -512, 1024), negative)
  // Anchor/template parity with the direct worldgen WASM ABI (IDs also hash
  // the caller's epoch/world config, so compare canonical placement fields).
  const genSites = generator.sites(world, 0, 0, 1024)
  assert.deepEqual(
    sites.map((s) => [s.template_id, s.template, s.x, s.y, s.z, s.biome]),
    genSites.map((s) => [s.template_id, s.template, s.x, s.y, s.z, s.biome]),
  )

  const rabbits = queries.wildlifeInChunk(5, 0)
  assert.ok(rabbits.length > 0 && rabbits.length <= MAX_WILDLIFE_PER_CHUNK)
  assert.deepEqual(queries.wildlifeInChunk(5, 0), rabbits)
  assert.equal(queries.stats.wildlifeQueries, 1)
  assert.equal(queries.stats.wildlifeCacheHits, 1)
  const genWildlife = generator.wildlife(world, 5, 0)
  assert.deepEqual(
    rabbits.map((w) => [w.wildlife_id, w.species, w.behavior, w.x, w.y, w.z, w.chunk_x, w.chunk_z]),
    genWildlife.map((w) => [w.wildlife_id, w.species, w.behavior, w.x, w.y, w.z, w.chunk_x, w.chunk_z]),
  )
  const deer = queries.wildlifeInChunk(-5, -4)
  assert.ok(deer.length > 0)
  assert.equal(deer[0]!.chunk_x, -5)
  assert.equal(deer[0]!.chunk_z, -4)
  assert.deepEqual(
    queries.wildlifeNear(171, 31).map((w) => w.id),
    rabbits.map((w) => w.id),
  )
  assert.throws(() => queries.sitesNear(0.5, 0), RangeError)
  assert.throws(() => queries.sitesNear(0, 1_048_576), RangeError)
  assert.throws(() => queries.sitesNear(0, 0, Number.NaN), RangeError)
  assert.throws(() => queries.wildlifeInChunk(32_768, 0), RangeError)
  assert.throws(() => queries.wildlifeNear(0, -1_048_577), RangeError)
})

test('bounded query caches evict oldest entries and clear on chunk drop/style switch', () => {
  let calls = 0
  const fake = (op: string, args?: Record<string, unknown>) => {
    calls++
    if (op === 'sites') {
      return {
        sites: [
          site('s', 'village', 1, Number(args?.x ?? 0), Number(args?.z ?? 0)),
        ],
      }
    }
    if (op === 'wildlife') {
      const cx = Number(args?.cx ?? 0)
      const cz = Number(args?.cz ?? 0)
      return {
        wildlife: [
          wildlife(`w:${cx}:${cz}`, 'rabbit', cx, cz, cx * 32, cz * 32),
        ],
      }
    }
    return {}
  }
  const queries = new LandmarkQueries(fake, 4, 3)
  for (let x = 0; x < 10; x++) queries.sitesNear(x, 0, 64)
  assert.equal(queries.stats.siteQueries, 10)
  assert.equal(queries.siteCacheSize, 4)
  assert.equal(calls, 10)
  queries.sitesNear(9, 0, 64)
  assert.equal(queries.stats.siteCacheHits, 1)
  assert.equal(calls, 10)
  // Oldest entries were evicted, so x=0 queries again.
  queries.sitesNear(0, 0, 64)
  assert.equal(queries.stats.siteQueries, 11)
  assert.equal(calls, 11)
  // Wire radius clamp is reflected in the engine request.
  const seen: Record<string, unknown>[] = []
  const spy = new LandmarkQueries((op, args) => {
    seen.push({ op, ...args })
    return fake(op, args)
  })
  spy.sitesNear(1, 2, 9999)
  spy.sitesNear(1, 2, -7)
  assert.equal(seen[0]!.r, 1024)
  assert.equal(seen[1]!.r, 0)

  for (let cz = 0; cz < 6; cz++) queries.wildlifeInChunk(0, cz)
  assert.equal(queries.wildlifeCacheSize, 3)
  assert.equal(queries.stats.wildlifeQueries, 6)
  assert.equal(queries.wildlifeInChunk(0, 5).length, 1)
  assert.equal(queries.stats.wildlifeCacheHits, 1)
  queries.dropChunk(0, 5)
  assert.equal(queries.wildlifeCacheSize, 2)
  queries.wildlifeInChunk(0, 5)
  assert.equal(queries.stats.wildlifeQueries, 7)
  queries.clear()
  assert.equal(queries.siteCacheSize, 0)
  assert.equal(queries.wildlifeCacheSize, 0)
  assert.equal(queries.sitesNear(0, 0, 9999).length, 1)
  assert.equal(queries.stats.siteQueries, 12)
  const broken = new LandmarkQueries(() => {
    throw Error('no engine')
  })
  assert.deepEqual(broken.sitesNear(0, 0), [])
  assert.deepEqual(broken.wildlifeInChunk(0, 0), [])
})

test('site/wildlife planning dedupes stable IDs across adjacent chunks and caps counts', () => {
  const a = site('a', 'village', 1, 10, 10)
  const b = site('b', 'ruins', 4, 4, 4)
  const c = site('c', 'forest_grove', 6, 30, 30)
  const planned = planSites([a, b, a, c], 0, 0, 2)
  assert.deepEqual(
    planned.map((s) => s.id),
    ['b', 'a'],
  )
  assert.equal(planSites([a, b, a, c], 0, 0).length, 3)
  assert.equal(planSites([a, b, a, c], 0, 0, 0).length, 0)
  const many = Array.from({ length: 100 }, (_, i) =>
    site(`s${i}`, 'ruins', 4, i, 0),
  )
  assert.equal(planSites(many, 0, 0).length, MAX_SITE_MARKERS)
  assert.equal(planSites(many, 0, 0, 7).length, 7)
  // Overlapping real queries never duplicate a site marker.
  const overlap = planSites(
    [...engine('sites', { x: 0, z: 0, r: 1024 }).sites, ...engine('sites', { x: 128, z: 0, r: 1024 }).sites],
    64,
    0,
    64,
  )
  assert.equal(new Set(overlap.map((s) => s.id)).size, overlap.length)

  const w1 = wildlife('w1', 'rabbit', 1, 0, 34, 4)
  const w2 = wildlife('w2', 'deer', 1, 0, 40, 12)
  const wOther = wildlife('w3', 'boar', 2, 0, 66, 4, 'territorial')
  const plannedWild = planWildlife([w2, w1, w2, wOther], 1, 0, 1)
  assert.deepEqual(plannedWild.map((w) => w.id), ['w1'])
  assert.deepEqual(
    planWildlife([w2, w1, w2, wOther], 1, 0).map((w) => w.id),
    ['w1', 'w2'],
  )
  assert.equal(planWildlife([w1, w2, wOther], 1, 0, 0).length, 0)
  const merged = mergeWildlife([[w1, w2], [w2, wOther], [w1]], 2)
  assert.equal(merged.length, 2)
  assert.deepEqual(merged.map((w) => w.id), ['w1', 'w2'])
  assert.equal(mergeWildlife([[w1, w2], [wOther]]).length, 3)
})

test('cosmetic wildlife poses stay deterministic and bounded; reduced motion stays still', () => {
  const p1 = wildlifePose('creature:abc', 12.5)
  const p2 = wildlifePose('creature:abc', 12.5)
  assert.deepEqual(p1, p2)
  assert.ok(Math.abs(p1.x) <= 0.3 && Math.abs(p1.z) <= 0.3)
  assert.ok(p1.bob >= 0 && p1.bob <= 0.03)
  assert.ok(Math.abs(p1.yaw) <= 0.33)
  assert.notDeepEqual(p1, wildlifePose('creature:abc', 15.7))
  assert.notDeepEqual(p1, wildlifePose('creature:xyz', 12.5))
  assert.deepEqual(wildlifePose('creature:abc', 12.5, true), {
    x: 0,
    z: 0,
    bob: 0,
    yaw: 0,
  })
  const yaw = anchorYaw('creature:abc')
  assert.equal(yaw, anchorYaw('creature:abc'))
  assert.ok(yaw >= 0 && yaw < Math.PI * 2)
})

test('site markers render distinct models in both Original and Strata styles', () => {
  const store = new LandmarkModelStore()
  const templates: [string, number][] = [
    ['village', 1],
    ['abandoned_camp', 2],
    ['ore_deposit', 3],
    ['ruins', 4],
    ['scenic_viewpoint', 5],
    ['forest_grove', 6],
  ]
  for (const style of ['original', 'strata'] as const) {
    const geometries = new Set<T.BufferGeometry>()
    for (const [templateId, template] of templates) {
      const descriptor = site(`site:${templateId}`, templateId, template, 4, 10, 48)
      const first = buildSiteMarker(descriptor, store, style)
      const second = buildSiteMarker(descriptor, store, style)
      asserts(first && second, 'marker built')
      assert.equal(first.position.x, 4)
      assert.equal(first.position.y, 6)
      assert.equal(first.position.z, 10)
      assert.equal(first.rotation.y, second.rotation.y)
      assert.equal(first.scale.x, second.scale.x)
      assert.equal(first.userData.siteId, descriptor.id)
      assert.equal(first.userData.templateId, templateId)
      const position = first.geometry.getAttribute('position')
      assert.ok(position && position.count > 0)
      assert.ok(first.geometry.getAttribute('color'))
      geometries.add(first.geometry)
    }
    assert.equal(geometries.size, templates.length)
  }
  // Disposal frees owned geometry/materials but never the shared Strata pool.
  const ownStore = new LandmarkModelStore()
  const original = buildSiteMarker(
    site('own', 'ruins', 4, 0, 0),
    ownStore,
    'original',
  ).geometry
  let ownedDisposed = 0
  original.addEventListener('dispose', () => ownedDisposed++)
  const pooled = ownStore.siteGeometry(
    site('pool', 'village', 1, 0, 0),
    'strata',
    0,
  )
  assert.equal(pooled, strataSiteModel('village', 'pool', 0))
  let pooledDisposed = 0
  pooled.addEventListener('dispose', () => pooledDisposed++)
  ownStore.dispose()
  assert.equal(ownedDisposed, 1)
  assert.equal(pooledDisposed, 0)
  store.dispose()
})

function asserts(condition: unknown, message: string): asserts condition {
  assert.ok(condition, message)
}

test('wildlife groups are bounded, skip blocked tiles, animate cosmetically and dispose', () => {
  const store = new LandmarkModelStore()
  const data = chunk(2, -1)
  const ox = 2 * 32
  const oz = -32
  const rabbit = wildlife('w:rabbit', 'rabbit', 2, -1, ox + 3, oz + 4)
  const deer = wildlife('w:deer', 'deer', 2, -1, ox + 8, oz + 9)
  const boar = wildlife('w:boar', 'boar', 2, -1, ox + 12, oz + 7, 'territorial')
  const guardian = wildlife(
    'w:guardian',
    'stone_guardian',
    2,
    -1,
    ox + 15,
    oz + 12,
    'hostile',
  )
  const duplicates = [rabbit, deer, boar, guardian, rabbit]
  const blocked = new Set([`${rabbit.x},${rabbit.z}`])
  const group = buildWildlifeGroup(data, blocked, duplicates, 'original', store, 0)
  assert.equal(group.position.x, ox)
  assert.equal(group.position.z, oz)
  const ids = group.children.flatMap((child) => (child.userData.ids as string[]) ?? [])
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(ids.length, 3)
  assert.ok(!ids.includes(rabbit.id))
  assert.ok(ids.includes(deer.id) && ids.includes(boar.id) && ids.includes(guardian.id))
  for (const child of group.children) {
    const mesh = child as T.InstancedMesh
    assert.ok(mesh.isInstancedMesh)
    assert.equal(mesh.count <= MAX_WILDLIFE_PER_CHUNK, true)
    assert.equal(mesh.castShadow, true)
    assert.equal(mesh.geometry.userData.shared, true)
    assert.ok(mesh.geometry.getAttribute('color'))
  }
  // The same descriptor cannot appear in an adjacent chunk group.
  const neighbour = buildWildlifeGroup(
    chunk(3, -1),
    undefined,
    duplicates,
    'strata',
    store,
    1,
  )
  assert.equal(neighbour.children.length, 0)
  const low = buildWildlifeGroup(
    chunk(2, -1),
    undefined,
    [deer],
    'strata',
    store,
    1,
  )
  assert.equal((low.children[0] as T.InstancedMesh).castShadow, false)

  // Strata uses pooled procedural wildlife models for every canonical creature.
  const strataGroup = buildWildlifeGroup(
    chunk(2, -1),
    undefined,
    [rabbit, deer, boar, guardian],
    'strata',
    store,
    0,
  )
  assert.equal(strataGroup.children.length, 4)
  for (const child of strataGroup.children) {
    const mesh = child as T.InstancedMesh
    const kind = mesh.name.slice('wildlife:'.length)
    assert.equal(mesh.geometry, strataWildlife(kind, kind, 0))
    assert.equal(mesh.geometry.userData.shared, true)
    assert.ok(mesh.geometry.getAttribute('color'))
  }
  assert.equal((low.children[0] as T.InstancedMesh).geometry, strataWildlife('deer', 'deer', 1))

  // Deterministic idle/wander around the canonical anchor; reduced motion freezes it.
  const rig = (group.userData.wildlife as Array<{ mesh: T.InstancedMesh; items: Array<{ id: string; x: number; y: number; z: number }> }>)[0]!
  const matrix = new T.Matrix4()
  const read = () => {
    rig.mesh.getMatrixAt(0, matrix)
    return matrix.clone()
  }
  animateWildlifeGroup(group, 5.5, false)
  const a = read()
  animateWildlifeGroup(group, 5.5, false)
  assert.deepEqual(Array.from(read().elements), Array.from(a.elements))
  animateWildlifeGroup(group, 5.5, true)
  const still = read()
  const pos = new T.Vector3().setFromMatrixPosition(still)
  const item = rig.items[0]!
  assert.equal(pos.x, item.x)
  assert.equal(pos.y, item.y)
  assert.equal(pos.z, item.z)
  // Disposal releases per-chunk material but keeps shared creature geometry.
  let materialDisposed = 0
  const material = rig.mesh.material as T.Material
  material.addEventListener('dispose', () => materialDisposed++)
  const geometry = rig.mesh.geometry
  let geometryDisposed = 0
  geometry.addEventListener('dispose', () => geometryDisposed++)
  rig.mesh.dispose()
  material.dispose()
  assert.equal(materialDisposed, 1)
  assert.equal(geometryDisposed, 0)
  store.dispose()
  assert.equal(geometryDisposed, 1)
})

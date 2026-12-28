// Reproducible source/fixture-level renderer baseline profile (no browser/GPU).
// Captures the shipped v1 renderer's algorithmic hotspots and static scene counts.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const fixture = JSON.parse(
  fs.readFileSync(path.join(root, 'tests/fixtures/terrain-7351-resources.json'), 'utf8'),
)
const coords = fixture.resources
const R = 72
const N = 145
const spawn = [0, 8]
const dist2 = (x, z) => (spawn[0] - x) ** 2 + (spawn[1] - z) ** 2
const inRenderRadius = coords.filter(([x, z]) => dist2(x, z) <= 2450)
const nearFull = coords.filter(([x, z]) => dist2(x, z) <= 270)
const distantTrees = inRenderRadius.filter(
  ([x, z, k]) => dist2(x, z) > 270 && (k === 1 || k === 5),
)
const treeTiles = inRenderRadius.filter(([, , k]) => k === 1 || k === 5)
const nonTreeTiles = inRenderRadius.filter(([, , k]) => ![1, 5].includes(k))
// plant() instance counts: pine (k=1) 4 parts, oak (k=5) 5 parts, stone 2, flax 10, crystal 5.
const instancesByResource = { 1: 4, 2: 2, 3: 10, 4: 5, 5: 5 }
const fullInstancesNear = nearFull.reduce((n, [, , k]) => n + (instancesByResource[k] || 0), 0)
const distantInstances = distantTrees.length
// Old populate() scanned the full 145x145 grid on every call (every >6 tiles moved),
// built four Batch collectors fresh, then created one InstancedMesh per shape+material.
const scannedTilesPerPopulate = N * N
const populateRadiusTiles = inRenderRadius.length
// Representative synthetic world cache key size for old JSON.stringify([cleared,buildings,notes,home]).
const world = {
  cleared: Array.from({ length: 500 }, (_, i) => `${i % 145 - 72},${Math.floor(i / 145) - 72}`),
  buildings: Object.fromEntries(
    Array.from({ length: 80 }, (_, i) => [
      `${i % 145 - 72},${Math.floor(i / 145) - 72}`,
      { kind: 'hut', x: i % 145 - 72, z: Math.floor(i / 145) - 72, by: 'a'.repeat(64), label: '', growth: 0 },
    ]),
  ),
  notes: Object.fromEntries(
    Array.from({ length: 40 }, (_, i) => [`${i},${i + 1}`, ['a'.repeat(64), 'note text']]),
  ),
}
const cacheKey = JSON.stringify([world.cleared, world.buildings, world.notes, [2, 7]])
const hotspotLines = {
  'packages/renderer-three/src/scene.js (pre-P12)': [
    'set(): JSON.stringify([w.cleared, w.buildings, w.notes, home]) on every view update',
    'set(): populate() rebuilds all nearby scenery synchronously on any world edit',
    'populate(): scans all 145x145 tiles per call, four fresh Batch collectors, one InstancedMesh per shape/material',
    'draw(): populate() whenever player moves >6 tiles from center',
    'walk(): renderer.shadowMap.needsUpdate=true on every moving frame/jump',
    'resize(): fixed 1.6 DPR cap, no quality governor',
    'displayPeers(): new T.Vector3 per peer per frame; dispose materials only, no resource registry',
    'draw(): no context-loss handlers; no chunk invalidation counters; no LOD hysteresis',
  ],
  'packages/renderer-three/src/art.js (pre-P12)': [
    'Batch.add(): creates a new InstancedMesh every add; no buffer reuse or per-chunk buckets',
    'Batch.put(): allocates a Matrix4 clone + Color per instance',
    'traveller(): allocates a new MeshStandardMaterial per body part',
  ],
}
const report = {
  generated_at: new Date().toISOString(),
  scope: 'Source and fixture static profile only; no browser, WebGL, GPU, thermal or frame measurements were possible in this environment.',
  environment: {
    node: process.version,
    browser_measurements: 'UNTESTED (no Playwright; no headless Chromium launched)',
    gpu_measurements: 'UNTESTED (software/headless GPU unavailable per P00)',
    physical_mobile: 'UNTESTED (FW-039)',
  },
  world_bounds: { min: -R, max: R, size: N, chunk_size: 16, chunks_per_axis: Math.ceil(N / 16) },
  fixture: {
    seed: fixture.seed,
    resource_tiles: coords.length,
    resource_tiles_in_old_populate_radius_2450: populateRadiusTiles,
    resource_tiles_in_old_near_radius_270: nearFull.length,
    old_distant_tree_tiles_beyond_270: distantTrees.length,
    old_tree_tiles_in_radius: treeTiles.length,
    old_non_tree_tiles_in_radius: nonTreeTiles.length,
    estimated_full_detail_instances_near: fullInstancesNear,
    estimated_distant_instances: distantInstances,
  },
  old_populate: {
    tiles_scanned_per_call: scannedTilesPerPopulate,
    sq_distance_render_cutoff: 2450,
    sq_distance_near_cutoff: 270,
    recenter_trigger_tiles: 6,
    draws_estimated_shape_material_batches: '<= 9 InstancedMesh per populate (shape x material pairs used)',
    world_diff_serialization: 'full JSON.stringify of cleared/buildings/notes/home on each view update',
    shadow_refresh: 'every moving frame + jump + goHome + world edit',
  },
  synthetic_world_diff_key_bytes: Buffer.byteLength(cacheKey),
  hotspots: hotspotLines,
  notes: 'All frame/draw/triangle/memory/input metrics required by the P12 profile are recorded as UNTESTED until a browser/GPU runner exists.',
}
const outIndex = process.argv.indexOf('--out')
if (outIndex !== -1) {
  const dir = process.argv[outIndex + 1]
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'baseline-profile.json'), JSON.stringify(report, null, 2) + '\n')
} else {
  console.log(JSON.stringify(report, null, 2))
}

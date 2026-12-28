// P12 renderer profiling/benchmark harness (Node-only).
// Measures pure invalidation/diff/resource lifecycle and render-prep CPU cost.
// It does NOT measure real browser/WebGL/GPU frame times; those stay UNTESTED.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as T from 'three'
import {
  chunkBounds,
  chunkDistanceToPoint,
  chunkId,
  invalidatedChunksForTiles,
  parseChunkId,
  tileKey,
  tileToChunk,
} from '../../packages/renderer-three/src/render/chunks.ts'
import { WorldDiffTracker } from '../../packages/renderer-three/src/render/worldDiff.ts'
import { ChunkRenderer } from '../../packages/renderer-three/src/render/chunkRenderer.ts'
import { Batch } from '../../packages/renderer-three/src/art.ts'
import { ResourceTracker } from '../../packages/renderer-three/src/render/resources.ts'
import { FrameStats } from '../../packages/renderer-three/src/render/stats.ts'
import { TOUCH_TARGET_MIN_CSS_PX } from '../../packages/renderer-three/src/render/accessibility.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const fixture = JSON.parse(
  fs.readFileSync(path.join(root, 'tests/fixtures/terrain-7351-resources.json'), 'utf8'),
)
const resourceByTile = new Map()
for (const [x, z, k] of fixture.resources) resourceByTile.set(tileKey(x, z), k)

const spawn = [0, 8]
const dist2 = (x, z) => (spawn[0] - x) ** 2 + (spawn[1] - z) ** 2
const isInterior = (x, z) => {
  const lx = (x + 72) % 16,
    lz = (z + 72) % 16
  return lx !== 0 && lx !== 15 && lz !== 0 && lz !== 15
}
const sortedResources = [...fixture.resources].sort(
  (a, b) => dist2(a[0], a[1]) - dist2(b[0], b[1]),
)
const editResource = sortedResources.find(
  ([x, z]) => isInterior(x, z) && dist2(x, z) > 4 && dist2(x, z) < 225,
)
if (!editResource) throw Error('No suitable interior resource tile')
const editTile = tileKey(editResource[0], editResource[1])

function makeWorld({ cleared = [], buildings = {}, notes = {}, realm = 0 } = {}) {
  return { cleared: [...cleared], buildings: { ...buildings }, notes: { ...notes }, realm }
}
function snapshotWorld(world) {
  return {
    cleared: [...world.cleared],
    buildings: Object.fromEntries(
      Object.entries(world.buildings).map(([k, v]) => [k, { ...v }]),
    ),
    notes: Object.fromEntries(
      Object.entries(world.notes).map(([k, v]) => [k, [...v]]),
    ),
  }
}
function buildBatchForChunk(cx, cz, world, clearedSet) {
  const b = new Batch()
  const { minX, maxX, minZ, maxZ } = chunkBounds(cx, cz)
  for (let z = minZ; z <= maxZ; z++)
    for (let x = minX; x <= maxX; x++) {
      const key = tileKey(x, z)
      if (clearedSet.has(key)) continue
      const k = resourceByTile.get(key)
      if (!k) continue
      b.tile = key
      const y = 0.5
      if (k === 1 || k === 5) {
        b.put('round', 0x75442c, x, y + 0.38, z, 0.14, 0.95, 0.14)
        for (let j = 0; j < 3; j++)
          b.put('cone', k === 1 ? 0x247462 : 0x74a947, x, y + 0.83 + j * 0.4, z, 1.1 - j * 0.21, 1.05 - j * 0.08, 1.1 - j * 0.21, j)
      } else if (k === 2) {
        b.put('rock', 0x8e9292, x, y + 0.16, z, 0.88, 0.72, 0.74)
      } else if (k === 3) {
        b.put('cone', 0x7c9c29, x, y + 0.21, z, 0.13, 0.65, 0.12)
      } else {
        for (let j = -1; j <= 1; j++)
          b.put('gem', 0x4dcdd7, x + j * 0.17, y + 0.37, z, 0.26, 0.6, 0.22, 0, 0, 0, 'glow')
      }
    }
  for (const [key, v] of Object.entries(world.buildings)) {
    const cxB = tileToChunk(v.x),
      czB = tileToChunk(v.z)
    if (cxB !== cx || czB !== cz) continue
    b.tile = key
    b.put('box', 0xefc491, v.x, 0.39, v.z, 0.91, 0.78, 0.82)
  }
  return b
}

function loadedChunksWithin(radiusTiles) {
  const out = []
  for (let cz = 0; cz < 10; cz++)
    for (let cx = 0; cx < 10; cx++) {
      if (chunkDistanceToPoint(cx, cz, spawn[0], spawn[1]) <= radiusTiles)
        out.push({ id: chunkId(cx, cz), cx, cz })
    }
  return out
}

function pct(samples, p) {
  if (!samples.length) return null
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]
}

function runFw037() {
  const tracker = new WorldDiffTracker()
  const parent = new T.Group()
  const renderer = new ChunkRenderer({ parent, shadows: true })
  const loaded = loadedChunksWithin(34)
  const initialWorld = makeWorld({ cleared: ['0,8'] })
  tracker.update(initialWorld, null)
  const cleared = new Set(initialWorld.cleared)
  for (const c of loaded)
    renderer.rebuildChunk(c.id, 0, buildBatchForChunk(c.cx, c.cz, initialWorld, cleared))
  const initialRebuilds = renderer.stats.rebuilds
  const initialMeshes = renderer.stats.meshCount
  const presence = []
  let world = initialWorld
  for (let i = 0; i < 5; i++) {
    const next = snapshotWorld(world) // fresh objects, identical content (presence update)
    const diff = tracker.update(next, null)
    const invalidated = invalidatedChunksForTiles(diff.changedTiles)
    const rebuilt = []
    for (const id of invalidated) {
      const { cx, cz } = parseChunkId(id)
      renderer.rebuildChunk(id, 0, buildBatchForChunk(cx, cz, next, cleared))
      rebuilt.push(id)
    }
    presence.push({
      iteration: i,
      changed_tiles: diff.changedTiles.length,
      revision: diff.revision,
      invalidated_chunks: invalidated.length,
      rebuilt_chunks: rebuilt.length,
    })
    world = next
  }
  const revBeforeEdit = tracker.revision
  const editWorld = snapshotWorld(world)
  editWorld.cleared.push(editTile)
  const clearedAfter = new Set(editWorld.cleared)
  const diff = tracker.update(editWorld, null)
  const invalidated = invalidatedChunksForTiles(diff.changedTiles)
  const rebuilt = []
  const beforeMeshes = renderer.stats
  const editChunkBefore = (() => {
    const ownId = invalidated[0]
    const chunk = renderer.chunks.get(ownId)
    let instances = 0
    for (const bucket of chunk?.buckets.values() || []) instances += bucket.count
    return { ownId, instances }
  })()
  for (const id of invalidated) {
    const { cx, cz } = parseChunkId(id)
    renderer.rebuildChunk(id, 0, buildBatchForChunk(cx, cz, editWorld, clearedAfter))
    rebuilt.push(id)
  }
  const editChunkAfter = (() => {
    const ownId = invalidated[0]
    const chunk = renderer.chunks.get(ownId)
    let instances = 0
    for (const bucket of chunk?.buckets.values() || []) instances += bucket.count
    return { ownId, instances }
  })()
  const edgeTile = '-56,25'
  const edgeInvalidated = invalidatedChunksForTiles([edgeTile])
  const ownChunkSet = new Set(
    diff.changedTiles.map((key) => {
      const [x, z] = key.split(',').map(Number)
      return chunkId(tileToChunk(x), tileToChunk(z))
    }),
  )
  const seamChunks = invalidated.filter((id) => !ownChunkSet.has(id))
  const result = {
    scenario: 'FW-037 local presence then edit one tile',
    status: 'PASS',
    scope:
      'Pure Node harness using the production WorldDiffTracker, chunk invalidation helper and ChunkRenderer with real Three.js InstancedMesh objects; no browser/WebGL trace.',
    fixture_seed: fixture.seed,
    world_bounds: { min: -72, max: 72, size: 145, chunk_size: 16, chunks_per_axis: 10 },
    loaded_chunks: loaded.length,
    loaded_radius_tiles: 34,
    initial_chunk_rebuilds: initialRebuilds,
    initial_live_meshes: initialMeshes,
    presence_updates: presence,
    edit: {
      tile: editTile,
      tile_resource: resourceByTile.get(editTile),
      source: 'interior resource tile cleared; tree geometry removed',
      changed_tiles: diff.changedTiles,
      revision_before: revBeforeEdit,
      revision_after: diff.revision,
      invalidated_chunks: invalidated,
      rebuilt_chunks: rebuilt,
      own_chunks: [...ownChunkSet],
      seam_chunks: seamChunks,
      chunk_instances_before: editChunkBefore.instances,
      chunk_instances_after: editChunkAfter.instances,
      meshes_before: beforeMeshes.meshCount,
      meshes_after: renderer.stats.meshCount,
      reused_buffers_delta: renderer.stats.reusedBuffers,
    },
    seam_edge_validation: {
      tile: edgeTile,
      invalidated_chunks: edgeInvalidated,
      note: 'A tile on a chunk seam dirties its own chunk and only the adjacent seam chunk(s).',
    },
    counters: {
      static_chunks_rebuilt_for_presence: presence.reduce((n, p) => n + p.rebuilt_chunks, 0),
      static_chunk_invalidations_for_presence: presence.reduce((n, p) => n + p.invalidated_chunks, 0),
      edit_chunk_invalidations: invalidated.length,
      edit_chunks_rebuilt: rebuilt.length,
      edit_seam_chunks: seamChunks.length,
    },
    assertions: {
      presence_changed_no_static_chunk:
        presence.every((p) => p.changed_tiles === 0 && p.invalidated_chunks === 0 && p.rebuilt_chunks === 0 && p.revision === revBeforeEdit),
      edit_changed_one_tile: diff.changedTiles.length === 1,
      edit_invalidated_one_interior_chunk: invalidated.length === 1 && seamChunks.length === 0,
      edit_rebuilt_only_that_chunk: rebuilt.length === 1 && rebuilt[0] === invalidated[0],
      edit_removed_tile_instances: editChunkAfter.instances < editChunkBefore.instances,
      edge_seam_adds_only_adjacent_chunk: edgeInvalidated.length === 2,
    },
    browser_runtime_trace: {
      status: 'UNTESTED',
      reason: 'No Playwright/browser runner available; counters come from the Node harness.',
    },
  }
  result.status = Object.values(result.assertions).every(Boolean) ? 'PASS' : 'FAIL'
  renderer.disposeAll()
  return result
}

function runFw038() {
  const switches = []
  const buildTimes = []
  let maxLive = 0
  const parent = new T.Group()
  const renderer = new ChunkRenderer({ parent, shadows: true })
  const loaded = loadedChunksWithin(22)
  const terrain = new ResourceTracker()
  const actors = new ResourceTracker()
  let createdTotal = 0,
    disposedTotal = 0
  for (let realm = 0; realm < 20; realm++) {
    const t0 = performance.now()
    const world = makeWorld({
      cleared: [],
      realm,
    })
    // Deterministic realm-shaped edits so geometry counts vary slightly.
    const cleared = new Set()
    for (let i = 0; i < realm % 7; i++) {
      const r = sortedResources[(i * 17 + realm * 5) % 100]
      if (r) cleared.add(tileKey(r[0], r[1]))
    }
    for (const c of loaded)
      renderer.rebuildChunk(c.id, 0, buildBatchForChunk(c.cx, c.cz, world, cleared))
    // Realm-scoped terrain geometry/material simulation.
    const geo = terrain.track({ dispose() {} })
    const mat = terrain.track({ dispose() {} })
    for (let i = 0; i < 6; i++) actors.track({ dispose() {} })
    const buildMs = performance.now() - t0
    buildTimes.push(buildMs)
    const liveAfterBuild = renderer.stats.meshCount
    const liveChunks = renderer.chunks.size
    maxLive = Math.max(maxLive, liveAfterBuild)
    const t1 = performance.now()
    const chunksRemoved = renderer.disposeAll()
    terrain.disposeAll()
    actors.disposeAll()
    const disposeMs = performance.now() - t1
    createdTotal = renderer.stats.createdMeshes
    disposedTotal = renderer.stats.disposedMeshes
    switches.push({
      realm_index: realm,
      live_chunks_after_build: liveChunks,
      live_meshes_after_build: liveAfterBuild,
      live_meshes_after_dispose: renderer.stats.meshCount,
      live_chunks_after_dispose: renderer.chunks.size,
      parent_children_after_dispose: parent.children.length,
      terrain_tracked_after_dispose: terrain.size,
      actor_tracked_after_dispose: actors.size,
      chunks_removed: chunksRemoved,
      cumulative_created_meshes: createdTotal,
      cumulative_disposed_meshes: disposedTotal,
      build_prep_ms: +buildMs.toFixed(4),
      dispose_ms: +disposeMs.toFixed(4),
    })
  }
  const frameStats = new FrameStats(240)
  // Deliberately do not add frame samples: no browser/GPU frame was measured.
  const meshGrowth = switches.every(
    (s) =>
      s.live_meshes_after_dispose === 0 &&
      s.live_chunks_after_dispose === 0 &&
      s.parent_children_after_dispose === 0 &&
      s.terrain_tracked_after_dispose === 0 &&
      s.actor_tracked_after_dispose === 0,
  )
  const bounded = maxLive <= switches[0].live_meshes_after_build &&
    renderedFlat(switches)
  const result = {
    scenario: 'FW-038 20 realm switches on supported desktop GPU',
    status: 'BLOCKED',
    scope:
      'Node-only renderer resource-lifecycle simulation (real Three.js InstancedMesh objects, no WebGL context/GPU upload). Browser/GPU frame percentiles cannot be measured in this environment.',
    environment: {
      node: process.version,
      browser: 'not launched (Playwright missing)',
      gpu: 'no desktop integrated/GTX 1650 Max-Q class GPU or software headless WebGL available',
      resolution: '1080p target not measured; hardware frame p95 BLOCKED/UNTESTED',
    },
    realm_switch_count: 20,
    loaded_chunks_per_realm: loaded.length,
    max_live_meshes: maxLive,
    final_cumulative_created_meshes: createdTotal,
    final_cumulative_disposed_meshes: disposedTotal,
    live_meshes_after_final_dispose: renderer.stats.meshCount,
    node_prep_ms: {
      count: buildTimes.length,
      p50: +pct(buildTimes, 50).toFixed(4),
      p95: +pct(buildTimes, 95).toFixed(4),
      min: +Math.min(...buildTimes).toFixed(4),
      max: +Math.max(...buildTimes).toFixed(4),
      unit: 'ms',
      scope: 'Node geometry batch construction + Three object creation, NOT GPU frame time',
    },
    hardware_frame_metrics: {
      resolution: '1920x1080',
      dpr: null,
      renderer: null,
      gpu: null,
      p50_ms: null,
      p95_ms: null,
      p99_ms: null,
      budget_p95_ms: 20,
      status: 'UNTESTED',
      reason: 'No Playwright/browser/GPU runner; software rendering unavailable; do not infer mobile or desktop GPU performance.',
    },
    switches,
    assertions: {
      no_monotonic_mesh_growth: meshGrowth && bounded,
      all_realm_resources_disposed: switches.every((s) => s.live_meshes_after_dispose === 0),
    },
    claims: [
      {
        claim: 'FW-038 no monotonic live mesh growth after 20 realm switches (mesh/resource lifecycle)',
        status: meshGrowth && bounded ? 'PASS' : 'FAIL',
        scope: 'Node simulation of production ChunkRenderer/ResourceTracker lifecycle',
      },
      {
        claim: 'FW-038 p95 frame <=20 ms at 1080p on supported desktop GPU',
        status: 'BLOCKED',
        scope: 'Requires browser + real GPU; no browser/GPU available',
      },
    ],
    mesh_lifecycle_status: meshGrowth && bounded ? 'PASS' : 'FAIL',
  }
  // Full FW-038 includes the unmeasured 1080p GPU frame gate, so it is BLOCKED
  // even though the resource-lifecycle part passed in Node.
  result.status = meshGrowth && bounded ? 'BLOCKED' : 'FAIL'
  return result
}
function renderedFlat(switches) {
  // Live mesh count must stay bounded across switches (no upward drift).
  let prev = 0
  for (const s of switches) {
    if (s.live_meshes_after_build > prev + 1 && prev !== 0) return false
    prev = s.live_meshes_after_build
  }
  return true
}

function runFw039() {
  return {
    scenario: 'FW-039 physical Android and iPhone mobile support',
    status: 'UNTESTED',
    scope: 'No physical Android or iPhone device is available in this environment.',
    required_evidence: [
      'device-specific recordings and metrics',
      'p95 frame <=33.3 ms on low quality',
      'usable touch controls (touch targets >=44 CSS px)',
      'no clipped menus at 360x740 and 740x360 (and portrait/landscape device viewports)',
    ],
    available_local_evidence: {
      touch_target_min_css_px: TOUCH_TARGET_MIN_CSS_PX,
      accessibility_helpers_test: 'tests/render/render.test.mjs (keymap, reduced motion, touch target helper)',
      proposed_ui_patch: 'verification/reports/P12-ui.patch (not applied: shared UI files owned by P13)',
      physical_device_metrics: null,
      low_quality_p95_ms: null,
    },
    hardware_frame_metrics: {
      p50_ms: null,
      p95_ms: null,
      p99_ms: null,
      budget_low_quality_p95_ms: 33.3,
      status: 'UNTESTED',
    },
  }
}

const outIndex = process.argv.indexOf('--out')
const outDir = outIndex !== -1 ? process.argv[outIndex + 1] : null
const fw037 = runFw037()
const fw038 = runFw038()
const fw039 = runFw039()
if (outDir) {
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'fw-037.json'), JSON.stringify(fw037, null, 2) + '\n')
  fs.writeFileSync(path.join(outDir, 'fw-038.json'), JSON.stringify(fw038, null, 2) + '\n')
  fs.writeFileSync(path.join(outDir, 'fw-039.json'), JSON.stringify(fw039, null, 2) + '\n')
  const summary = {
    generated_at: new Date().toISOString(),
    environment: {
      node: process.version,
      os: process.platform,
      browser_runner: 'absent (Playwright Python missing; no headless browser launched)',
      gpu: 'absent/not used',
      physical_mobile: 'absent',
    },
    fw_037: { status: fw037.status, counters: fw037.counters, edit_tile: fw037.edit.tile },
    fw_038: {
      status: fw038.status,
      mesh_lifecycle_status: fw038.mesh_lifecycle_status,
      claims: fw038.claims,
      max_live_meshes: fw038.max_live_meshes,
      node_prep_p95_ms: fw038.node_prep_ms.p95,
    },
    fw_039: { status: fw039.status },
    scope_notes: [
      'Node-only measurements are render-prep CPU/resource lifecycle; they are not WebGL/GPU frame times.',
      'No browser, Playwright, GPU, thermal, input-delay, shader-compile, real-memory or physical-device measurements were possible.',
    ],
  }
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
  const ndjson = fw038.switches
    .map((s) => JSON.stringify({ kind: 'realm-switch-node-prep', ...s }))
    .join('\n')
  fs.writeFileSync(path.join(outDir, 'node-prep-timings.ndjson'), ndjson + '\n')
  console.log(JSON.stringify(summary, null, 2))
} else {
  console.log(JSON.stringify({ fw037, fw038, fw039 }, null, 2))
}
if (fw037.status !== 'PASS' || fw038.status === 'FAIL') process.exitCode = 1

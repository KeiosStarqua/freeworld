import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {
  CHUNKS_PER_AXIS,
  allChunkIds,
  chunkBounds,
  chunkDistanceToPoint,
  chunkId,
  chunkTileMax,
  chunkTileMin,
  invalidatedChunksForTiles,
  parseChunkId,
  tileChunkId,
  tileToChunk,
} from '../../packages/renderer-three/src/render/chunks.ts'
import { WorldDiffTracker } from '../../packages/renderer-three/src/render/worldDiff.ts'
import { InstanceIndex } from '../../packages/renderer-three/src/render/instanceIndex.ts'
import {
  LOD_FULL,
  LOD_IMPOSTOR,
  LOD_SIMPLIFIED,
  lodForDistance,
} from '../../packages/renderer-three/src/render/lod.ts'
import { QUALITY_LEVELS, QualityGovernor } from '../../packages/renderer-three/src/render/quality.ts'
import { FrameBudget, SliceScheduler } from '../../packages/renderer-three/src/render/scheduler.ts'
import { ResourceTracker } from '../../packages/renderer-three/src/render/resources.ts'
import { FrameStats, nearestRank } from '../../packages/renderer-three/src/render/stats.ts'
import {
  DEFAULT_KEY_BINDINGS,
  Keymap,
  TOUCH_TARGET_MIN_CSS_PX,
  loadKeymap,
  meetsTouchTarget,
  prefersReducedMotion,
  saveKeymap,
} from '../../packages/renderer-three/src/render/accessibility.ts'
import { Batch, plant, structure, traveller } from '../../packages/renderer-three/src/art.ts'
import { playerLabel } from '../../packages/renderer-three/src/nameTag.ts'
import { ChunkRenderer } from '../../packages/renderer-three/src/render/chunkRenderer.ts'

test('chunk math uses floor((tile + 72) / 16)', () => {
  assert.equal(tileToChunk(-72), 0)
  assert.equal(tileToChunk(-57), 0)
  assert.equal(tileToChunk(-56), 1)
  assert.equal(tileToChunk(0), 4)
  assert.equal(tileToChunk(71), 8)
  assert.equal(tileToChunk(72), 9)
  assert.equal(CHUNKS_PER_AXIS, 10)
  assert.equal(allChunkIds().length, 100)
  assert.deepEqual(chunkBounds(0, 0), {
    minX: -72,
    maxX: -57,
    minZ: -72,
    maxZ: -57,
  })
  assert.deepEqual(chunkBounds(9, 9), { minX: 72, maxX: 72, minZ: 72, maxZ: 72 })
  assert.equal(chunkTileMin(9), 72)
  assert.equal(chunkTileMax(9), 72)
  assert.equal(tileChunkId(0, 0), chunkId(4, 4))
  assert.deepEqual(parseChunkId(44), { cx: 4, cz: 4 })
})

test('chunk distance is distance to the chunk tile bounds', () => {
  assert.equal(chunkDistanceToPoint(4, 4, 0, 0), 0)
  assert.equal(chunkDistanceToPoint(0, 0, 0, 0), Math.hypot(57, 57))
  assert.equal(chunkDistanceToPoint(4, 4, 35, 0), 28)
})

test('chunk invalidation is one chunk interior and only seam neighbors at edges', () => {
  const interior = invalidatedChunksForTiles(['0,0'])
  assert.deepEqual(interior, [tileChunkId(0, 0)])
  // x=-56 is local x=0 of chunk 1, so the left neighbor chunk 0 is a seam.
  const left = invalidatedChunksForTiles(['-56,0'])
  assert.deepEqual(left, [chunkId(0, 4), chunkId(1, 4)])
  // corner tile at (-56,-56) adds own + left + top + diagonal.
  const corner = invalidatedChunksForTiles(['-56,-56'])
  assert.deepEqual(corner, [
    chunkId(0, 0),
    chunkId(1, 0),
    chunkId(0, 1),
    chunkId(1, 1),
  ])
  // Multiple edits deduplicate chunks.
  const multi = invalidatedChunksForTiles(['0,0', '1,0'])
  assert.deepEqual(multi, [tileChunkId(0, 0)])
})

test('world diff reports changed tile IDs and stable revisions, not JSON collections', () => {
  const tracker = new WorldDiffTracker()
  const world = (edit = {}) => ({
    cleared: edit.cleared || ['0,0'],
    buildings: edit.buildings || {
      '1,1': { kind: 'hut', x: 1, z: 1, by: 'a', growth: 0, label: '' },
    },
    notes: edit.notes || { '2,2': ['a', 'hello'] },
  })
  const first = tracker.update(world(), [0, 0])
  assert.ok(first.changedTiles.includes('0,0'))
  assert.ok(first.changedTiles.includes('1,1'))
  assert.ok(first.changedTiles.includes('2,2'))
  assert.equal(first.revision, 1)
  // Presence-only update: fresh objects with identical contents => zero tile changes.
  const presence = tracker.update(world(), [0, 0])
  assert.deepEqual(presence.changedTiles, [])
  assert.equal(presence.revision, 1)
  assert.equal(presence.clearedChanged, false)
  assert.equal(presence.buildingsChanged, false)
  assert.equal(presence.notesChanged, false)
  assert.equal(presence.homeChanged, false)
  assert.equal(tracker.revisionForTile('1,1'), 1)
  // One cleared-tile edit changes exactly that tile and bumps revision once.
  const edit = tracker.update(world({ cleared: ['0,0', '3,3'] }), [0, 0])
  assert.deepEqual(edit.changedTiles, ['3,3'])
  assert.equal(edit.revision, 2)
  assert.equal(edit.clearedChanged, true)
  assert.equal(tracker.revisionForTile('3,3'), 2)
  assert.equal(tracker.revisionForTile('1,1'), 1)
  // Building change detected by field, notes change detected, home move touches both tiles.
  const bEdit = tracker.update(
    world({
      cleared: ['0,0', '3,3'],
      buildings: {
        '1,1': { kind: 'hut', x: 1, z: 1, by: 'a', growth: 2, label: '' },
      },
      notes: { '2,2': ['a', 'changed'] },
    }),
    [0, 1],
  )
  assert.deepEqual(bEdit.changedTiles, ['1,1', '2,2', '0,0', '0,1'].sort((a, b) => {
    const [ax, az] = a.split(',').map(Number)
    const [bx, bz] = b.split(',').map(Number)
    return ax - bx || az - bz
  }))
  assert.equal(bEdit.revision, 3)
  assert.equal(bEdit.buildingsChanged, true)
  assert.equal(bEdit.notesChanged, true)
  assert.equal(bEdit.homeChanged, true)
})

test('instance index swap-delete updates the moved entry lookup', () => {
  const idx = new InstanceIndex()
  idx.add('a', 1)
  idx.add('b', 2)
  idx.add('c', 3)
  idx.add('d', 4)
  assert.equal(idx.size, 4)
  assert.equal(idx.getIndex('c'), 2)
  const removed = idx.remove('b')
  assert.equal(removed.index, 1)
  assert.equal(removed.movedKey, 'd')
  assert.equal(removed.movedIndex, 1)
  assert.equal(idx.getIndex('d'), 1)
  assert.equal(idx.getIndex('c'), 2)
  assert.deepEqual(idx.values(), [1, 4, 3])
  idx.set('a', 10)
  assert.equal(idx.get('a'), 10)
  assert.equal(idx.size, 3)
  const last = idx.remove('c')
  assert.equal(last.movedKey, null)
  assert.equal(last.movedIndex, null)
  assert.equal(idx.remove('missing'), null)
  idx.clear()
  assert.equal(idx.size, 0)
})

test('LOD thresholds and 2-tile hysteresis', () => {
  assert.equal(lodForDistance(0, null), LOD_FULL)
  assert.equal(lodForDistance(16, null), LOD_FULL)
  assert.equal(lodForDistance(16.01, null), LOD_SIMPLIFIED)
  assert.equal(lodForDistance(48, null), LOD_SIMPLIFIED)
  assert.equal(lodForDistance(48.01, null), LOD_IMPOSTOR)
  // full -> simplified after leaving 16, promote back only inside 14.
  assert.equal(lodForDistance(17, LOD_FULL), LOD_SIMPLIFIED)
  assert.equal(lodForDistance(15, LOD_SIMPLIFIED), LOD_SIMPLIFIED)
  assert.equal(lodForDistance(14, LOD_SIMPLIFIED), LOD_FULL)
  // simplified -> impostor beyond 48, promote back only inside 46.
  assert.equal(lodForDistance(49, LOD_SIMPLIFIED), LOD_IMPOSTOR)
  assert.equal(lodForDistance(47, LOD_IMPOSTOR), LOD_IMPOSTOR)
  assert.equal(lodForDistance(46, LOD_IMPOSTOR), LOD_SIMPLIFIED)
  assert.equal(lodForDistance(14, LOD_IMPOSTOR), LOD_FULL)
  assert.equal(lodForDistance(Infinity, LOD_FULL), LOD_IMPOSTOR)
})

function feedWindow(governor, frameMs, now, { stepMs = frameMs, frames = 120 } = {}) {
  let result = null
  for (let i = 0; i < frames; i++) {
    now += stepMs
    const r = governor.record(frameMs, now)
    if (r) result = r
  }
  return { now, result }
}

test('quality governor drops after two over-budget windows and waits 5 s', () => {
  const g = new QualityGovernor({ budgetMs: 10, minChangeIntervalMs: 5000 })
  let now = 0
  let r = feedWindow(g, 12, now)
  now = r.now
  assert.equal(r.result, null)
  assert.equal(g.level, 0)
  r = feedWindow(g, 12, now)
  now = r.now
  assert.equal(r.result.level, 1)
  assert.equal(r.result.changed.shadow, 512)
  assert.equal(r.result.changed.dpr, null)
  assert.equal(g.level, 1)
  // Two more over-budget windows: streak resets after drop, but if <5s no change.
  r = feedWindow(g, 12, now)
  now = r.now
  assert.equal(r.result, null)
  r = feedWindow(g, 12, now)
  now = r.now
  assert.equal(r.result, null)
  assert.equal(g.level, 1)
  // Keep feeding until the 5 s interval allows the next drop.
  let dropped = null
  for (let i = 0; i < 6 && !dropped; i++) {
    r = feedWindow(g, 12, now)
    now = r.now
    if (r.result) dropped = r.result
  }
  assert.ok(dropped)
  assert.equal(dropped.level, 2)
  assert.equal(dropped.changed.shadow, 256)
})

test('quality governor raises once after 5 sub-75% windows and respects manual override', () => {
  const g = new QualityGovernor({
    budgetMs: 20,
    initialLevel: 4,
    minChangeIntervalMs: 5000,
  })
  let now = 0
  let raise = null
  for (let i = 0; i < 4; i++) {
    const r = feedWindow(g, 5, now)
    now = r.now
    assert.equal(r.result, null)
  }
  const fifth = feedWindow(g, 5, now)
  now = fifth.now
  assert.equal(fifth.result.level, 3)
  assert.equal(fifth.result.changed.dpr, 1.25)
  assert.equal(fifth.result.changed.shadow, null)
  assert.equal(fifth.result.changed.foliage, null)
  assert.equal(fifth.result.direction, -1)
  // Manual override prevents automatic changes.
  const manual = g.setManual('high', now)
  assert.equal(manual.level, 0)
  assert.equal(g.level, 0)
  for (let i = 0; i < 8; i++) {
    const r = feedWindow(g, 50, now)
    now = r.now
    assert.equal(r.result, null)
  }
  assert.equal(g.level, 0)
  g.setManual('auto')
  assert.equal(g.manual, false)
  assert.equal(g.level, 0)
  assert.throws(() => g.setManual('not-a-level'))
  // Consecutive over-window streak resets on a good window.
  let r = feedWindow(g, 50, now)
  now = r.now
  r = feedWindow(g, 5, now)
  now = r.now
  r = feedWindow(g, 50, now)
  now = r.now
  assert.equal(r.result, null)
  assert.equal(g.level, 0)
})

test('quality levels decrease shadow resolution, then DPR, then foliage', () => {
  assert.equal(QUALITY_LEVELS[0].shadowSize, 1024)
  assert.equal(QUALITY_LEVELS[0].dprCap, 1.6)
  assert.equal(QUALITY_LEVELS[0].foliage, 1)
  assert.equal(QUALITY_LEVELS.at(-1).shadowSize, 256)
  assert.equal(QUALITY_LEVELS.at(-1).dprCap, 1.0)
  assert.equal(QUALITY_LEVELS.at(-1).foliage, 0.5)
  for (let i = 1; i < QUALITY_LEVELS.length; i++) {
    const a = QUALITY_LEVELS[i - 1],
      b = QUALITY_LEVELS[i]
    assert.ok(b.shadowSize <= a.shadowSize)
    assert.ok(b.dprCap <= a.dprCap)
    assert.ok(b.foliage <= a.foliage)
    const changed = [
      b.shadowSize !== a.shadowSize,
      b.dprCap !== a.dprCap,
      b.foliage !== a.foliage,
    ].filter(Boolean).length
    assert.equal(changed, 1)
  }
})

test('slice scheduler yields at 4 ms and respects priority and budget stop', () => {
  let clock = 0
  const scheduler = new SliceScheduler({
    maxSliceMs: 4,
    clock: () => clock,
  })
  const order = []
  let done = false
  scheduler.schedule(
    function* () {
      order.push('low')
      yield
    },
    { priority: 1, onDone: () => (done = true) },
  )
  scheduler.schedule(
    function* () {
      order.push('high')
      yield
    },
    { priority: 10 },
  )
  const first = scheduler.run()
  assert.equal(first.elapsedMs, 0)
  assert.equal(order[0], 'high')
  assert.equal(order[1], 'low')

  const steps = []
  const gen = function* () {
    for (let i = 0; i < 10; i++) {
      clock += 1
      steps.push(i)
      yield i
    }
    return 'finished'
  }
  let finished = null
  scheduler.schedule(gen, { onDone: (v) => (finished = v) })
  const run1 = scheduler.run()
  assert.ok(run1.elapsedMs >= 4)
  assert.ok(steps.length < 10)
  assert.equal(scheduler.busy, true)
  scheduler.maxSliceMs = 100
  scheduler.run()
  assert.equal(steps.length, 10)
  assert.equal(finished, 'finished')
  assert.equal(scheduler.busy, false)
  assert.equal(done, true)

  // Budget stop: generator yields when exhausted, scheduler stops that frame.
  const budget = new FrameBudget({ maxUnits: 4 })
  const s2 = new SliceScheduler({ maxSliceMs: 1000, clock: () => 0 })
  let count = 0
  s2.schedule(function* () {
    while (count < 5) {
      while (!budget.charge(2)) yield 'budget'
      count++
      yield 'tile'
    }
  })
  s2.run({ shouldStop: () => budget.exhausted })
  assert.equal(count, 2)
  assert.equal(budget.exhausted, true)
  const tiny = new FrameBudget({ maxUnits: 2 })
  assert.equal(tiny.charge(1), true)
  assert.equal(tiny.charge(2), false)
  assert.equal(tiny.rejected, 2)
  assert.equal(tiny.remaining, 1)
  budget.reset()
  s2.run({ shouldStop: () => budget.exhausted })
  assert.ok(count > 2)
  budget.reset()
  s2.run({ shouldStop: () => budget.exhausted })
  assert.equal(count, 5)
})

test('resource tracker releases and disposes each resource once', () => {
  const tracker = new ResourceTracker()
  const counters = { a: 0, b: 0, c: 0 }
  const res = (k) => ({ dispose: () => counters[k]++ })
  const a = tracker.track(res('a')),
    b = tracker.track(res('b')),
    c = res('c')
  assert.equal(tracker.size, 2)
  assert.equal(tracker.release(a), true)
  assert.equal(tracker.release(a), false)
  assert.equal(counters.a, 1)
  assert.equal(tracker.disposeAll(), 1)
  assert.equal(counters.b, 1)
  assert.equal(tracker.size, 0)
  assert.equal(tracker.release(c), false)
  assert.equal(counters.c, 0)
})

test('frame stats use nearest-rank percentiles and a ring buffer', () => {
  assert.equal(nearestRank([1, 2, 3, 4], 95), 4)
  const stats = new FrameStats(3)
  for (const ms of [10, 20, 30, 40]) stats.add(ms)
  const s = stats.summary()
  assert.equal(s.count, 3)
  assert.equal(s.total, 4)
  assert.equal(s.min, 20)
  assert.equal(s.max, 40)
  assert.equal(s.p50, 30)
  assert.equal(s.p95, 40)
  assert.equal(s.avg, 30)
})

test('accessibility keymap remaps keys, persists, and checks motion/touch targets', () => {
  const keymap = new Keymap()
  assert.equal(keymap.actionForCode('KeyW'), 'moveForward')
  assert.equal(keymap.actionForCode('ArrowUp'), 'moveForward')
  assert.equal(keymap.actionForCode('ArrowLeft'), 'turnLeft')
  assert.deepEqual(keymap.codesFor('run'), ['ShiftLeft', 'ShiftRight'])
  keymap.bind('interact', 'KeyF')
  assert.equal(keymap.actionForCode('KeyE'), null)
  assert.equal(keymap.actionForCode('KeyF'), 'interact')
  keymap.bind('jump', 'KeyW')
  assert.equal(keymap.actionForCode('KeyW'), 'jump')
  assert.deepEqual(keymap.codesFor('moveForward'), ['ArrowUp'])
  const round = Keymap.fromJSON(JSON.parse(JSON.stringify(keymap.toJSON())))
  assert.equal(round.actionForCode('KeyF'), 'interact')
  assert.equal(round.actionForCode('KeyW'), 'jump')
  const store = new Map()
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
  }
  assert.equal(saveKeymap(storage, keymap), true)
  assert.equal(loadKeymap(storage).actionForCode('KeyF'), 'interact')
  assert.equal(loadKeymap({ getItem: () => '{bad' }).actionForCode('KeyW'), 'moveForward')
  assert.equal(TOUCH_TARGET_MIN_CSS_PX, 44)
  assert.equal(meetsTouchTarget(44, 44), true)
  assert.equal(meetsTouchTarget(43, 44), false)
  assert.equal(
    prefersReducedMotion(() => ({ matches: true })),
    true,
  )
  assert.equal(
    prefersReducedMotion(() => ({ matches: false })),
    false,
  )
  assert.equal(prefersReducedMotion(null), false)
  // Defaults remain compatible with existing keyboard controls.
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyE'])
    assert.ok(
      Object.values(DEFAULT_KEY_BINDINGS).some((codes) => codes.includes(code)),
    )
})

test('art Batch and chunk renderer reuse buffers and dispose on removal', () => {
  const batch = new Batch()
  batch.tile = '0,0'
  batch.put('box', 0xff0000, 0, 0, 0, 1, 1, 1)
  batch.put('box', 0x00ff00, 1, 0, 0, 1, 1, 1)
  batch.tile = '1,0'
  batch.put('box', 0x0000ff, 2, 0, 0, 1, 1, 1)
  const parent = new T.Group()
  const renderer = new ChunkRenderer({ parent, shadows: true })
  renderer.rebuildChunk(7, LOD_FULL, batch)
  assert.equal(renderer.stats.chunks, 1)
  assert.equal(renderer.stats.buckets, 1)
  assert.equal(renderer.stats.instances, 3)
  const chunk = renderer.chunks.get(7)
  const bucket = chunk.buckets.get('box normal')
  assert.ok(bucket)
  const firstMesh = bucket.mesh
  assert.equal(firstMesh.count, 3)
  assert.equal(firstMesh.castShadow, true)
  assert.equal(bucket.index.getIndex('0,0#0'), 0)
  assert.equal(bucket.index.getIndex('1,0#0'), 2)
  let disposedEvents = 0
  firstMesh.addEventListener('dispose', () => disposedEvents++)
  // Same-size rebuild reuses the existing InstancedMesh and its buffers.
  const batch2 = new Batch()
  batch2.tile = '0,0'
  batch2.put('box', 0xff0000, 0, 0, 0, 1, 1, 1)
  batch2.put('box', 0x00ff00, 1, 0, 0, 1, 1, 1)
  batch2.tile = '1,0'
  batch2.put('box', 0x0000ff, 2, 0, 0, 1, 1, 1)
  renderer.rebuildChunk(7, LOD_SIMPLIFIED, batch2)
  assert.equal(bucket.mesh, firstMesh)
  assert.ok(renderer.stats.reusedBuffers >= 1)
  assert.equal(firstMesh.castShadow, false)
  // Removing a tile swap-deletes its instances and keeps the moved tile lookup.
  const batch3 = new Batch()
  batch3.tile = '1,0'
  batch3.put('box', 0x0000ff, 2, 0, 0, 1, 1, 1)
  renderer.rebuildChunk(7, LOD_FULL, batch3)
  assert.equal(bucket.index.size, 1)
  assert.equal(bucket.index.has('0,0#0'), false)
  assert.equal(bucket.index.getIndex('1,0#0'), 0)
  assert.equal(bucket.mesh.count, 1)
  assert.equal(bucket.mesh, firstMesh)
  const m = new T.Matrix4(),
    v = new T.Vector3()
  bucket.mesh.getMatrixAt(0, m)
  v.setFromMatrixPosition(m)
  assert.equal(v.x, 2)
  // Removing the chunk disposes its mesh and removes its group.
  renderer.removeChunk(7)
  assert.equal(disposedEvents, 1)
  assert.equal(renderer.stats.chunks, 0)
  assert.equal(parent.children.length, 0)

  // 20 realm-style dispose/rebuild cycles leave no monotonic live mesh growth.
  for (let i = 0; i < 20; i++) {
    const b = new Batch()
    b.tile = '0,0'
    b.put('box', 0xff0000, 0, 0, 0, 1, 1, 1)
    renderer.rebuildChunk(1, LOD_FULL, b)
    assert.equal(renderer.stats.chunks, 1)
    assert.ok(renderer.stats.meshCount <= 1)
    assert.equal(parent.children.length, 1)
    renderer.disposeAll()
    assert.equal(renderer.stats.chunks, 0)
    assert.equal(parent.children.length, 0)
  }
  assert.ok(renderer.stats.disposedMeshes >= renderer.stats.createdMeshes - 1)
})

test('scene integration uses chunk diffing, 4 ms slices and context-loss recovery', async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const scene = fs.readFileSync(path.join(root, 'packages/renderer-three/src/scene.ts'), 'utf8')
  const art = fs.readFileSync(path.join(root, 'packages/renderer-three/src/art.ts'), 'utf8')
  assert.equal(scene.includes('JSON.stringify'), false)
  assert.ok(scene.includes('WorldDiffTracker'))
  assert.ok(scene.includes('ChunkRenderer'))
  assert.ok(scene.includes('invalidatedChunksForTiles'))
  assert.ok(scene.includes('lodForDistance'))
  assert.ok(scene.includes('SliceScheduler({ maxSliceMs: 4 })'))
  assert.ok(scene.includes('FrameBudget'))
  assert.ok(scene.includes('QualityGovernor'))
  assert.ok(scene.includes('webglcontextlost'))
  assert.ok(scene.includes('webglcontextrestored'))
  assert.ok(scene.includes('frustum.intersectsBox'))
  assert.ok(scene.includes('prefersReducedMotion'))
  assert.ok(art.includes('tile: this.tile'))
  assert.ok(art.includes('export const geometries'))
})

test('overhead nameplates bound player labels and attach to avatars', async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  assert.equal(playerLabel('abcdef123456', 'Keios'), 'Keios')
  assert.equal(playerLabel('abcdef123456', ''), 'Scout abcde')
  assert.equal(playerLabel('abcdef123456', 'x'.repeat(30)).length, 18)
  for (const file of ['scene.ts', 'streamRenderer.ts']) {
    const src = fs.readFileSync(
      path.join(root, 'packages/renderer-three/src', file),
      'utf8',
    )
    assert.ok(src.includes('nameTag()'), `${file} creates a name tag`)
    assert.ok(src.includes('playerLabel('), `${file} uses bounded labels`)
  }
})

test('art helpers keep existing public API', () => {
  const b = new Batch()
  plant(b, 1, 0, 0, 0, 1)
  structure(b, { x: 0, z: 0, kind: 'hut' }, 0, {})
  const group = new T.Group()
  b.add(group)
  assert.ok(group.children.length >= 2)
  const avatar = traveller(true)
  assert.equal(typeof avatar.userData.walk, 'function')
  avatar.userData.walk(1, 1)
})

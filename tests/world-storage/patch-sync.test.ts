import assert from 'node:assert/strict'
import test from 'node:test'
import {
  NodePatchReader,
  PatchReadError,
  TERRAIN_LAYERS,
  WorldStreamer,
  chunkEntityRoot,
  chunkTerrainRoot,
  decodeSummary,
  decodeTerrainState,
  encodeEntityState,
  encodeParams,
  encodeTerrainState,
  entityStateRoot,
  entityStateSnapshot,
  fromHex,
  hash32,
  newIdentity,
  openShardReconcile,
  resolveChunk,
  resolveEntities,
  signEntityRecord,
  signTerrainRecord,
  terrainStateRoot,
  terrainStateSnapshot,
  toHex,
  type BaseChunk,
  type EntityRecord,
  type Params,
  type TerrainRecord,
  type WorldConfig,
  type WorldGenerator,
} from '../../packages/world-storage/src/index.ts'

const world: WorldConfig = {
  worldId: new Uint8Array(32).fill(0x2a),
  epoch: 1,
  seed: fromHex('00112233445566778899aabbccddeeff'),
}

function makeBase(cx: number, cz: number, entities: BaseChunk['entities'] = []): BaseChunk {
  const size = 32
  const n = size + 1
  return {
    cx,
    cz,
    halo: 1,
    size,
    heights: new Int32Array(n * n),
    biomes: new Uint8Array(size * size),
    materials: new Uint8Array(size * size),
    water: new Int32Array(size * size).fill(-2147483648),
    entities,
  }
}

function terrainParams(
  cx: number,
  cz: number,
  page: number,
  layer: number,
  pk: Uint8Array,
): Params {
  return {
    kind: 3,
    worldId: world.worldId,
    epoch: world.epoch,
    cx,
    cz,
    page,
    layer,
    owner: pk,
    writers: [pk],
  }
}

function entityParams(cx: number, cz: number, page: number, pk: Uint8Array): Params {
  return {
    kind: 4,
    worldId: world.worldId,
    epoch: world.epoch,
    cx,
    cz,
    page,
    owner: pk,
    writers: [pk],
  }
}

async function terrainRecord(
  id: Awaited<ReturnType<typeof newIdentity>>,
  cx: number,
  cz: number,
  page: number,
  layer: number,
  cell: number,
  value: number,
  revision: bigint,
): Promise<TerrainRecord> {
  return signTerrainRecord(
    {
      worldId: world.worldId,
      epoch: world.epoch,
      cx,
      cz,
      page,
      layer,
      cell,
      value,
      revision,
    },
    id,
  )
}

async function entityRecord(
  id: Awaited<ReturnType<typeof newIdentity>>,
  cx: number,
  cz: number,
  page: number,
  slot: number,
  entityId: Uint8Array,
  options: { state?: number; template?: number; x?: number; revision?: bigint } = {},
): Promise<EntityRecord> {
  return signEntityRecord(
    {
      worldId: world.worldId,
      epoch: world.epoch,
      cx,
      cz,
      page,
      slot,
      template: options.template ?? 5,
      entityId,
      x: options.x ?? 8,
      y: 16,
      z: -8,
      rot: 0,
      scale: 1024,
      state: options.state ?? 1,
      assetHash: new Uint8Array(32),
      revision: options.revision ?? 1n,
    },
    id,
  )
}

function fakeStoreNode(state: {
  store: Map<string, Uint8Array>
  getCalls: string[]
  fail?: (params: Uint8Array) => Error | null | Promise<Uint8Array | null>
}) {
  return {
    async get(_wasm: Uint8Array, params: Uint8Array): Promise<Uint8Array | null> {
      const key = toHex(params)
      state.getCalls.push(key)
      const failed = state.fail?.(params)
      if (failed instanceof Error) throw failed
      if (failed && typeof (failed as Promise<Uint8Array | null>).then === 'function')
        return failed as Promise<Uint8Array | null>
      return state.store.has(key) ? state.store.get(key)! : null
    },
  }
}

test('NodePatchReader verifies terrain/entity shards and distinguishes not-found from errors', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const store = new Map<string, Uint8Array>()
  const calls: string[] = []
  const node = fakeStoreNode({ store, getCalls: calls })
  const reader = new NodePatchReader({
    node,
    wasm: new Uint8Array([1, 2, 3]),
    world,
    owner: pk,
    writers: [pk],
    retries: 2,
    retryDelayMs: 0,
    timeoutMs: 100,
    maxEntityPages: 2,
  })
  const cx = -2
  const cz = 3
  const tr = await terrainRecord(id, cx, cz, 3, 2, 5, 128, 1n)
  const tp = terrainParams(cx, cz, 3, 2, pk)
  store.set(toHex(encodeParams(tp)), encodeTerrainState([tr]))
  const verifiedTerrain = await reader.readTerrain(cx, cz, 3, 2)
  assert.equal(verifiedTerrain.status, 'verified')
  assert.equal(verifiedTerrain.records.length, 1)
  assert.equal(verifiedTerrain.records[0]!.cell, 5)
  assert.deepEqual(await reader.read(cx, cz, 3, 2), verifiedTerrain.records)

  // Missing contract: explicit not-found, not an error and not a verified empty state.
  const missing = await reader.readTerrain(cx, cz, 0, 0)
  assert.equal(missing.status, 'not-found')
  assert.deepEqual(missing.records, [])

  // Existing contract with empty state is verified empty.
  const emptyParams = terrainParams(cx, cz, 0, 1, pk)
  store.set(toHex(encodeParams(emptyParams)), new Uint8Array())
  const empty = await reader.readTerrain(cx, cz, 0, 1)
  assert.equal(empty.status, 'verified')
  assert.deepEqual(empty.records, [])

  const er = await entityRecord(id, cx, cz, 1, 4, new Uint8Array(16).fill(7))
  const ep = entityParams(cx, cz, 1, pk)
  store.set(toHex(encodeParams(ep)), encodeEntityState([er]))
  const verifiedEntity = await reader.readEntity(cx, cz, 1)
  assert.equal(verifiedEntity.status, 'verified')
  assert.equal(verifiedEntity.records[0]!.slot, 4)
  const missingEntity = await reader.readEntity(cx, cz, 0)
  assert.equal(missingEntity.status, 'not-found')

  // Invalid records are rejected without returning partial data and are not retried.
  const badBytes = encodeTerrainState([{ ...tr, value: tr.value + 1 }])
  store.set(toHex(encodeParams(tp)), badBytes)
  const before = calls.length
  await assert.rejects(
    () => reader.readTerrain(cx, cz, 3, 2),
    (error: unknown) => error instanceof PatchReadError && error.kind === 'invalid',
  )
  assert.equal(calls.length, before + 1)

  // Invalid entity state (unsorted/duplicate slot) is rejected too.
  store.set(toHex(encodeParams(ep)), encodeEntityState([er]).slice(0, 20))
  await assert.rejects(
    () => reader.readEntity(cx, cz, 1),
    (error: unknown) => error instanceof PatchReadError && error.kind === 'invalid',
  )

  // Out-of-range pages are rejected before touching the node (bounded fan-out).
  const beforeRange = calls.length
  await assert.rejects(
    () => reader.readEntity(cx, cz, 2),
    (error: unknown) => error instanceof PatchReadError && error.kind === 'invalid',
  )
  await assert.rejects(
    () => reader.readTerrain(cx, cz, 4, 0),
    (error: unknown) => error instanceof PatchReadError && error.kind === 'invalid',
  )
  assert.equal(calls.length, beforeRange)

  // Transient offline failures retry boundedly, then succeed.
  store.set(toHex(encodeParams(tp)), encodeTerrainState([tr]))
  let failures = 2
  const flaky = new NodePatchReader({
    node: fakeStoreNode({
      store,
      getCalls: [],
      fail: () => {
        if (failures-- > 0) return Error('Freenet disconnected: offline')
        return null
      },
    }),
    wasm: new Uint8Array([1]),
    world,
    owner: pk,
    writers: [pk],
    retries: 2,
    retryDelayMs: 0,
    timeoutMs: 100,
  })
  const retried = await flaky.readTerrain(cx, cz, 3, 2)
  assert.equal(retried.status, 'verified')
  assert.equal(failures, -1)

  // Persistent offline errors fail with an explicit offline/timeout kind, bounded attempts.
  let attempts = 0
  const offline = new NodePatchReader({
    node: fakeStoreNode({
      store,
      getCalls: [],
      fail: () => {
        attempts++
        return Error('Freenet disconnected')
      },
    }),
    wasm: new Uint8Array([1]),
    world,
    owner: pk,
    writers: [pk],
    retries: 1,
    retryDelayMs: 0,
    timeoutMs: 100,
  })
  await assert.rejects(
    () => offline.readTerrain(cx, cz, 3, 2),
    (error: unknown) => error instanceof PatchReadError && error.kind === 'offline',
  )
  assert.equal(attempts, 2)

  let timeoutAttempts = 0
  const hanging = new NodePatchReader({
    node: {
      get: () => {
        timeoutAttempts++
        return new Promise<Uint8Array | null>(() => {})
      },
    },
    wasm: new Uint8Array([1]),
    world,
    owner: pk,
    writers: [pk],
    retries: 0,
    timeoutMs: 15,
  })
  await assert.rejects(
    () => hanging.readTerrain(cx, cz, 3, 2),
    (error: unknown) => error instanceof PatchReadError && error.kind === 'timeout',
  )
  assert.equal(timeoutAttempts, 1)
})

test('streamer resolves multi-page terrain and entity patches over generated base', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const cx = 1
  const cz = -1
  const store = new Map<string, Uint8Array>()
  const calls: string[] = []
  const reader = new NodePatchReader({
    node: fakeStoreNode({ store, getCalls: calls }),
    wasm: new Uint8Array([9]),
    world,
    owner: pk,
    writers: [pk],
    retries: 0,
    maxEntityPages: 2,
  })
  const r1 = await terrainRecord(id, cx, cz, 0, TERRAIN_LAYERS.height, 0, 24, 1n)
  const r2 = await terrainRecord(id, cx, cz, 0, TERRAIN_LAYERS.material, 0, 4, 1n)
  const r3 = await terrainRecord(id, cx, cz, 3, TERRAIN_LAYERS.height, 0, 40, 1n)
  for (const [page, layer, rec] of [
    [0, TERRAIN_LAYERS.height, r1],
    [0, TERRAIN_LAYERS.material, r2],
    [3, TERRAIN_LAYERS.height, r3],
  ] as const) {
    const params = terrainParams(cx, cz, page, layer, pk)
    store.set(toHex(encodeParams(params)), encodeTerrainState([rec]))
  }

  const baseA = 'aa'.repeat(16)
  const baseB = 'bb'.repeat(16)
  const placedC = 'cc'.repeat(16)
  const removed = await entityRecord(id, cx, cz, 0, 0, fromHex(baseA), { state: 0 })
  const placed = await entityRecord(id, cx, cz, 0, 1, fromHex(placedC), {
    template: 2,
  })
  const overridden = await entityRecord(id, cx, cz, 1, 0, fromHex(baseB), {
    template: 6,
    x: 32,
  })
  for (const [page, recs] of [
    [0, [removed, placed]],
    [1, [overridden]],
  ] as const) {
    const params = entityParams(cx, cz, page, pk)
    store.set(toHex(encodeParams(params)), encodeEntityState([...recs]))
  }

  const base = makeBase(cx, cz, [
    { id: baseA, template: 5, x: 0, y: 0, z: 0, rot: 0, scale: 1024 },
    { id: baseB, template: 5, x: 8, y: 0, z: 8, rot: 0, scale: 1024 },
  ])
  const streamer = new WorldStreamer({
    generator: {
      chunk: () => base,
    } as unknown as WorldGenerator,
    world,
    patches: reader,
    maxEntityPages: 2,
  })
  const chunk = await streamer.loadChunk(cx, cz)
  assert.equal(chunk.status, 'synced')
  assert.equal(chunk.patchStatus, 'verified')
  assert.equal(chunk.entityPatchStatus, 'verified')
  assert.equal(chunk.records.length, 3)
  const entityRequests = calls.filter((key) => key.startsWith('465757533104')).length
  assert.equal(entityRequests, 2)

  const resolved = resolveChunk(chunk)
  assert.equal(resolved.records.length, 3)
  assert.equal(resolved.heightOverrides.get(0), 24)
  assert.equal(resolved.heightOverrides.get(3 * 256), 40)
  assert.equal(resolved.materialOverrides.get(0), 4)
  assert.deepEqual(
    resolved.entities.map((e) => e.id),
    [placedC, baseB].sort(),
  )
  assert.equal(resolved.entities.find((e) => e.id === baseB)!.template, 6)
  assert.equal(resolved.entities.find((e) => e.id === baseB)!.x, 32)
  assert.deepEqual(resolved.removedEntities, [baseA])
  assert.equal(resolved.entityRecords.length, 3)

  // Highest-ranked record per entity ID wins deterministically.
  const winner = resolveEntities(
    [{ id: baseA, template: 5, x: 0, y: 0, z: 0, rot: 0, scale: 1024 }],
    [
      { ...removed, revision: 1n },
      { ...(await entityRecord(id, cx, cz, 0, 2, fromHex(baseA), { revision: 5n })) },
    ],
  )
  assert.deepEqual(
    winner.entities.map((e) => e.id),
    [baseA],
  )
  assert.deepEqual(winner.removedEntities, [])

  // Missing contracts stay explicit not-found; base entities remain untouched.
  const emptyReader = new NodePatchReader({
    node: fakeStoreNode({ store: new Map(), getCalls: [] }),
    wasm: new Uint8Array([9]),
    world,
    owner: pk,
    writers: [pk],
    retries: 0,
    maxEntityPages: 1,
  })
  const untouched = new WorldStreamer({
    generator: {
      chunk: () => base,
    } as unknown as WorldGenerator,
    world,
    patches: emptyReader,
    maxEntityPages: 1,
  })
  const missingChunk = await untouched.loadChunk(cx, cz)
  assert.equal(missingChunk.status, 'generated')
  assert.equal(missingChunk.patchStatus, 'not-found')
  assert.equal(missingChunk.entityPatchStatus, 'not-found')
  assert.equal(missingChunk.records.length, 0)
  assert.equal(resolveChunk(missingChunk).entities.length, 2)
})

test('streamer rejects invalid patches atomically and preserves pending edits', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const cx = 0
  const cz = 0
  const store = new Map<string, Uint8Array>()
  const fail = { offline: true, badEntity: false }
  const node = fakeStoreNode({
    store,
    getCalls: [],
    fail: () => (fail.offline ? Error('Freenet disconnected') : null),
  })
  const reader = new NodePatchReader({
    node,
    wasm: new Uint8Array([4]),
    world,
    owner: pk,
    writers: [pk],
    retries: 0,
    retryDelayMs: 0,
    timeoutMs: 100,
    maxEntityPages: 1,
  })
  const streamer = new WorldStreamer({
    generator: { chunk: () => makeBase(cx, cz) } as unknown as WorldGenerator,
    world,
    patches: reader,
    maxEntityPages: 1,
  })
  const offlineChunk = await streamer.loadChunk(cx, cz)
  assert.equal(offlineChunk.status, 'offline')
  assert.equal(offlineChunk.patchStatus, 'offline')

  const local = await terrainRecord(id, cx, cz, 0, TERRAIN_LAYERS.height, 9, 77, 3n)
  await streamer.applyTerrainEdit(local)
  assert.equal(streamer.resolved(cx, cz)!.heights[9], 77)
  assert.equal(streamer.resolved(cx, cz)!.status, 'pending')

  // One valid terrain shard + one invalid entity shard: neither applies.
  const remote = await terrainRecord(id, cx, cz, 0, TERRAIN_LAYERS.height, 10, 88, 1n)
  const tp = terrainParams(cx, cz, 0, TERRAIN_LAYERS.height, pk)
  store.set(toHex(encodeParams(tp)), encodeTerrainState([remote]))
  const ep = entityParams(cx, cz, 0, pk)
  store.set(toHex(encodeParams(ep)), new Uint8Array([1, 2, 3]))
  fail.offline = false
  await streamer.loadChunk(cx, cz, { withPatches: true })
  const afterInvalid = streamer.resolved(cx, cz)!
  assert.equal(afterInvalid.status, 'pending')
  assert.equal(afterInvalid.patchStatus, 'error')
  assert.equal(afterInvalid.records.length, 1)
  assert.equal(afterInvalid.records[0]!.sig.length, 64)
  assert.equal(afterInvalid.heights[9], 77)
  assert.equal(afterInvalid.heights[10], 0)
  assert.equal(streamer.chunks.get('0,0')!.patchError!.length > 0, true)

  // Fixing the entity shard applies both shards and keeps the local pending edit.
  const entity = await entityRecord(id, cx, cz, 0, 0, fromHex('11'.repeat(16)))
  store.set(toHex(encodeParams(ep)), encodeEntityState([entity]))
  await streamer.loadChunk(cx, cz, { withPatches: true })
  const fixed = streamer.resolved(cx, cz)!
  assert.equal(fixed.patchStatus, 'verified')
  assert.equal(fixed.entityPatchStatus, 'verified')
  assert.equal(fixed.status, 'pending')
  assert.equal(fixed.heights[9], 77)
  assert.equal(fixed.heights[10], 88)
  assert.equal(fixed.records.length, 2)
  assert.equal(fixed.entities.length, 1)

  // Verified echo settles the pending record.
  streamer.applyRemoteRecords(cx, cz, [local])
  assert.equal(streamer.resolved(cx, cz)!.status, 'synced')
  streamer.markSynced(cx, cz)
  assert.equal(streamer.resolved(cx, cz)!.status, 'synced')
})

test('shard snapshot and chunk version root helpers are deterministic', async () => {
  const id = await newIdentity()
  const rec = await terrainRecord(id, 0, 0, 2, TERRAIN_LAYERS.height, 4, 12, 1n)
  const root = terrainStateRoot([rec])
  const snap = terrainStateSnapshot([rec])
  assert.equal(snap.root, root)
  assert.equal(toHex(hash32(snap.state)), root)
  assert.equal(toHex(decodeSummary(snap.summary).root), root)
  assert.equal(snap.count, 1)
  assert.equal(terrainStateRoot([rec]), terrainStateRoot([rec]))

  const page0 = await terrainRecord(id, 0, 0, 0, TERRAIN_LAYERS.height, 4, 12, 1n)
  const page1 = { ...(await terrainRecord(id, 0, 0, 1, TERRAIN_LAYERS.height, 4, 16, 1n)) }
  const orderA = chunkTerrainRoot([rec, page0, page1])
  const orderB = chunkTerrainRoot([page1, page0, rec])
  assert.equal(orderA, orderB)
  assert.notEqual(chunkTerrainRoot([page0, page1]), chunkTerrainRoot([page0]))

  const entity = await entityRecord(id, 0, 0, 1, 2, fromHex('33'.repeat(16)))
  const entitySnap = entityStateSnapshot([entity])
  assert.equal(entitySnap.root, entityStateRoot([entity]))
  assert.equal(toHex(hash32(entitySnap.state)), entitySnap.root)
  assert.equal(entitySnap.count, 1)
  assert.equal(chunkEntityRoot([entity]), chunkEntityRoot([entity]))
  const other = await entityRecord(id, 0, 0, 0, 2, fromHex('33'.repeat(16)))
  assert.notEqual(chunkEntityRoot([entity]), chunkEntityRoot([entity, other]))
})

function textDecoder(bytes: Uint8Array): string[] {
  const text = new TextDecoder().decode(bytes)
  if (text === 'bad') throw Error('invalid shard bytes')
  return [text]
}

test('reconcile helper does GET->subscribe->gap GET, dedups, and fences after stop', async () => {
  const params: Params = {
    kind: 3,
    worldId: world.worldId,
    epoch: 1,
    cx: 0,
    cz: 0,
    page: 0,
    layer: 0,
    owner: new Uint8Array(32).fill(1),
    writers: [new Uint8Array(32).fill(1)],
  }
  const enc = new TextEncoder()
  const store = new Map<string, string>([[toHex(encodeParams(params)), 'v1']])
  const calls: string[] = []
  let notify: (() => void) | null = null
  let unsubscribed = 0
  const transport = {
    async get(_wasm: Uint8Array, paramsBytes: Uint8Array) {
      calls.push(toHex(paramsBytes))
      const value = store.get(toHex(paramsBytes))
      return value === undefined ? null : enc.encode(value)
    },
    async subscribe(_wasm: Uint8Array, _params: Uint8Array, onNotify: () => void) {
      notify = onNotify
      store.set(toHex(encodeParams(params)), 'v2')
      return async () => {
        unsubscribed++
        notify = null
      }
    },
  }
  const seen: { status: string; root: string | null; source: string; generation: number; values: string[] }[] = []
  const handle = await openShardReconcile({
    transport,
    wasm: new Uint8Array([1]),
    params,
    decode: (bytes) => textDecoder(bytes),
    onState: (state) =>
      seen.push({
        status: state.status,
        root: state.root,
        source: state.source,
        generation: state.generation,
        values: state.records,
      }),
    retries: 0,
    timeoutMs: 200,
    pollIntervalMs: 100000,
  })
  assert.equal(handle.mode, 'subscribe')
  // initial GET v1, subscribe, gap GET v2
  assert.deepEqual(
    seen.map((s) => [s.status, s.values[0], s.source]),
    [
      ['verified', 'v1', 'initial'],
      ['verified', 'v2', 'gap'],
    ],
  )
  const g1 = handle.generation
  assert.equal(calls.length, 2)

  // Repeated notification without state change is deduped (still one gap GET).
  notify!()
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(seen.length, 2)
  assert.equal(calls.length, 3)

  // New state on notification triggers exactly one gap GET and callback.
  store.set(toHex(encodeParams(params)), 'v3')
  notify!()
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(seen.length, 3)
  assert.deepEqual([seen[2]!.values[0], seen[2]!.source], ['v3', 'notification'])
  assert.equal(calls.length, 4)

  assert.equal(handle.generation, g1)

  await handle.stop()
  assert.equal(unsubscribed, 1)
  assert.equal(handle.generation, g1 + 1)
  store.set(toHex(encodeParams(params)), 'v4')
  // Post-stop notification is ignored and reconcileNow returns null.
  assert.equal(await handle.reconcileNow(), null)
  assert.equal(seen.length, 3)
})

test('reconcile helper fences late results after stop and handles offline/error transitions', async () => {
  const params: Params = {
    kind: 3,
    worldId: world.worldId,
    epoch: 1,
    cx: 1,
    cz: 2,
    page: 0,
    layer: 0,
    owner: new Uint8Array(32).fill(2),
    writers: [new Uint8Array(32).fill(2)],
  }
  const enc = new TextEncoder()
  let mode: 'offline' | 'value' = 'offline'
  let value = 'v1'
  let release: ((v: Uint8Array | null) => void) | null = null
  let hang = false
  const transport = {
    async get(): Promise<Uint8Array | null> {
      if (hang)
        return new Promise<Uint8Array | null>((resolve) => {
          release = resolve
        })
      if (mode === 'offline') throw Error('offline')
      return enc.encode(value)
    },
  }
  const seen: { status: string; error?: string; source: string; values: string[] }[] = []
  const handle = await openShardReconcile({
    transport,
    wasm: new Uint8Array([2]),
    params,
    decode: (bytes) => textDecoder(bytes),
    onState: (state) =>
      seen.push({
        status: state.status,
        error: state.error,
        source: state.source,
        values: state.records,
      }),
    retries: 0,
    timeoutMs: 100,
    pollIntervalMs: 100000,
    maxPolls: 0,
  })
  assert.equal(handle.mode, 'poll')
  assert.equal(seen[0]!.status, 'offline')

  mode = 'value'
  value = 'bad'
  let state = await handle.reconcileNow()
  assert.equal(state!.status, 'error')
  assert.equal(seen[1]!.status, 'error')

  value = 'v2'
  state = await handle.reconcileNow()
  assert.equal(state!.status, 'verified')
  assert.deepEqual(seen[2]!.values, ['v2'])

  // Same root is deduped on onState but reconcileNow still returns the state.
  state = await handle.reconcileNow()
  assert.equal(state!.status, 'verified')
  assert.equal(seen.length, 3)

  // In-flight GET resolved after stop must not call onState with stale generation.
  hang = true
  const pending = handle.reconcileNow()
  await new Promise((r) => setTimeout(r, 2))
  const gen = handle.generation
  await handle.stop()
  assert.equal(handle.generation, gen + 1)
  release!(enc.encode('v3'))
  const late = await pending
  assert.ok(late)
  assert.equal(seen.length, 3)
})

test('reconcile polling fallback backs off and stops at maxPolls', async () => {
  const params: Params = {
    kind: 3,
    worldId: world.worldId,
    epoch: 1,
    cx: 3,
    cz: 4,
    page: 0,
    layer: 0,
    owner: new Uint8Array(32).fill(3),
    writers: [new Uint8Array(32).fill(3)],
  }
  const enc = new TextEncoder()
  let calls = 0
  let fail = true
  const transport = {
    async get() {
      calls++
      if (fail) {
        fail = false
        throw Error('offline')
      }
      return enc.encode('ready')
    },
    async subscribe() {
      throw Error('subscription unsupported')
    },
  }
  const seen: string[] = []
  const handle = await openShardReconcile({
    transport,
    wasm: new Uint8Array([3]),
    params,
    decode: (bytes) => textDecoder(bytes),
    onState: (state) => seen.push(state.status),
    retries: 0,
    timeoutMs: 100,
    pollIntervalMs: 2,
    maxPollIntervalMs: 8,
    maxPolls: 3,
  })
  assert.equal(handle.mode, 'poll')
  // initial offline, then polls: ready, ready, ready (maxPolls=3)
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(calls, 4)
  assert.deepEqual(seen, ['offline', 'verified'])
  await handle.stop()
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(calls, 4)
})

test('reconcile does not poll absent shards after not-found', async () => {
  const params: Params = {
    kind: 3,
    worldId: world.worldId,
    epoch: 1,
    cx: 5,
    cz: 6,
    page: 0,
    layer: 0,
    owner: new Uint8Array(32).fill(4),
    writers: [new Uint8Array(32).fill(4)],
  }
  let gets = 0
  let subscribes = 0
  const seen: string[] = []
  const handle = await openShardReconcile({
    transport: {
      async get() {
        gets++
        return null
      },
      async subscribe() {
        subscribes++
        throw Error('contract WASM not cached locally')
      },
    },
    wasm: new Uint8Array([4]),
    params,
    decode: (bytes) => textDecoder(bytes),
    onState: (state) => seen.push(state.status),
    retries: 0,
    timeoutMs: 100,
    pollIntervalMs: 2,
    maxPollIntervalMs: 8,
  })
  assert.equal(handle.mode, 'poll')
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(gets, 1)
  assert.equal(subscribes, 0)
  assert.deepEqual(seen, ['not-found'])
  await handle.stop()
})

import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  NodePatchReader,
  TERRAIN_LAYERS,
  WorldPatchWriter,
  WorldStreamer,
  codeHash,
  decodeEntityState,
  decodeTerrainState,
  encodeParams,
  encodeTerrainState,
  fromHex,
  newIdentity,
  openWorldCache,
  signTerrainRecord,
  toHex,
  type BaseChunk,
  type WorldConfig,
  type WorldGenerator,
} from '../../packages/world-storage/src/index.ts'
import {
  WorldEditController,
  WorldEditError,
  canWrite,
  createWorldEditController,
} from '../../packages/world-storage/src/editor.ts'

const terrainWasm = fs.readFileSync('artifacts/wasm/world-storage-terrain.wasm')
const entityWasm = fs.readFileSync('artifacts/wasm/world-storage-entities.wasm')

const world: WorldConfig = {
  worldId: new Uint8Array(32).fill(0x2a),
  epoch: 2,
  seed: fromHex('00112233445566778899aabbccddeeff'),
}

const u32 = (n: number) => {
  const b = new Uint8Array(4)
  new DataView(b.buffer).setUint32(0, n, true)
  return b
}
const u64 = (n: number) => {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true)
  return b
}
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** Minimal host emulation of the Freenet contract ABI backed by the real contract WASM. */
class ContractHost {
  private readonly exports: Record<string, (...args: any[]) => any>

  constructor(wasm: Uint8Array) {
    const module = new WebAssembly.Module(wasm)
    const instance = new WebAssembly.Instance(module, {
      freenet_contract_io: { __frnt__fill_buffer: () => 0 },
    })
    this.exports = instance.exports as Record<string, (...args: any[]) => any>
  }

  private putStream(payload: Uint8Array): bigint {
    const total = payload.length + 4
    const ptr = this.exports.__frnt__initiate_buffer(total) as bigint
    const memory = this.exports.memory.buffer as ArrayBuffer
    const view = new Uint8Array(memory)
    const dv = new DataView(memory)
    const p = Number(ptr)
    const start = Number(dv.getBigUint64(p, true))
    dv.setUint32(start, payload.length, true)
    view.set(payload, start + 4)
    const lastWritePtr = Number(dv.getBigUint64(p + 24, true))
    dv.setUint32(lastWritePtr, total, true)
    return ptr
  }

  private readResult(ptr: bigint): { kind: number; data: Uint8Array } {
    const memory = this.exports.memory.buffer as ArrayBuffer
    const view = new Uint8Array(memory)
    const dv = new DataView(memory)
    const p = Number(ptr)
    const dataPtr = Number(dv.getBigInt64(p, true))
    const kind = dv.getInt32(p + 8, true)
    const size = dv.getUint32(p + 12, true)
    return { kind, data: view.slice(dataPtr, dataPtr + size) }
  }

  validateState(params: Uint8Array, state: Uint8Array): void {
    const p = this.putStream(params)
    const s = this.putStream(state)
    const rel = this.putStream(new Uint8Array(8))
    const result = this.readResult(this.exports.validate_state(p, s, rel))
    const view = new DataView(result.data.buffer, result.data.byteOffset, result.data.byteLength)
    if (
      result.kind !== 0 ||
      result.data.length !== 8 ||
      view.getUint32(0, true) !== 0 ||
      view.getUint32(4, true) !== 0
    )
      throw Error('contract validate_state rejected state: ' + toHex(result.data))
  }

  updateState(params: Uint8Array, current: Uint8Array, delta: Uint8Array): Uint8Array {
    const updates = concat(u64(1), u32(1), u64(delta.length), delta)
    const p = this.putStream(params)
    const s = this.putStream(current)
    const u = this.putStream(updates)
    const result = this.readResult(this.exports.update_state(p, s, u))
    if (result.kind !== 2) throw Error('contract update_state failed: ' + toHex(result.data))
    const dv = new DataView(result.data.buffer, result.data.byteOffset, result.data.byteLength)
    if (dv.getUint32(0, true) !== 0) throw Error('contract update_state returned error')
    if (result.data[4] !== 1) throw Error('contract update_state returned no state')
    const len = Number(dv.getBigUint64(5, true))
    return result.data.slice(13, 13 + len)
  }
}

function makeEmulator(terrain: Uint8Array, entities: Uint8Array) {
  const hosts = new Map<string, ContractHost>([
    [toHex(codeHash(terrain)), new ContractHost(terrain)],
    [toHex(codeHash(entities)), new ContractHost(entities)],
  ])
  const states = new Map<string, Uint8Array>()
  const calls = { get: 0, put: 0, update: 0 }
  let writeFailure: string | null = null
  let getFailure: string | null = null
  const keyOf = (wasm: Uint8Array, params: Uint8Array) =>
    `${toHex(codeHash(wasm))}:${toHex(params)}`
  const node = {
    async get(wasm: Uint8Array, params: Uint8Array) {
      calls.get++
      if (getFailure) throw Error(getFailure)
      const value = states.get(keyOf(wasm, params))
      return value ? Uint8Array.from(value) : null
    },
    async put(wasm: Uint8Array, params: Uint8Array, state: Uint8Array) {
      calls.put++
      if (writeFailure) throw Error(writeFailure)
      const host = hosts.get(toHex(codeHash(wasm)))
      if (!host) throw Error('unknown contract wasm')
      host.validateState(params, state)
      states.set(keyOf(wasm, params), Uint8Array.from(state))
    },
    async update(wasm: Uint8Array, params: Uint8Array, delta: Uint8Array) {
      calls.update++
      if (writeFailure) throw Error(writeFailure)
      const host = hosts.get(toHex(codeHash(wasm)))
      if (!host) throw Error('unknown contract wasm')
      const key = keyOf(wasm, params)
      const current = states.get(key) ?? new Uint8Array()
      const next = host.updateState(params, current, delta)
      states.set(key, next)
    },
  }
  return {
    node,
    states,
    calls,
    keyOf,
    setWriteFailure(message: string | null) {
      writeFailure = message
    },
    setGetFailure(message: string | null) {
      getFailure = message
    },
  }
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

async function setup(options: { cache?: boolean; writerMaxRecords?: number } = {}) {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const emulator = makeEmulator(terrainWasm, entityWasm)
  const writer = new WorldPatchWriter({
    node: emulator.node,
    terrainWasm,
    entityWasm,
    world,
    owner: pk,
    writers: [pk],
    ...(options.writerMaxRecords !== undefined
      ? { maxRecordsPerShard: options.writerMaxRecords }
      : {}),
  })
  const reader = new NodePatchReader({
    node: emulator.node,
    terrainWasm,
    entityWasm,
    world,
    owner: pk,
    writers: [pk],
    retries: 0,
    timeoutMs: 100,
    maxEntityPages: 4,
  })
  const cache = options.cache ? await openWorldCache() : undefined
  const streamer = new WorldStreamer({
    generator: { chunk: (_world: WorldConfig, cx: number, cz: number) => makeBase(cx, cz) } as unknown as WorldGenerator,
    world,
    ...(cache ? { cache } : {}),
  })
  const storage = { reader, writer }
  const makeController = (overrides: Partial<Parameters<typeof createWorldEditController>[0]> = {}) =>
    createWorldEditController({
      storage,
      streamer,
      world,
      writers: [pk],
      signer: id,
      owner: pk,
      ...overrides,
    })
  const controller = makeController()
  return { id, pk, emulator, writer, reader, cache, streamer, storage, controller, makeController }
}

const throwsCode = (fn: () => unknown, code: string) =>
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof WorldEditError, `expected WorldEditError, got ${String(error)}`)
    assert.equal(error.code, code)
    return true
  })

const rejectsCode = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof WorldEditError, `expected WorldEditError, got ${String(error)}`)
    assert.equal(error.code, code)
    return true
  })

test('editor helpers validate signer authorization, owner/world/writers and bounds before mutation', async () => {
  const id = await newIdentity()
  const other = await newIdentity()
  const pk = fromHex(id.pk)
  assert.equal(canWrite([pk], id.pk), true)
  assert.equal(canWrite([pk], pk), true)
  assert.equal(canWrite([pk], other.pk), false)
  assert.equal(canWrite([], id.pk), false)
  assert.equal(canWrite([new Uint8Array(31)], id.pk), false)
  assert.equal(canWrite([pk], 'zz'), false)

  const emulator = makeEmulator(terrainWasm, entityWasm)
  const writer = new WorldPatchWriter({
    node: emulator.node,
    terrainWasm,
    entityWasm,
    world,
    owner: pk,
    writers: [pk],
  })
  const reader = new NodePatchReader({
    node: emulator.node,
    terrainWasm,
    entityWasm,
    world,
    owner: pk,
    writers: [pk],
    retries: 0,
    timeoutMs: 100,
    maxEntityPages: 4,
  })
  const streamer = new WorldStreamer({
    generator: { chunk: (_world: WorldConfig, cx: number, cz: number) => makeBase(cx, cz) } as unknown as WorldGenerator,
    world,
  })
  const base = { storage: { reader, writer }, streamer, world, writers: [pk], signer: id, owner: pk }

  throwsCode(() => createWorldEditController({ ...base, owner: new Uint8Array(31) }), 'INVALID_OWNER')
  throwsCode(
    () => createWorldEditController({ ...base, world: { ...world, worldId: new Uint8Array(31) } }),
    'INVALID_WORLD',
  )
  throwsCode(
    () => createWorldEditController({ ...base, world: { ...world, epoch: 0 } }),
    'INVALID_WORLD',
  )
  throwsCode(() => createWorldEditController({ ...base, writers: [] }), 'INVALID_WRITERS')
  throwsCode(
    () => createWorldEditController({ ...base, writers: [new Uint8Array(31)] }),
    'INVALID_WRITERS',
  )
  throwsCode(() => createWorldEditController({ ...base, writers: [pk, pk] }), 'INVALID_WRITERS')
  throwsCode(
    () => createWorldEditController({ ...base, signer: { pk: '00'.repeat(15), key: id.key } }),
    'INVALID_SIGNER',
  )
  throwsCode(
    () =>
      createWorldEditController({
        ...base,
        storage: { reader, writer: {} as never },
      }),
    'INVALID_STORAGE',
  )
  throwsCode(
    () => createWorldEditController({ ...base, streamer: {} as never }),
    'INVALID_STREAMER',
  )

  const controller = createWorldEditController(base)
  assert.ok(controller instanceof WorldEditController)
  assert.equal(controller.authorized, true)

  // Unauthorized signer is rejected before any remote read, mutation, or write.
  const unauthorized = createWorldEditController({ ...base, signer: other })
  assert.equal(unauthorized.authorized, false)
  await rejectsCode(unauthorized.editable(0, 0, TERRAIN_LAYERS.height, 0, 16), 'NOT_A_WRITER')
  await rejectsCode(
    unauthorized.editEntity({
      cx: 0,
      cz: 0,
      slot: 0,
      template: 5,
      entityId: new Uint8Array(16).fill(1),
      x: 1,
      y: 2,
      z: 3,
      state: 1,
    }),
    'NOT_A_WRITER',
  )
  assert.deepEqual(emulator.calls, { get: 0, put: 0, update: 0 })
  assert.equal(streamer.chunk(0, 0), undefined)

  // Terrain bounds/value checks.
  const cases: Array<[number, number, number, number | { lx: number; lz: number }, number]> = [
    [999999, 0, TERRAIN_LAYERS.height, 0, 16],
    [0, 0, 4, 0, 16],
    [0, 0, TERRAIN_LAYERS.height, -1, 16],
    [0, 0, TERRAIN_LAYERS.height, 1024, 16],
    [0, 0, TERRAIN_LAYERS.height, { lx: 32, lz: 0 }, 16],
    [0, 0, TERRAIN_LAYERS.height, { lx: 0, lz: -1 }, 16],
    [0, 0, TERRAIN_LAYERS.height, 0, -2049],
    [0, 0, TERRAIN_LAYERS.height, 0, 8193],
    [0, 0, TERRAIN_LAYERS.height, 0, 1.5],
    [0, 0, TERRAIN_LAYERS.material, 0, 7],
    [0, 0, TERRAIN_LAYERS.water, 0, 8193],
    [0, 0, TERRAIN_LAYERS.reset, 0, 1],
  ]
  for (const args of cases) await rejectsCode(controller.editable(...args), 'OUT_OF_RANGE')

  const entityBase = {
    cx: 0,
    cz: 0,
    page: 0,
    slot: 0,
    template: 5,
    entityId: new Uint8Array(16).fill(1),
    x: 1,
    y: 2,
    z: 3,
    state: 1 as const,
  }
  const entityCases = [
    { ...entityBase, cx: 999999 },
    { ...entityBase, page: 70000 },
    { ...entityBase, slot: 64 },
    { ...entityBase, template: 0 },
    { ...entityBase, template: 16 },
    { ...entityBase, state: 2 as never },
    { ...entityBase, scale: 0 },
    { ...entityBase, scale: 8193 },
    { ...entityBase, rot: 70000 },
    { ...entityBase, entityId: new Uint8Array(15) },
    { ...entityBase, x: (1048576 + 3) * 8 },
    { ...entityBase, y: (1048576 + 3) * 8 },
    { ...entityBase, z: 1.5 },
  ]
  for (const input of entityCases)
    await rejectsCode(controller.editEntity(input), 'OUT_OF_RANGE')

  assert.deepEqual(emulator.calls, { get: 0, put: 0, update: 0 })
  assert.equal(streamer.chunk(0, 0), undefined)

  // Remote read failure surfaces without local mutation or write.
  emulator.setGetFailure('Freenet disconnected')
  await rejectsCode(controller.editable(0, 0, TERRAIN_LAYERS.height, 0, 16), 'REMOTE_READ_FAILED')
  assert.equal(streamer.chunk(0, 0), undefined)
  assert.equal(emulator.calls.put, 0)
  assert.equal(emulator.calls.update, 0)
})

test('editable signs, applies, writes, increments revisions and resolves resets', async () => {
  const { id, pk, emulator, writer, reader, streamer, controller } = await setup()

  const first = await controller.editable(0, 0, TERRAIN_LAYERS.height, { lx: 5, lz: 3 }, 48)
  assert.equal(first.record.page, 0)
  assert.equal(first.record.cell, 3 * 32 + 5)
  assert.equal(first.record.revision, 1n)
  assert.equal(first.record.writer && toHex(first.record.writer), id.pk)
  assert.equal(first.result.status, 'created')
  assert.equal(streamer.resolved(0, 0)!.heights[3 * 33 + 5], 48)
  assert.equal(streamer.resolved(0, 0)!.heightOverrides.get(101), 48)
  assert.equal(streamer.resolved(0, 0)!.status, 'synced')
  assert.deepEqual(controller.pendingStatus(0, 0), {
    cx: 0,
    cz: 0,
    loaded: true,
    status: 'synced',
    pendingTerrain: 0,
    pendingEntities: 0,
  })

  const tParams = writer.terrainParams(0, 0, 0, TERRAIN_LAYERS.height)
  let remote = await reader.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)
  assert.equal(remote.status, 'verified')
  assert.equal(remote.records[0]!.value, 48)
  assert.equal(remote.records[0]!.revision, 1n)
  const stored1 = decodeTerrainState(
    emulator.states.get(emulator.keyOf(terrainWasm, encodeParams(tParams)))!,
  )
  assert.equal(stored1.length, 1)
  assert.equal(stored1[0]!.revision, 1n)

  // Same-cell update gets revision max+1 and wins remotely.
  const second = await controller.editable(0, 0, TERRAIN_LAYERS.height, 101, 64)
  assert.equal(second.record.revision, 2n)
  assert.equal(second.result.status, 'updated')
  assert.equal(streamer.resolved(0, 0)!.heights[3 * 33 + 5], 64)
  remote = await reader.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)
  assert.equal(remote.records[0]!.value, 64)
  assert.equal(remote.records[0]!.revision, 2n)

  // A higher remote revision for the shard is folded into the next record revision.
  const remoteHigher = await signTerrainRecord(
    {
      worldId: world.worldId,
      epoch: world.epoch,
      cx: 0,
      cz: 0,
      page: 0,
      layer: TERRAIN_LAYERS.height,
      cell: 7,
      value: 12,
      revision: 10n,
    },
    id,
  )
  const existing = decodeTerrainState(
    emulator.states.get(emulator.keyOf(terrainWasm, encodeParams(tParams)))!,
  )
  emulator.states.set(
    emulator.keyOf(terrainWasm, encodeParams(tParams)),
    encodeTerrainState([...existing, remoteHigher]),
  )
  const third = await controller.editable(0, 0, TERRAIN_LAYERS.height, 9, 20)
  assert.equal(third.record.revision, 11n)
  assert.equal(third.result.status, 'updated')
  assert.equal(streamer.resolved(0, 0)!.heightOverrides.get(7), 12)
  assert.equal(streamer.resolved(0, 0)!.heightOverrides.get(9), 20)
  remote = await reader.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)
  assert.equal(remote.records.length, 3)

  // Reset marker on the same cell outranks earlier layer records and reverts to base.
  const reset = await controller.editable(0, 0, TERRAIN_LAYERS.reset, { lx: 5, lz: 3 }, 0)
  assert.equal(reset.record.revision, 12n)
  assert.equal(reset.result.status, 'created')
  const resolved = streamer.resolved(0, 0)!
  assert.equal(resolved.heights[3 * 33 + 5], 0)
  assert.equal(resolved.heightOverrides.has(101), false)
  assert.equal(resolved.status, 'synced')
  assert.equal(controller.pendingStatus(0, 0).pendingTerrain, 0)
})

test('editEntity places and removes entities with page/slot mapping and revision increments', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const emulator = makeEmulator(terrainWasm, entityWasm)
  const writer = new WorldPatchWriter({
    node: emulator.node,
    terrainWasm,
    entityWasm,
    world,
    owner: pk,
    writers: [pk],
  })
  const reader = new NodePatchReader({
    node: emulator.node,
    terrainWasm,
    entityWasm,
    world,
    owner: pk,
    writers: [pk],
    retries: 0,
    timeoutMs: 100,
    maxEntityPages: 4,
  })
  const baseId = 'aa'.repeat(16)
  const streamer = new WorldStreamer({
    generator: {
      chunk: (_world: WorldConfig, cx: number, cz: number) =>
        makeBase(cx, cz, [
          { id: baseId, template: 5, x: 4, y: 0, z: 4, rot: 0, scale: 1024 },
        ]),
    } as unknown as WorldGenerator,
    world,
  })
  const controller = createWorldEditController({
    storage: { reader, writer },
    streamer,
    world,
    writers: [pk],
    signer: id,
  })

  const placedId = new Uint8Array(16).fill(0xbb)
  const placed = await controller.editEntity({
    cx: 0,
    cz: 0,
    page: 0,
    slot: 1,
    template: 5,
    entityId: placedId,
    x: 40,
    y: 48,
    z: 24,
    rot: 0,
    scale: 1024,
    state: 1,
  })
  assert.equal(placed.record.page, 0)
  assert.equal(placed.record.slot, 1)
  assert.equal(placed.record.revision, 1n)
  assert.equal(placed.record.state, 1)
  assert.equal(placed.result.status, 'created')
  let resolved = streamer.resolved(0, 0)!
  assert.deepEqual(
    resolved.entities.map((e) => e.id),
    [baseId, toHex(placedId)].sort(),
  )
  assert.equal(streamer.pendingRecords(0, 0).entities.length, 0)
  assert.equal(streamer.chunk(0, 0)!.status, 'synced')

  let page0 = await reader.readEntity(0, 0, 0)
  assert.equal(page0.status, 'verified')
  assert.equal(page0.records[0]!.slot, 1)
  assert.equal(page0.records[0]!.state, 1)

  // Page is an independent shard; slot stays 0..63 within the page.
  const pageOneId = new Uint8Array(16).fill(0xcc)
  const pageOne = await controller.editEntity({
    cx: 0,
    cz: 0,
    page: 1,
    slot: 2,
    template: 2,
    entityId: pageOneId,
    x: -8,
    y: 0,
    z: 8,
    state: 1,
  })
  assert.equal(pageOne.record.page, 1)
  assert.equal(pageOne.record.slot, 2)
  assert.equal(pageOne.record.revision, 2n)
  assert.equal(pageOne.result.status, 'created')
  const page1 = await reader.readEntity(0, 0, 1)
  assert.equal(page1.status, 'verified')
  assert.equal(page1.records[0]!.slot, 2)
  resolved = streamer.resolved(0, 0)!
  assert.ok(resolved.entities.some((e) => e.id === toHex(pageOneId)))

  // Removal hides a generated base entity by stable ID.
  const removed = await controller.editEntity({
    cx: 0,
    cz: 0,
    page: 0,
    slot: 3,
    template: 5,
    entityId: fromHex(baseId),
    x: 4,
    y: 0,
    z: 4,
    state: 0,
  })
  assert.equal(removed.record.revision, 3n)
  assert.equal(removed.record.state, 0)
  assert.equal(removed.result.status, 'updated')
  resolved = streamer.resolved(0, 0)!
  assert.ok(resolved.removedEntities.includes(baseId))
  assert.equal(resolved.entities.some((e) => e.id === baseId), false)
  page0 = await reader.readEntity(0, 0, 0)
  assert.deepEqual(
    page0.records.map((r) => [r.slot, r.state]),
    [
      [1, 1],
      [3, 0],
    ],
  )
  const stored = decodeEntityState(
    emulator.states.get(
      emulator.keyOf(entityWasm, encodeParams(writer.entityParams(0, 0, 0))),
    )!,
  )
  assert.equal(stored.length, 2)
  assert.equal(controller.pendingStatus(0, 0).status, 'synced')
})

test('failed writes leave pending records visible and retryPending settles them', async () => {
  const { emulator, reader, cache, streamer, controller } = await setup({ cache: true })

  emulator.setWriteFailure('node offline')
  await assert.rejects(
    () => controller.editable(0, 0, TERRAIN_LAYERS.height, { lx: 1, lz: 1 }, 30),
    (error: unknown) =>
      error instanceof WorldEditError &&
      error.code === 'WRITE_FAILED' &&
      /node offline/.test(error.message),
  )
  assert.deepEqual(controller.pendingStatus(0, 0), {
    cx: 0,
    cz: 0,
    loaded: true,
    status: 'pending',
    pendingTerrain: 1,
    pendingEntities: 0,
  })
  assert.equal(streamer.resolved(0, 0)!.heightOverrides.get(33), 30)
  assert.equal(streamer.resolved(0, 0)!.status, 'pending')
  assert.equal(streamer.pendingRecords(0, 0).terrain.length, 1)
  assert.equal((await reader.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)).status, 'not-found')
  assert.equal((await cache!.listPending()).length, 1)

  emulator.setWriteFailure(null)
  const retried = await controller.retryPending(0, 0)
  assert.equal(retried.terrain.length, 1)
  assert.equal(retried.terrain[0]!.status, 'created')
  assert.equal(controller.pendingStatus(0, 0).pendingTerrain, 0)
  assert.equal(controller.pendingStatus(0, 0).status, 'synced')
  assert.equal((await cache!.listPending()).length, 0)
  const remote = await reader.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)
  assert.equal(remote.status, 'verified')
  assert.equal(remote.records[0]!.value, 30)

  // Entity write failure follows the same pending/retry path.
  emulator.setWriteFailure('entity node offline')
  await assert.rejects(
    () =>
      controller.editEntity({
        cx: 0,
        cz: 0,
        slot: 0,
        template: 5,
        entityId: new Uint8Array(16).fill(9),
        x: 1,
        y: 2,
        z: 3,
        state: 1,
      }),
    (error: unknown) => error instanceof WorldEditError && error.code === 'WRITE_FAILED',
  )
  assert.equal(controller.pendingStatus(0, 0).status, 'pending')
  assert.equal(controller.pendingStatus(0, 0).pendingEntities, 1)
  emulator.setWriteFailure(null)
  const entityRetry = await controller.retryPending(0, 0)
  assert.equal(entityRetry.entities.length, 1)
  assert.equal(entityRetry.entities[0]!.status, 'created')
  assert.equal(controller.pendingStatus(0, 0).status, 'synced')
  assert.equal((await reader.readEntity(0, 0, 0)).records[0]!.slot, 0)
})

test('editor serializes concurrent edits and enforces per-shard record caps', async () => {
  const { emulator, reader, writer, streamer, controller, makeController } = await setup()

  const [first, second] = await Promise.all([
    controller.editable(0, 0, TERRAIN_LAYERS.height, { lx: 0, lz: 0 }, 10),
    controller.editable(0, 0, TERRAIN_LAYERS.height, { lx: 1, lz: 0 }, 20),
  ])
  assert.equal(first.record.revision, 1n)
  assert.equal(second.record.revision, 2n)
  assert.equal(first.result.status, 'created')
  assert.equal(second.result.status, 'updated')
  const remote = await reader.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)
  assert.deepEqual(
    remote.records.map((r) => [r.cell, r.value, r.revision]),
    [
      [0, 10, 1n],
      [1, 20, 2n],
    ],
  )
  const resolved = streamer.resolved(0, 0)!
  assert.equal(resolved.heightOverrides.get(0), 10)
  assert.equal(resolved.heightOverrides.get(1), 20)

  // Two failed edits leave two pending records in the same shard.
  emulator.setWriteFailure('offline')
  await rejectsCode(
    controller.editable(0, 0, TERRAIN_LAYERS.height, { lx: 2, lz: 0 }, 30),
    'WRITE_FAILED',
  )
  await rejectsCode(
    controller.editable(0, 0, TERRAIN_LAYERS.height, { lx: 3, lz: 0 }, 40),
    'WRITE_FAILED',
  )
  assert.equal(controller.pendingStatus(0, 0).pendingTerrain, 2)
  emulator.setWriteFailure(null)

  const capped = makeController({ maxRecords: 1 })
  await rejectsCode(capped.retryPending(0, 0), 'TOO_MANY_RECORDS')
  assert.equal(controller.pendingStatus(0, 0).pendingTerrain, 2)
  assert.equal((await reader.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)).records.length, 2)

  const retried = await controller.retryPending(0, 0)
  assert.equal(retried.terrain.length, 1)
  assert.equal(controller.pendingStatus(0, 0).pendingTerrain, 0)
  const finalRemote = await reader.readTerrain(0, 0, 0, TERRAIN_LAYERS.height)
  assert.equal(finalRemote.records.length, 4)

  // Writer per-shard cap also rejects retry batches and preserves pending.
  const strict = await setup({ writerMaxRecords: 1 })
  strict.emulator.setWriteFailure('offline')
  await rejectsCode(
    strict.controller.editable(0, 0, TERRAIN_LAYERS.height, 0, 1),
    'WRITE_FAILED',
  )
  await rejectsCode(
    strict.controller.editable(0, 0, TERRAIN_LAYERS.height, 1, 2),
    'WRITE_FAILED',
  )
  strict.emulator.setWriteFailure(null)
  await assert.rejects(
    () => strict.controller.retryPending(0, 0),
    (error: unknown) =>
      error instanceof WorldEditError &&
      error.code === 'WRITE_FAILED' &&
      /record cap/.test(error.message),
  )
  assert.equal(strict.controller.pendingStatus(0, 0).pendingTerrain, 2)
  void writer
})

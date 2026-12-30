import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  NodePatchReader,
  TERRAIN_LAYERS,
  WorldPatchWriter,
  codeHash,
  decodeEntityState,
  decodeTerrainState,
  encodeEntityState,
  encodeParams,
  encodeTerrainState,
  fromHex,
  newIdentity,
  openBrowserWorldStorage,
  signEntityRecord,
  signTerrainRecord,
  toHex,
  type EntityRecord,
  type TerrainRecord,
  type WorldConfig,
  type WorldStorageNodeLike,
} from '../../packages/world-storage/src/index.ts'

const terrainWasm = fs.readFileSync('artifacts/wasm/world-storage-terrain.wasm')
const entityWasm = fs.readFileSync('artifacts/wasm/world-storage-entities.wasm')

const world: WorldConfig = {
  worldId: new Uint8Array(32).fill(0x2a),
  epoch: 1,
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

function makeContractEmulatorNode(terrain: Uint8Array, entities: Uint8Array) {
  const hosts = new Map<string, ContractHost>([
    [toHex(codeHash(terrain)), new ContractHost(terrain)],
    [toHex(codeHash(entities)), new ContractHost(entities)],
  ])
  const states = new Map<string, Uint8Array>()
  const calls = { get: 0, put: 0, update: 0 }
  const keyOf = (wasm: Uint8Array, params: Uint8Array) =>
    `${toHex(codeHash(wasm))}:${toHex(params)}`
  const node: WorldStorageNodeLike = {
    async get(wasm, params) {
      calls.get++
      const value = states.get(keyOf(wasm, params))
      return value ? Uint8Array.from(value) : null
    },
    async put(wasm, params, state) {
      calls.put++
      const host = hosts.get(toHex(codeHash(wasm)))
      if (!host) throw Error('unknown contract wasm')
      host.validateState(params, state)
      states.set(keyOf(wasm, params), Uint8Array.from(state))
    },
    async update(wasm, params, delta) {
      calls.update++
      const host = hosts.get(toHex(codeHash(wasm)))
      if (!host) throw Error('unknown contract wasm')
      const key = keyOf(wasm, params)
      const current = states.get(key) ?? new Uint8Array()
      const next = host.updateState(params, current, delta)
      states.set(key, next)
    },
  }
  return { node, states, calls, keyOf }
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
  revision: bigint,
): Promise<EntityRecord> {
  return signEntityRecord(
    {
      worldId: world.worldId,
      epoch: world.epoch,
      cx,
      cz,
      page,
      slot,
      template: 5,
      entityId,
      x: 4,
      y: 8,
      z: 12,
      rot: 0,
      scale: 1024,
      state: 1,
      assetHash: new Uint8Array(32),
      revision,
    },
    id,
  )
}

test('bounded writer round-trips terrain/entity shards through real contract WASM validate/update', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const emulator = makeContractEmulatorNode(terrainWasm, entityWasm)
  const owner = pk
  const writers = [pk]
  const writer = new WorldPatchWriter({
    node: emulator.node,
    terrainWasm,
    entityWasm,
    world,
    owner,
    writers,
  })

  const t1 = await terrainRecord(id, 0, 0, 0, TERRAIN_LAYERS.height, 7, 24, 1n)
  let res = await writer.writeTerrain([t1])
  assert.equal(res.length, 1)
  assert.equal(res[0]!.status, 'created')
  assert.equal(emulator.calls.put, 1)
  assert.equal(emulator.calls.update, 0)
  const tParams = writer.terrainParams(0, 0, 0, TERRAIN_LAYERS.height)
  const stored = emulator.states.get(
    emulator.keyOf(terrainWasm, encodeParams(tParams)),
  )!
  assert.equal(decodeTerrainState(stored)[0]!.value, 24)

  // Idempotent re-write performs no network write.
  res = await writer.writeTerrain([t1])
  assert.equal(res[0]!.status, 'synced')
  assert.equal(emulator.calls.put, 1)
  assert.equal(emulator.calls.update, 0)

  // Newer revision updates through the contract update_state export.
  const t2 = await terrainRecord(id, 0, 0, 0, TERRAIN_LAYERS.height, 7, 32, 2n)
  res = await writer.writeTerrain([t2])
  assert.equal(res[0]!.status, 'updated')
  assert.equal(emulator.calls.update, 1)
  assert.equal(
    decodeTerrainState(
      emulator.states.get(emulator.keyOf(terrainWasm, encodeParams(tParams)))!,
    )[0]!.value,
    32,
  )
  // Older revision must not overwrite newer remote state and causes no write.
  res = await writer.writeTerrain([t1])
  assert.equal(res[0]!.status, 'synced')
  assert.equal(emulator.calls.update, 1)
  assert.equal(emulator.calls.put, 1)

  // Tampered local record rejected before any node access.
  const tampered = { ...t2, value: 99 }
  const getsBefore = emulator.calls.get
  await assert.rejects(() => writer.writeTerrain([tampered]), /signature/i)
  assert.equal(emulator.calls.get, getsBefore)

  // Direct contract validation rejects tampered state too (emulator is real WASM).
  const host = new ContractHost(terrainWasm)
  assert.throws(
    () =>
      host.validateState(
        encodeParams(tParams),
        encodeTerrainState([{ ...t2, value: 99 }]),
      ),
    /contract validate_state rejected/,
  )

  // Per-shard record cap is enforced before writes.
  const capped = new WorldPatchWriter({
    node: emulator.node,
    terrainWasm,
    entityWasm,
    world,
    owner,
    writers,
    maxRecordsPerShard: 2,
  })
  const many = await Promise.all([
    terrainRecord(id, 1, 0, 0, TERRAIN_LAYERS.height, 0, 1, 1n),
    terrainRecord(id, 1, 0, 0, TERRAIN_LAYERS.height, 1, 1, 1n),
    terrainRecord(id, 1, 0, 0, TERRAIN_LAYERS.height, 2, 1, 1n),
  ])
  await assert.rejects(() => capped.writeTerrain(many), /record cap/)

  // Entity shard round-trip uses the entities contract WASM.
  const e1 = await entityRecord(id, 0, 0, 0, 1, new Uint8Array(16).fill(3), 1n)
  const entityRes = await writer.writeEntity([e1])
  assert.equal(entityRes[0]!.status, 'created')
  const eParams = writer.entityParams(0, 0, 0)
  assert.equal(
    decodeEntityState(
      emulator.states.get(emulator.keyOf(entityWasm, encodeParams(eParams)))!,
    )[0]!.slot,
    1,
  )
  const e2 = await entityRecord(id, 0, 0, 0, 1, new Uint8Array(16).fill(3), 2n)
  const entityUpdated = await writer.writeEntity([e2])
  assert.equal(entityUpdated[0]!.status, 'updated')
  assert.equal(
    decodeEntityState(
      emulator.states.get(emulator.keyOf(entityWasm, encodeParams(eParams)))!,
    )[0]!.revision,
    2n,
  )
})

test('browser storage watches shards with GET->subscribe->gap GET and verified updates', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const params = {
    kind: 3 as const,
    worldId: world.worldId,
    epoch: world.epoch,
    cx: 0,
    cz: 0,
    page: 0,
    layer: 0,
    owner: pk,
    writers: [pk],
  }
  const paramHex = toHex(encodeParams(params))
  const rev1 = await terrainRecord(id, 0, 0, 0, 0, 0, 24, 1n)
  const rev2 = await terrainRecord(id, 0, 0, 0, 0, 0, 32, 2n)
  const rev3 = await terrainRecord(id, 0, 0, 0, 0, 0, 48, 3n)
  const store = new Map<string, Uint8Array>([[paramHex, encodeTerrainState([rev1])]])
  const listeners = new Map<string, () => void>()
  let targetSubscribed = false
  let subCalls = 0
  const fakeNode: WorldStorageNodeLike = {
    async get(_wasm, paramsBytes) {
      const key = toHex(paramsBytes)
      const value = store.get(key)
      return value ? Uint8Array.from(value) : null
    },
    async put() {
      throw Error('unexpected put')
    },
    async update() {
      throw Error('unexpected update')
    },
    async subscribe(_wasm, paramsBytes, onNotify) {
      subCalls++
      const key = toHex(paramsBytes)
      listeners.set(key, onNotify)
      // Mutate once on subscribe so the gap GET after subscribe observes a newer root.
      if (key === paramHex && !targetSubscribed) {
        targetSubscribed = true
        store.set(paramHex, encodeTerrainState([rev2]))
      }
      return async () => {
        listeners.delete(key)
      }
    },
  }
  const statuses: Array<{ mode: string; terrain: string; features: string }> = []
  const storage = await openBrowserWorldStorage({
    node: fakeNode,
    ownsNode: false,
    terrainWasm,
    entityWasm,
    world,
    owner: pk,
    writers: [pk],
    retries: 0,
    timeoutMs: 100,
    pollIntervalMs: 100000,
    maxPollIntervalMs: 100000,
    maxWatchedChunks: 2,
    maxEntityPages: 1,
    onStatus: (status) =>
      statuses.push({
        mode: status.mode,
        terrain: status.terrain,
        features: `${status.terrain}/${status.entities}`,
      }),
  })
  try {
    const updates: Array<{ value: number; source: string; page: number; layer?: number }> = []
    const handle = storage.watchChunk(0, 0, (update) => {
      if (update.kind === 'terrain' && update.page === 0 && update.layer === 0) {
        const rec = update.records[0] as TerrainRecord | undefined
        updates.push({
          value: rec?.value ?? -1,
          source: update.source,
          page: update.page,
          layer: update.layer,
        })
      }
    })
    const waitFor = async (predicate: () => boolean, label: string) => {
      const deadline = Date.now() + 2000
      while (!predicate()) {
        if (Date.now() > deadline) throw Error('timed out waiting for ' + label)
        await new Promise((r) => setTimeout(r, 5))
      }
    }
    await waitFor(() => updates.some((u) => u.value === 32), 'gap GET update')
    const values = updates.map((u) => `${u.source}:${u.value}`)
    assert.ok(values.includes('initial:24'), 'initial verified GET: ' + values.join(','))
    assert.ok(values.includes('gap:32'), 'gap GET after subscribe: ' + values.join(','))
    assert.ok(targetSubscribed && subCalls === 1, `absent shards must not subscribe (subs=${subCalls})`)
    assert.equal(storage.status.terrain, 'verified')
    assert.equal(storage.status.mode, 'active')

    // Notification triggers one reconcile GET and delivers the verified root.
    store.set(paramHex, encodeTerrainState([rev3]))
    listeners.get(paramHex)!()
    await waitFor(() => updates.some((u) => u.value === 48), 'notification update')
    assert.ok(
      updates.some((u) => u.value === 48 && u.source === 'notification'),
      'notification source',
    )

    // Bounded watched chunk count (oldest evicted when exceeding max).
    const secondHandle = storage.watchChunk(1, 0, () => {})
    storage.watchChunk(2, 0, () => {})
    assert.equal(storage.status.watchedChunks, 2)
    await secondHandle.close()
    assert.equal(storage.status.watchedChunks, 1)
    await handle.close()
    await storage.close()
    assert.equal(storage.status.mode, 'closed')
  } finally {
    await storage.close()
  }
  assert.ok(statuses.length > 0)
  assert.equal(
    statuses.some((s) => s.mode === 'degraded' || s.terrain === 'error'),
    false,
  )
})

test('browser storage gates watched shard opens under node queue limits', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const maxInFlight = 2
  const maxQueue = 2
  let active = 0
  let gets = 0
  let subs = 0
  const waiters: Array<() => void> = []
  const limited = async <T>(fn: () => T): Promise<T> => {
    if (active >= maxInFlight) {
      if (waiters.length >= maxQueue) throw Error('Freenet request queue full')
      await new Promise<void>((resolve) => waiters.push(resolve))
    } else active++
    try {
      await new Promise((r) => setTimeout(r, 2))
      return fn()
    } finally {
      const next = waiters.shift()
      if (next) next()
      else active--
    }
  }
  const fakeNode: WorldStorageNodeLike = {
    async get() {
      gets++
      return limited(() => null)
    },
    async put() {
      throw Error('unexpected put')
    },
    async update() {
      throw Error('unexpected update')
    },
    async subscribe() {
      subs++
      await limited(() => undefined)
      return async () => {}
    },
  }
  const statuses: Array<{ mode: string; terrain: string; error?: string }> = []
  const storage = await openBrowserWorldStorage({
    node: fakeNode,
    ownsNode: false,
    terrainWasm,
    entityWasm,
    world,
    owner: pk,
    writers: [pk],
    retries: 0,
    timeoutMs: 100,
    pollIntervalMs: 100000,
    maxPollIntervalMs: 100000,
    maxInFlight,
    maxQueue,
    maxEntityPages: 1,
    onStatus: (status) =>
      statuses.push({
        mode: status.mode,
        terrain: status.terrain,
        ...(status.lastError ? { error: status.lastError } : {}),
      }),
  })
  try {
    // A stopped watch must not keep opening queued shards (only the at most
    // maxInFlight in-flight opens, each GET + gap GET, may finish).
    const closedHandle = storage.watchChunk(9, 9, () => {})
    await closedHandle.close()
    await new Promise((r) => setTimeout(r, 20))
    assert.ok(gets <= maxInFlight * 2, `gets=${gets}`)
    assert.ok(subs <= maxInFlight, `subs=${subs}`)

    storage.watchChunk(0, 0, () => {})
    storage.watchChunk(1, 0, () => {})
    const deadline = Date.now() + 5000
    while (gets < 2 * 17) {
      if (Date.now() > deadline) throw Error(`timed out: gets=${gets} subs=${subs}`)
      await new Promise((r) => setTimeout(r, 5))
    }
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(subs, 0, 'absent shards must not subscribe')
    assert.equal(storage.status.mode, 'active')
    assert.equal(
      statuses.some((s) => s.mode === 'degraded' || s.terrain === 'error' || s.error),
      false,
    )
  } finally {
    await storage.close()
  }
})

test('NodePatchReader rejects tampered bytes from an injected transport', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const params = {
    kind: 3 as const,
    worldId: world.worldId,
    epoch: world.epoch,
    cx: 1,
    cz: 2,
    page: 0,
    layer: 0,
    owner: pk,
    writers: [pk],
  }
  const record = await terrainRecord(id, 1, 2, 0, 0, 1, 16, 1n)
  const tampered = encodeTerrainState([{ ...record, value: 17 }])
  const terrainParamsHex = toHex(encodeParams(params))
  const node: WorldStorageNodeLike = {
    async get(_wasm, paramsBytes) {
      return toHex(paramsBytes) === terrainParamsHex ? tampered : null
    },
    async put() {},
    async update() {},
  }
  const storage = await openBrowserWorldStorage({
    node,
    ownsNode: false,
    terrainWasm,
    entityWasm,
    world,
    owner: pk,
    writers: [pk],
    retries: 0,
    timeoutMs: 100,
  })
  try {
    const reader = storage.reader as NodePatchReader
    await assert.rejects(
      () => reader.readTerrain(1, 2, 0, 0),
      (error: unknown) => error instanceof Error && error.name === 'PatchReadError',
    )
    const entityPage = await storage.readEntity(1, 2, 0)
    assert.equal(entityPage.status, 'not-found')
  } finally {
    await storage.close()
  }
})

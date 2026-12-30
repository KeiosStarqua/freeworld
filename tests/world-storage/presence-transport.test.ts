import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  PresenceContractTransport,
  PresenceTransportError,
  codeHash,
  contractKeyBase58,
  encodePresenceParams,
  parsePresenceRegionKey,
  presenceContractKey,
  toHex,
  type WorldStorageNodeLike,
} from '../../packages/world-storage/src/index.ts'
import {
  regionKeyFor,
  signRegionalHereSample,
} from '../../packages/world-client/src/sync/regionalPresence.ts'
import { testIdentities } from '../fixtures/identity.ts'

const presenceWasm = new Uint8Array(fs.readFileSync('artifacts/wasm/world-presence.wasm'))
const WORLD = 'ab'.repeat(8)
const EPOCH = 7
const REALM = 'haven'
const DOMAIN = `freeworld/v1/ws1-${WORLD}-e${EPOCH}`
const encoder = new TextEncoder()
const decoder = new TextDecoder()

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

/** Minimal host emulation of the Freenet contract ABI backed by the real presence WASM. */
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
    ) {
      throw Error('contract validate_state rejected state: ' + toHex(result.data))
    }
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

function emulatedNode(wasm: Uint8Array) {
  const host = new ContractHost(wasm)
  const states = new Map<string, Uint8Array>()
  const listeners = new Map<string, Set<() => void>>()
  const calls = { get: 0, put: 0, update: 0, subscribe: 0, unsubscribe: 0 }
  const keyOf = (params: Uint8Array) => toHex(codeHash(wasm)) + ':' + toHex(params)
  const notify = (key: string) => {
    for (const listener of [...(listeners.get(key) ?? [])]) {
      try {
        listener()
      } catch {}
    }
  }
  const node: WorldStorageNodeLike & {
    states: Map<string, Uint8Array>
    calls: typeof calls
    keyOf(params: Uint8Array): string
    emitNotify(params: Uint8Array): void
  } = {
    states,
    calls,
    keyOf,
    emitNotify(params: Uint8Array) {
      notify(keyOf(params))
    },
    async get(_wasm, params) {
      calls.get++
      const state = states.get(keyOf(params))
      return state ? Uint8Array.from(state) : null
    },
    async put(_wasm, params, state) {
      calls.put++
      host.validateState(params, state)
      const key = keyOf(params)
      states.set(key, Uint8Array.from(state))
      notify(key)
    },
    async update(_wasm, params, delta) {
      calls.update++
      const key = keyOf(params)
      const current = states.get(key)
      if (!current) throw Error('contract not found')
      const next = host.updateState(params, current, delta)
      states.set(key, next)
      notify(key)
    },
    async subscribe(_wasm, params, onNotify) {
      calls.subscribe++
      const key = keyOf(params)
      let set = listeners.get(key)
      if (!set) {
        set = new Set()
        listeners.set(key, set)
      }
      set.add(onNotify)
      return async () => {
        calls.unsubscribe++
        const current = listeners.get(key)
        if (!current) return
        current.delete(onNotify)
        if (!current.size) listeners.delete(key)
      }
    },
  }
  return {
    node,
    host,
    states,
    calls,
    keyOf,
    emitNotify: (params: Uint8Array) => notify(keyOf(params)),
  }
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 2000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw Error('timed out waiting for ' + label)
}

function regionKey(rx: number, rz: number): string {
  return regionKeyFor(WORLD, EPOCH, REALM, rx, rz)
}

async function signed(
  identity: Awaited<ReturnType<typeof testIdentities>>[number],
  seq: number,
  x: number,
  z: number,
  yaw = 0,
) {
  return (
    await signRegionalHereSample(identity, {
      domain: DOMAIN,
      realm: REALM,
      seq,
      x,
      z,
      yaw,
    })
  ).packet
}

test('params/key codec parity with the real contract WASM', async () => {
  const params = encodePresenceParams({
    worldIdPrefix16: WORLD,
    epoch: EPOCH,
    realm: REALM,
    rx: -3,
    rz: 12,
  })
  assert.equal(params.length, 26 + REALM.length)
  assert.deepEqual(Array.from(params.slice(0, 5)), [0x46, 0x57, 0x50, 0x52, 0x31])
  assert.deepEqual(Array.from(params.slice(5, 13)), Array.from({ length: 8 }, () => 0xab))
  const dv = new DataView(params.buffer, params.byteOffset, params.byteLength)
  assert.equal(dv.getUint32(13, false), EPOCH)
  assert.equal(dv.getInt32(17, false), -3)
  assert.equal(dv.getInt32(21, false), 12)
  assert.equal(params[25], REALM.length)
  assert.equal(decoder.decode(params.slice(26)), REALM)
  assert.equal(presenceContractKey(presenceWasm, params), contractKeyBase58(codeHash(presenceWasm), params))

  const host = new ContractHost(presenceWasm)
  const genesis = encoder.encode('{"events":[]}')
  host.validateState(params, genesis)
  const [alice] = await testIdentities('presence/codec', 1)
  const packet = await signed(alice, 1_800_000_000_000, 100, -200, 359)
  const next = host.updateState(params, genesis, encoder.encode(JSON.stringify([packet])))
  const parsed = JSON.parse(decoder.decode(next))
  assert.equal(parsed.events.length, 1)
  assert.equal(parsed.events[0].m, packet.m)
  host.validateState(params, next)

  const otherRealm = encodePresenceParams({
    worldIdPrefix16: WORLD,
    epoch: EPOCH,
    realm: 'other',
    rx: -3,
    rz: 12,
  })
  assert.throws(() => host.updateState(otherRealm, genesis, encoder.encode(JSON.stringify([packet]))))
  const otherRegion = encodePresenceParams({
    worldIdPrefix16: WORLD,
    epoch: EPOCH,
    realm: REALM,
    rx: 0,
    rz: 0,
  })
  assert.notEqual(presenceContractKey(presenceWasm, params), presenceContractKey(presenceWasm, otherRegion))
})

test('encode params and region keys reject invalid input', () => {
  assert.throws(() => encodePresenceParams({ worldIdPrefix16: 'zz'.repeat(8), epoch: 0, realm: 'haven', rx: 0, rz: 0 }))
  assert.throws(() => encodePresenceParams({ worldIdPrefix16: WORLD, epoch: -1, realm: 'haven', rx: 0, rz: 0 }))
  assert.throws(() => encodePresenceParams({ worldIdPrefix16: WORLD, epoch: 2 ** 32, realm: 'haven', rx: 0, rz: 0 }))
  assert.throws(() => encodePresenceParams({ worldIdPrefix16: WORLD, epoch: 0, realm: 'Haven', rx: 0, rz: 0 }))
  assert.throws(() => encodePresenceParams({ worldIdPrefix16: WORLD, epoch: 0, realm: 'haven', rx: 1_048_577, rz: 0 }))
  assert.throws(() => encodePresenceParams({ worldIdPrefix16: WORLD, epoch: 0, realm: 'haven', rx: 0, rz: -1_048_577 }))
  const parsed = parsePresenceRegionKey(regionKey(2, -5))
  assert.deepEqual(parsed, { worldIdPrefix16: WORLD, epoch: EPOCH, realm: REALM, rx: 2, rz: -5 })
  for (const bad of [
    'freeworld/v1/region',
    'freeworld/v1/archipelago/abc/e7/haven/0,0',
    'freeworld/v1/region/zzzz/e7/haven/0,0',
    'freeworld/v1/region/' + 'ab'.repeat(16) + '/e4294967296/haven/0,0',
    'freeworld/v1/region/' + 'ab'.repeat(16) + '/e7/Haven/0,0',
    'freeworld/v1/region/' + 'ab'.repeat(16) + '/e7/haven/1048577,0',
    'freeworld/v1/region/' + 'ab'.repeat(16) + '/e7/haven/0',
    'freeworld/v1/region/' + 'ab'.repeat(16) + '/e7/haven/-0,0',
  ]) {
    assert.throws(() => parsePresenceRegionKey(bad), (e: unknown) => e instanceof PresenceTransportError)
  }
})

test('publish creates with put then updates with delta; put race refetches and updates', async () => {
  const { node, calls, states, keyOf } = emulatedNode(presenceWasm)
  const [alice, bob, carol] = await testIdentities('presence/publish', 3)
  const transport = new PresenceContractTransport({
    node,
    wasm: presenceWasm,
    worldId: WORLD,
    epoch: EPOCH,
  })
  const key = regionKey(0, 0)
  const params = encodePresenceParams({ worldIdPrefix16: WORLD, epoch: EPOCH, realm: REALM, rx: 0, rz: 0 })
  const p1 = await signed(alice, 1_800_000_000_000, 0, 0)
  await transport.publish(key, p1)
  assert.equal(calls.put, 1)
  assert.equal(calls.update, 0)
  assert.ok(states.get(keyOf(params)))
  const initial = decoder.decode(states.get(keyOf(params))!)
  assert.equal(initial, JSON.stringify({ events: [{ m: p1.m, s: p1.s }] }))
  const p2 = await signed(bob, 1_800_000_000_001, 0, 0)
  await transport.publish(key, p2)
  assert.equal(calls.update, 1)
  const merged = JSON.parse(decoder.decode(states.get(keyOf(params))!))
  assert.equal(merged.events.length, 2)

  // Put race: put throws because another writer created the contract; publish
  // refetches the existing state and updates with a bare delta array.
  const raced = emulatedNode(presenceWasm)
  const paramsRace = encodePresenceParams({ worldIdPrefix16: WORLD, epoch: EPOCH, realm: REALM, rx: 0, rz: 0 })
  const existing = await signed(bob, 1_800_000_000_002, 0, 0)
  await raced.node.put(presenceWasm, paramsRace, encoder.encode(JSON.stringify({ events: [{ m: existing.m, s: existing.s }] })))
  let firstGet = true
  const originalGet = raced.node.get
  raced.node.get = async (wasm, params) => {
    if (firstGet) {
      firstGet = false
      return null
    }
    return originalGet(wasm, params)
  }
  raced.node.put = async () => {
    throw Error('contract already exists (race)')
  }
  const racingTransport = new PresenceContractTransport({
    node: raced.node,
    wasm: presenceWasm,
    worldId: WORLD,
    epoch: EPOCH,
    retryDelayMs: 0,
  })
  const carolPacket = await signed(carol, 1_800_000_000_003, 0, 0)
  await racingTransport.publish(key, carolPacket)
  assert.equal(raced.calls.update, 1)
  const stateAfterRace = JSON.parse(decoder.decode(raced.states.get(raced.keyOf(paramsRace))!))
  assert.equal(stateAfterRace.events.length, 2)
  await transport.close()
  await racingTransport.close()
})

test('subscribe baseline suppresses old state, notifications deliver only new packets and dedup', async () => {
  const { node, calls, states, emitNotify } = emulatedNode(presenceWasm)
  const [alice] = await testIdentities('presence/subscribe', 1)
  const key = regionKey(0, 0)
  const params = encodePresenceParams({ worldIdPrefix16: WORLD, epoch: EPOCH, realm: REALM, rx: 0, rz: 0 })
  const publisher = new PresenceContractTransport({ node, wasm: presenceWasm, worldId: WORLD, epoch: EPOCH })
  const p1 = await signed(alice, 1_800_000_000_000, 0, 0)
  await publisher.publish(key, p1)
  assert.ok(states.get(node.keyOf(params)))

  // Baseline subscription must not deliver the persisted p1 and must fetch
  // the contract before subscribing so uncached nodes can subscribe.
  const order: string[] = []
  const originalGet = node.get
  const originalSubscribe = node.subscribe!
  node.get = async (wasm, params) => {
    order.push('get')
    return originalGet(wasm, params)
  }
  node.subscribe = async (wasm, params, onNotify, options) => {
    order.push('subscribe')
    return originalSubscribe(wasm, params, onNotify, options)
  }
  const subscriber = new PresenceContractTransport({ node, wasm: presenceWasm, worldId: WORLD, epoch: EPOCH })
  const got: Array<{ m: string; s: string }> = []
  const unsub = await subscriber.subscribe(key, (packet) => got.push(packet as { m: string; s: string }))
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(got.length, 0)
  assert.equal(calls.subscribe, 1)
  assert.equal(order[0], 'get')
  assert.ok(order.indexOf('get') < order.indexOf('subscribe'))

  const p2 = await signed(alice, 1_800_000_000_001, 1, 1, 45)
  await publisher.publish(key, p2)
  await waitFor(() => got.length === 1, 'delivery of new packet')
  assert.equal(got[0]!.m, p2.m)
  // Duplicate notification does not re-deliver.
  emitNotify(params)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(got.length, 1)

  // A newer sample for the same author replaces it and is delivered once.
  const p3 = await signed(alice, 1_800_000_000_002, 2, 2, 90)
  await publisher.publish(key, p3)
  await waitFor(() => got.length === 2, 'delivery of newer packet')
  assert.equal(got[1]!.m, p3.m)
  emitNotify(params)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(got.length, 2)
  assert.equal(subscriber.stats.delivered, 2)

  unsub()
  assert.equal(calls.unsubscribe, 1)
  assert.deepEqual(subscriber.activeRegions(), [])
  const p4 = await signed(alice, 1_800_000_000_003, 3, 3, 180)
  await publisher.publish(key, p4)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(got.length, 2)
  await Promise.all([publisher.close(), subscriber.close()])
})

test('seen set is bounded per region and multiple regions stay independent', async () => {
  const { node, calls } = emulatedNode(presenceWasm)
  const [alice] = await testIdentities('presence/bounds', 1)
  const publisher = new PresenceContractTransport({ node, wasm: presenceWasm, worldId: WORLD, epoch: EPOCH })
  const subscriber = new PresenceContractTransport({
    node,
    wasm: presenceWasm,
    worldId: WORLD,
    epoch: EPOCH,
    maxSeenPerRegion: 4,
    maxRegions: 2,
  })
  const r1 = regionKey(0, 0)
  const r2 = regionKey(1, 0)
  const got1: string[] = []
  const got2: string[] = []
  const off1 = await subscriber.subscribe(r1, (p) => got1.push((p as { m: string }).m))
  const off2 = await subscriber.subscribe(r2, (p) => got2.push((p as { m: string }).m))
  for (let i = 1; i <= 8; i++) {
    const packet = await signed(alice, 1_800_000_000_000 + i, 0, 0)
    await publisher.publish(r1, packet)
    await waitFor(() => got1.length === i, `region1 delivery ${i}`)
    assert.ok(subscriber.seenSize(r1) <= 4, 'seen bounded to 4')
  }
  assert.deepEqual(got2, [])
  const other = await signed(alice, 1_800_000_000_050, 1500, 0)
  await publisher.publish(r2, other)
  await waitFor(() => got2.length === 1, 'region2 delivery')
  assert.equal(got2[0], other.m)
  assert.equal(got1.length, 8)
  // Region cap and duplicate subscription are rejected.
  const third = regionKey(2, 0)
  await assert.rejects(() => subscriber.subscribe(third, () => {}), { code: 'TOO_MANY_REGIONS' })
  await assert.rejects(() => subscriber.subscribe(r1, () => {}), { code: 'ALREADY_SUBSCRIBED' })
  await assert.rejects(
    () => publisher.publish(regionKeyFor('cd'.repeat(8), EPOCH, REALM, 0, 0), other),
    { code: 'REGION_MISMATCH' },
  )
  assert.equal(calls.unsubscribe, 0)
  off1()
  off2()
  assert.equal(calls.unsubscribe, 2)
  await Promise.all([publisher.close(), subscriber.close()])
  await assert.rejects(() => subscriber.subscribe(r1, () => {}), { code: 'CLOSED' })
})

test('subscribe rejects nodes without subscriptions', async () => {
  const node: WorldStorageNodeLike = {
    get: async () => null,
    put: async () => {},
    update: async () => {},
  }
  const transport = new PresenceContractTransport({
    node,
    wasm: presenceWasm,
    worldId: WORLD,
    epoch: EPOCH,
  })
  await assert.rejects(() => transport.subscribe(regionKey(0, 0), () => {}), {
    code: 'SUBSCRIBE_UNAVAILABLE',
  })
  assert.deepEqual(transport.activeRegions(), [])
  await transport.close()
})

// P15 independent review finding regressions (FW-046) after remediation.
// Each test encodes the required fixed behavior and passes as a normal check.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { session } from '../../packages/world-client/src/store.js'
import { backup } from '../../packages/identity/src/passport.js'
import { sign } from '../../packages/wasm-bindings/src/core.js'
import { DurableTransportClient } from '../../packages/freenet-client/src/transport.js'
import { createFakeIndexedDB } from '../sync/fake-indexeddb.mjs'
import { MockContractWorld } from '../sync/mock-world.mjs'
import { testIdentity } from '../fixtures/identity.mjs'
import { openDurableStorage, openV1Legacy } from '../../packages/world-client/src/sync/storage.js'
import { verifyPacket } from '../../packages/world-client/src/sync/verify.js'
import { buildVisibilityIndex } from '../../packages/safety/src/moderation.js'
import { makeIntent, signIntent } from '../v2/codec.mjs'

const domain = 'freeworld/v1/archipelago'
const wasmBytes = fs.readFileSync('artifacts/wasm/engine.wasm')

function makeWindow() {
  return { addEventListener() {} }
}

function sharedOptions(idb, world, extra = {}) {
  return {
    domain,
    key: world.key,
    wasmBytes,
    indexedDB: idb,
    location: {
      pathname: '/v1/contract/web/' + world.key,
      protocol: 'http:',
      host: '127.0.0.1:7510',
    },
    window: makeWindow(),
    BroadcastChannel: false,
    openTransport: world.openTransport,
    timeoutMs: 300,
    healthIntervalMs: 100000,
    minGetIntervalMs: 0,
    unrefTimers: true,
    ...extra,
  }
}

function soloOptions(idb, key, extra = {}) {
  return {
    domain,
    key,
    wasmBytes,
    indexedDB: idb,
    location: { pathname: '/', protocol: 'http:', host: '127.0.0.1:8080' },
    window: makeWindow(),
    BroadcastChannel: false,
    unrefTimers: true,
    ...extra,
  }
}

async function waitFor(predicate, label, timeoutMs = 4000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw Error('timed out waiting for ' + label)
}

test('P15-01 invalid-signature packet must not persist, brick reload or shadow valid packet', async () => {
  const identity = await testIdentity('p15/regression/p15-01')
  const valid = await sign(identity, domain, 'haven', 'root', { Name: 'Victim' })
  const invalid = { m: valid.m, s: '0'.repeat(128) }
  const world = new MockContractWorld()
  world.addPacket(invalid)
  const idb = createFakeIndexedDB()
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    const first = await session(() => {}, () => {}, sharedOptions(idb, world, { identity }))
    await new Promise((resolve) => setTimeout(resolve, 250))
    first.close()
    // Required: reload must still open the save (bad packet should never have been stored).
    const reloaded = await session(() => {}, () => {}, sharedOptions(idb, world, { identity }))
    assert.doesNotThrow(() => reloaded.state)
    reloaded.close()
    // Required: a valid packet arriving after an invalid twin is admitted.
    const world2 = new MockContractWorld()
    const idb2 = createFakeIndexedDB()
    const store = await session(() => {}, () => {}, sharedOptions(idb2, world2, { identity }))
    await waitFor(() => store.mode.startsWith('Freenet'), 'shared connected')
    world2.notify([invalid])
    await new Promise((resolve) => setTimeout(resolve, 120))
    world2.notify([valid])
    await waitFor(
      () => store.state.view.game.history.some(([id]) => id.length === 32),
      'valid packet admitted after invalid twin',
    )
    assert.match(store.state.view.game.players[identity.pk].name, /Victim/)
    store.close()
  } finally {
    console.warn = originalWarn
  }
})

test('P15-02 successful staged restore must resume outbox dispatch', async () => {
  const world = new MockContractWorld()
  const idA = await testIdentity('p15/regression/p15-02-a')
  const idB = await testIdentity('p15/regression/p15-02-b')
  const idb = createFakeIndexedDB()
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    const store = await session(() => {}, () => {}, sharedOptions(idb, world, { identity: idA }))
    await waitFor(() => store.mode.startsWith('Freenet'), 'connected')
    const weight = await backup(idB, 'p15 test passphrase 12345')
    const staged = await store.stageRestore(weight, 'p15 test passphrase 12345')
    const committed = await store.commitRestore(staged, { confirmed: true })
    assert.equal(committed.committed, true)
    assert.equal(store.pk, idB.pk)
    // Required: after a successful restore, new actions still reach the shared atlas.
    const before = world.packets.size
    await store.act({ Name: 'AfterRestore' })
    await store.flush()
    await waitFor(() => world.packets.size > before, 'new action sent after restore')
    store.close()
  } finally {
    console.warn = originalWarn
  }
})

test('P15-03 shared map import must require explicit confirmation by store API default', async () => {
  const world = new MockContractWorld()
  const identity = await testIdentity('p15/regression/p15-03')
  const idb = createFakeIndexedDB()
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    const store = await session(() => {}, () => {}, sharedOptions(idb, world, { identity }))
    await waitFor(() => store.mode.startsWith('Freenet'), 'connected')
    const packet = await sign(identity, domain, 'haven', 'root', { Name: 'Imported' })
    const map = JSON.stringify({ domain, events: [packet] })
    const result = await store.import(map)
    // Required: shared import without explicit confirmation must not commit/publish.
    assert.equal(result.committed, false)
    assert.equal(world.packets.size, 0)
    store.close()
  } finally {
    console.warn = originalWarn
  }
})

test('P15-04 v2 session must not auto-write v1 legacy DB or silently import v1 events', async () => {
  const idb = createFakeIndexedDB()
  const key = 'P15LegacyAtlasKey111111111111111111111111111'
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    const freshId = await testIdentity('p15/regression/p15-04-fresh')
    const fresh = await session(() => {}, () => {}, soloOptions(idb, key, { identity: freshId }))
    fresh.close()
    const legacyName = 'freeworld-' + key + '-solo'
    assert.equal(idb._databases.has(legacyName), false, 'fresh v2 session must not create v1 legacy DB')

    // Pre-existing v1 world event must not appear without an explicit import.
    const idb2 = createFakeIndexedDB()
    const space = key + '-solo'
    const legacy = await openV1Legacy({ indexedDB: idb2, space, create: true })
    const identity = legacy.identity
    const packet = await sign(identity, domain, 'haven', 'root', { Name: 'LegacyName' })
    await new Promise((resolve, reject) => {
      const req = idb2.open('freeworld-' + space, 1)
      req.onsuccess = () => {
        const db = req.result
        const tx = db.transaction('records', 'readwrite')
        tx.objectStore('records').put([packet], 'events')
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      }
      req.onerror = () => reject(req.error)
    })
    const store = await session(() => {}, () => {}, soloOptions(idb2, key))
    assert.equal(store.state.view.game.history.length, 0, 'legacy events need explicit opt-in import')
    store.close()
  } finally {
    console.warn = originalWarn
  }
})

test('P15-05 nation-scoped moderation hide must not globally hide same subject ID', () => {
  const decision = {
    version: 1,
    decisionId: 'a'.repeat(64),
    moderator: 'b'.repeat(64),
    scope: { kind: 'nation', id: 'n1' },
    subjectId: 'c'.repeat(64),
    category: 'spam',
    reasonCode: 'repetition',
    policyRevision: 0,
    reversalOf: null,
  }
  const index = buildVisibilityIndex([decision])
  assert.equal(index.hiddenSubjects.has(decision.subjectId), false)
  assert.equal(index.isHidden(decision.subjectId), false)
  assert.equal(index.isHidden(decision.subjectId, { kind: 'nation', id: 'n1' }), true)
  assert.equal(index.isHidden(decision.subjectId, { scope: { kind: 'nation', id: 'n1' } }), true)
  assert.equal(index.isHidden(decision.subjectId, { kind: 'nation', id: 'n2' }), false)
  const atlas = buildVisibilityIndex([{ ...decision, decisionId: 'd'.repeat(64), scope: { kind: 'atlas' } }])
  assert.equal(atlas.hiddenSubjects.has(decision.subjectId), true)
  assert.equal(atlas.isHidden(decision.subjectId, { kind: 'nation', id: 'n2' }), true)
})

test('P15-06 DurableTransportClient must not drop valid signature twin after first invalid packet', async () => {
  const identity = await testIdentity('p15/regression/p15-06')
  const valid = await sign(identity, domain, 'haven', 'root', { Name: 'Twin' })
  const invalid = { m: valid.m, s: '0'.repeat(128) }
  const seen = []
  let handlersRef
  const client = new DurableTransportClient({
    timeoutMs: 500,
    onPackets: async (packets) => seen.push(...packets),
    open: async (handlers) => {
      handlersRef = handlers
      return {
        read: async () => ({ key: 'k', packets: [] }),
        subscribe: async () => {},
        send: async () => ({}),
        close() {},
      }
    },
  })
  await client.connect()
  handlersRef.onNotification([invalid])
  await new Promise((resolve) => setTimeout(resolve, 30))
  handlersRef.onNotification([valid])
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.ok(seen.some((p) => p.m === valid.m && p.s === valid.s))
})

test('P15-07 legacy Here presence must require a valid signature before showing a traveler', async () => {
  const world = new MockContractWorld()
  const idb = createFakeIndexedDB()
  const identity = await testIdentity('p15/regression/p15-07')
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    const store = await session(() => {}, () => {}, sharedOptions(idb, world, { identity }))
    await waitFor(() => store.mode.startsWith('Freenet'), 'connected')
    const spoofedPk = 'e'.repeat(64)
    const fake = {
      m: JSON.stringify([domain, spoofedPk, 'haven', '1234567890123', { Here: [100, 200, 0] }]),
      s: '0'.repeat(128),
    }
    world.notify([fake])
    await new Promise((resolve) => setTimeout(resolve, 120))
    assert.equal(Object.hasOwn(store.state.view.visitors, spoofedPk), false)
    // A properly signed Here packet still updates presence.
    const validHere = await sign(identity, domain, 'haven', '1234567890123', {
      Here: [100, 200, 0],
    })
    world.notify([validHere])
    await waitFor(
      () => Object.hasOwn(store.state.view.visitors, identity.pk),
      'valid signed Here presence rendered',
    )
    store.close()
  } finally {
    console.warn = originalWarn
  }
})

test('P15-01 stored invalid rows are ignored on reload and do not shadow a stored valid twin', async () => {
  const identity = await testIdentity('p15/regression/p15-01-stored')
  const valid = await sign(identity, domain, 'haven', 'root', { Name: 'StoredValid' })
  const invalid = { m: valid.m, s: '0'.repeat(128) }
  const idb = createFakeIndexedDB()
  const key = 'P15StoredKey11111111111111111111111111111'
  const storage = await openDurableStorage({ indexedDB: idb, scope: key + '-solo' })
  await storage.commitIncoming({
    packets: [
      { id: 'bad', m: invalid.m, s: invalid.s, author: identity.pk, seq: null },
      { id: 'good', m: valid.m, s: valid.s, author: identity.pk, seq: null },
    ],
  })
  storage.close()
  const store = await session(() => {}, () => {}, soloOptions(idb, key, { identity }))
  assert.doesNotThrow(() => store.state)
  assert.match(store.state.view.game.players[identity.pk].name, /StoredValid/)
  store.close()
})

test('P15-04 explicit legacy opt-in imports v1 events read-only', async () => {
  const idb = createFakeIndexedDB()
  const key = 'P15LegacyOptInKey1111111111111111111111111'
  const space = key + '-solo'
  const legacy = await openV1Legacy({ indexedDB: idb, space, create: true })
  const packet = await sign(legacy.identity, domain, 'haven', 'root', { Name: 'LegacyOptIn' })
  await new Promise((resolve, reject) => {
    const req = idb.open('freeworld-' + space, 1)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('records', 'readwrite')
      tx.objectStore('records').put([packet], 'events')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    }
    req.onerror = () => reject(req.error)
  })
  const before = JSON.stringify(
    [...idb._databases.get('freeworld-' + space).data.get('records').entries()].map(
      ([key, value]) => [key, { ...value, ...(value?.key ? { key: '[key]' } : {}) }],
    ),
  )
  const store = await session(() => {}, () => {}, soloOptions(idb, key, { importLegacy: true }))
  assert.ok(store.state.view.game.history.some(([id]) => id.length === 32))
  assert.equal(store.pk, legacy.identity.pk)
  store.close()
  // Read-only legacy access must leave the v1 records untouched.
  const again = await openV1Legacy({ indexedDB: idb, space })
  assert.deepEqual(again.events, [packet])
  assert.equal(again.identity.pk, legacy.identity.pk)
  assert.ok(before.includes('"events"'))
})

test('P15-12 staged restore surfaces identity persistence errors, keeps previous identity and resumes outbox; legacy restore fails closed', async () => {
  const world = new MockContractWorld()
  const idA = await testIdentity('p15/regression/p15-12-a')
  const idB = await testIdentity('p15/regression/p15-12-b')
  const idb = createFakeIndexedDB()
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    const store = await session(() => {}, () => {}, sharedOptions(idb, world, { identity: idA }))
    await waitFor(() => store.mode.startsWith('Freenet'), 'connected')
    const file = await backup(idB, 'p15 test passphrase 12345')
    await assert.rejects(() => store.restore(file, 'p15 test passphrase 12345'), /stageRestore|staged/i)
    const originalPut = store.storage.putIdentity
    store.storage.putIdentity = async () => {
      throw Error('quota exceeded')
    }
    try {
      const staged = await store.stageRestore(file, 'p15 test passphrase 12345')
      await assert.rejects(
        () => store.commitRestore(staged, { confirmed: true }),
        /quota exceeded/,
      )
      assert.equal(store.pk, idA.pk)
    } finally {
      store.storage.putIdentity = originalPut
    }
    const before = world.packets.size
    await store.act({ Name: 'AfterFailedRestore' })
    await store.flush()
    await waitFor(() => world.packets.size > before, 'outbox resumed after failed commit')
    store.close()
  } finally {
    console.warn = originalWarn
  }
})

test('P15-01 verifyPacket authenticates both v1 and v2 envelopes before ingest', async () => {
  const identity = await testIdentity('p15/regression/p15-verify')
  const valid = await sign(identity, domain, 'haven', 'root', { Name: 'Verify' })
  const info = await verifyPacket(valid, { domain })
  assert.equal(info.version, 1)
  assert.equal(info.author, identity.pk)
  await assert.rejects(
    () => verifyPacket({ m: valid.m, s: '0'.repeat(128) }, { domain }),
    (e) => e.code === 'BAD_SIGNATURE',
  )
  await assert.rejects(
    () => verifyPacket(valid, { domain: 'freeworld/v1/other' }),
    (e) => e.code === 'BAD_DOMAIN',
  )
  const badHere = await sign(identity, domain, 'haven', '1234567890123', {
    Here: [9000, 0, 0],
  })
  await assert.rejects(() => verifyPacket(badHere, { domain }), (e) => e.code === 'BAD_POSITION')

  // v2 intent envelopes verify canonical body, domain, bounds and Ed25519 signature.
  const profile = JSON.parse(fs.readFileSync('tests/fixtures/v2/profile.json', 'utf8')).profile
  const v2 = await signIntent(
    identity,
    profile,
    makeIntent(profile, identity.pk, 1, null, null, 'haven', { tag: 'name', text: 'V2 Verify' }),
  )
  const v2Info = await verifyPacket(v2, { profile })
  assert.equal(v2Info.version, 2)
  assert.equal(v2Info.author, identity.pk)
  await assert.rejects(
    () => verifyPacket({ m: v2.m, s: '0'.repeat(128) }, { profile }),
    (e) => e.code === 'BAD_SIGNATURE',
  )
  await assert.rejects(
    () => verifyPacket(v2, { domain: 'freeworld/v2/intent/' + '0'.repeat(64) }),
    (e) => e.code === 'BAD_DOMAIN',
  )
  // A v2 packet is rejected by a v1 store without persisting or throwing.
  const world = new MockContractWorld()
  const idb = createFakeIndexedDB()
  const store = await session(
    () => {},
    () => {},
    sharedOptions(idb, world, { identity: await testIdentity('p15/regression/p15-v2-reject') }),
  )
  await waitFor(() => store.mode.startsWith('Freenet'), 'connected for v2 reject')
  world.notify([v2])
  await new Promise((resolve) => setTimeout(resolve, 120))
  assert.equal(store.state.view.game.history.length, 0)
  assert.equal(store.state.view.visitors && Object.keys(store.state.view.visitors).length, 0)
  store.close()
})

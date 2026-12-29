import assert from 'node:assert/strict'
import test from 'node:test'
import {
  HeadConflictError,
  StorageUnavailableError,
  openDurableStorage,
  v2DatabaseName,
  volatileStorage,
} from '../../packages/world-client/src/sync/storage.ts'
import {
  WriterCoordinator,
  WriterUnavailableError,
} from '../../packages/world-client/src/sync/coordination.ts'
import { authenticatedId } from '../../packages/freenet-client/src/packet.ts'

const packet = {
  m: '["freeworld/v1/weak/x","' + 'a'.repeat(64) + '","haven","root",{"Name":"A"}]',
  s: 'b'.repeat(128),
}

test('storage is a per-session memory namespace; denial is explicit volatile mode', async () => {
  const storage = await openDurableStorage({ scope: 'atlas-shared' })
  assert.equal(storage.available, true)
  assert.equal(storage.volatile, true)
  assert.equal(storage.name, v2DatabaseName('atlas-shared'))

  const denied = await openDurableStorage({ forceDeny: true, scope: 'x' })
  assert.equal(denied.available, false)
  assert.equal(denied.volatile, true)
  assert.match(denied.reason, /denied/i)
  await assert.rejects(
    denied.commitIntent({}),
    (e) => e instanceof StorageUnavailableError,
  )
  assert.equal(volatileStorage('why').volatile, true)
})

test('commitIntent atomically persists signed bytes, ID, author head and outbox', async () => {
  const storage = await openDurableStorage({ scope: 'atomic' })
  const id = await authenticatedId(packet)
  const outbox = {
    id,
    packet,
    author: 'a'.repeat(64),
    seq: 1,
    state: 'SavedLocal',
    reducerStatus: 'Pending',
  }
  await storage.commitIntent({
    packet,
    id,
    author: 'a'.repeat(64),
    seq: 1,
    expectedHead: { id: null, seq: 0 },
    outbox,
    journal: { id, kind: 'intent_saved', at: 1 },
  })
  assert.deepEqual(await storage.getPackets(), [packet])
  assert.deepEqual(await storage.getOutbox(), [outbox])
  const head = await storage.getHead('a'.repeat(64))
  assert.equal(head.seq, 1)
  assert.equal(head.packetId, id)
  const journal = await storage.getJournal()
  assert.equal(journal.length, 1)
  assert.equal(journal[0].kind, 'intent_saved')

  // A conflicting writer must abort with no partial packet/outbox/head writes.
  const packet2 = {
    m: '["freeworld/v1/weak/x","' + 'a'.repeat(64) + '","haven","root",{"Name":"B"}]',
    s: 'c'.repeat(128),
  }
  const id2 = await authenticatedId(packet2)
  await assert.rejects(
    storage.commitIntent({
      packet: packet2,
      id: id2,
      author: 'a'.repeat(64),
      seq: 2,
      expectedHead: { id: null, seq: 0 },
      outbox: { ...outbox, id: id2, packet: packet2, state: 'SavedLocal' },
      journal: { id: id2, kind: 'intent_saved', at: 2 },
    }),
    (e) => e instanceof HeadConflictError && e.code === 'HEAD_CONFLICT',
  )
  assert.deepEqual(await storage.getPackets(), [packet])
  assert.deepEqual(await storage.getOutbox(), [outbox])
  assert.equal((await storage.getHead('a'.repeat(64))).seq, 1)
  assert.equal((await storage.getJournal()).length, 1)
  storage.close()
})

test('writer coordinator uses Web Locks when available and fails closed without lock/CAS', async () => {
  let lockRequests = []
  const navigator = {
    locks: {
      async request(name, options, fn) {
        lockRequests.push({ name, options })
        return fn()
      },
    },
  }
  const storage = { available: true, cas: true }
  const writer = new WriterCoordinator({ scope: 'atlas:author', navigator, storage })
  const value = await writer.run(async () => 42)
  assert.equal(value, 42)
  assert.equal(lockRequests.length, 1)
  assert.equal(lockRequests[0].options.mode, 'exclusive')
  assert.equal(writer.stats.lockMode, 'web-lock+cas')

  const casOnly = new WriterCoordinator({ scope: 'x', storage })
  assert.equal(await casOnly.run(async () => 'ok'), 'ok')
  assert.equal(casOnly.stats.lockMode, 'memory-cas')

  const none = new WriterCoordinator({
    scope: 'x',
    storage: { available: true, cas: false },
  })
  await assert.rejects(
    none.run(async () => {
      throw Error('must not run')
    }),
    (e) => e instanceof WriterUnavailableError,
  )
  const volatile = new WriterCoordinator({ scope: 'x', storage: volatileStorage() })
  await assert.rejects(volatile.run(async () => 'no'), WriterUnavailableError)
})

test('writer coordinator falls back to memory CAS when Web Locks is denied', async () => {
  const navigator = {
    locks: {
      async request() {
        const e = Error('Access to the Locks API is denied in this context.')
        e.name = 'SecurityError'
        throw e
      },
    },
  }
  const writer = new WriterCoordinator({
    scope: 'sandbox:author',
    navigator,
    storage: { available: true, cas: true },
  })
  assert.equal(await writer.run(async () => 'ok'), 'ok')
  assert.equal(writer.stats.lockMode, 'memory-cas')
})

test('concurrent same-author CAS commits fail closed with one winner', async () => {
  const storage = await openDurableStorage({ scope: 'cas' })
  const auth = 'd'.repeat(64)
  const p1 = { m: '["freeworld/v1/weak/x","' + auth + '","haven","root",{"Name":"One"}]', s: '1'.repeat(128) }
  const p2 = { m: '["freeworld/v1/weak/x","' + auth + '","haven","root",{"Name":"Two"}]', s: '2'.repeat(128) }
  const id1 = await authenticatedId(p1)
  const id2 = await authenticatedId(p2)
  const commit = (packet, id) =>
    storage.commitIntent({
      packet,
      id,
      author: auth,
      seq: 1,
      expectedHead: { id: null, seq: 0 },
      outbox: { id, packet, author: auth, seq: 1, state: 'SavedLocal', reducerStatus: 'Pending' },
    })
  const results = await Promise.allSettled([commit(p1, id1), commit(p2, id2)])
  const rejected = results.filter((r) => r.status === 'rejected')
  assert.equal(rejected.length, 1)
  assert.equal(rejected[0].reason.code, 'HEAD_CONFLICT')
  assert.equal((await storage.getPackets()).length, 1)
  assert.equal((await storage.getOutbox()).length, 1)
  storage.close()
})

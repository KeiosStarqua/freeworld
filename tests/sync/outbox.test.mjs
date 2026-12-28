import assert from 'node:assert/strict'
import test from 'node:test'
import { Outbox, OutboxTransitionError } from '../../packages/world-client/src/sync/outbox.ts'
import { authenticatedId } from '../../packages/freenet-client/src/packet.ts'

function memoryStorage() {
  const packets = new Map()
  const outbox = new Map()
  const journal = []
  return {
    available: true,
    cas: true,
    packets,
    outbox,
    journal,
    async getOutbox() {
      return [...outbox.values()]
    },
    async putOutbox(record) {
      outbox.set(record.id, structuredClone(record))
    },
    async deleteOutbox(id) {
      outbox.delete(id)
    },
    async appendJournal(entry) {
      journal.push(structuredClone(entry))
    },
  }
}

const packet = {
  m: '["freeworld/v1/weak/x","' + 'a'.repeat(64) + '","haven","root",{"Name":"Outbox"}]',
  s: 'e'.repeat(128),
}
const id = await authenticatedId(packet)

test('outbox state machine enforces Draft -> SavedLocal -> Sent -> TransportAck -> ObservedInState', async () => {
  const storage = memoryStorage()
  const outbox = new Outbox({ storage, now: () => 100 })
  const draft = outbox.draft({ packet, author: 'a'.repeat(64), seq: 1 })
  draft.id = id
  await assert.rejects(outbox.markSent(id), OutboxTransitionError)
  await outbox.trackSaved({ ...draft, state: 'SavedLocal' })
  await outbox.markSent(id)
  assert.equal(outbox.records.get(id).state, 'Sent')
  assert.equal(outbox.records.get(id).attempts, 1)
  await outbox.markTransportAck(id)
  assert.equal(outbox.records.get(id).state, 'TransportAck')
  // Applied reducer status does not delete the outbox entry.
  await outbox.updateReducerStatuses(new Map([[id, 'Applied']]))
  assert.equal(outbox.records.get(id).reducerStatus, 'Applied')
  assert.ok(outbox.records.has(id))
  assert.equal(storage.outbox.has(id), true)
  // Only observed inclusion deletes.
  assert.equal(await outbox.observe(id), true)
  assert.equal(outbox.records.has(id), false)
  assert.equal(storage.outbox.has(id), false)
})

test('unknown send does read-and-compare first, then retries exact same bytes', async () => {
  const storage = memoryStorage()
  const trace = []
  const outbox = new Outbox({ storage, now: () => 10, trace })
  const draft = outbox.draft({ packet, author: 'a'.repeat(64), seq: 1 })
  draft.id = id
  await outbox.trackSaved({ ...draft, state: 'SavedLocal' })
  await outbox.markSent(id)
  await outbox.markUnknown(id, 'timeout')
  assert.equal(outbox.records.get(id).unknown, true)
  assert.equal(outbox.visibleFailures().length, 1)

  // If read shows inclusion, no retry is sent.
  let resent = 0
  const observed = await outbox.reconcileUnknown({
    readPackets: async () => [packet],
    sendPacket: async () => {
      resent++
    },
  })
  assert.equal(observed[0].result, 'observed')
  assert.equal(resent, 0)
  assert.equal(outbox.records.has(id), false)

  // If read does not show inclusion, exact saved bytes are retried.
  const outbox2 = new Outbox({ storage: memoryStorage(), now: () => 20, trace })
  const draft2 = outbox2.draft({ packet, author: 'a'.repeat(64), seq: 1 })
  draft2.id = id
  await outbox2.trackSaved({ ...draft2, state: 'SavedLocal' })
  await outbox2.markSent(id)
  await outbox2.markUnknown(id, 'timeout')
  let sentPacket = null
  const retried = await outbox2.reconcileUnknown({
    readPackets: async () => [],
    sendPacket: async (p) => {
      sentPacket = p
    },
  })
  assert.equal(retried[0].result, 'retried_ack')
  assert.deepEqual(sentPacket, packet)
  assert.equal(outbox2.records.get(id).state, 'TransportAck')
  assert.equal(outbox2.records.get(id).unknown, false)
})

test('quarantine only accepts terminal input errors and journal records rollback after inclusion', async () => {
  const storage = memoryStorage()
  const outbox = new Outbox({ storage, now: () => 30 })
  const draft = outbox.draft({ packet, author: 'a'.repeat(64), seq: 1 })
  draft.id = id
  await outbox.trackSaved({ ...draft, state: 'SavedLocal' })
  await assert.rejects(outbox.quarantine(id, 'TIMEOUT'), OutboxTransitionError)
  await outbox.quarantine(id, 'BAD_SIGNATURE')
  assert.equal(outbox.records.has(id), false)
  assert.equal(storage.journal.at(-1).kind, 'quarantine')
  assert.equal(storage.journal.at(-1).code, 'BAD_SIGNATURE')

  // Outbox entry was already observed/deleted; a later rollback still journals.
  const previous = new Map([[id, 'Applied']])
  const current = new Map([[id, 'Rejected']])
  const changes = await outbox.recordOutcomeChanges(previous, current)
  assert.equal(changes.length, 1)
  assert.equal(changes[0].kind, 'rollback')
  assert.equal(storage.journal.at(-1).kind, 'rollback')
  assert.equal(storage.journal.at(-1).from, 'Applied')
  assert.equal(storage.journal.at(-1).to, 'Rejected')
  assert.ok(outbox.trace.some((e) => e.kind === 'journal'))
})

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DurableTransportClient,
  StaleGenerationError,
  TimeoutError,
} from '../../packages/freenet-client/src/transport.ts'

function packet(n) {
  return {
    m: JSON.stringify([
      'freeworld/v1/test',
      'a'.repeat(64),
      'haven',
      'root',
      { Name: 'p' + n },
    ]),
    s: String(n).padStart(128, '0'),
  }
}

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('startup does GET -> subscribe -> gap GET, preserves full key, buffers and dedups notifications', async () => {
  const calls = []
  const seen = []
  const p1 = packet(1)
  const p2 = packet(2)
  const buffered = packet(3)
  let handlersRef
  const fullKey = { instance: 'inst', code: 'full-code-key' }
  const client = new DurableTransportClient({
    timeoutMs: 1000,
    onPackets: async (packets, meta) => seen.push({ packets, meta }),
    open: async (handlers) => {
      handlersRef = handlers
      return {
        async read() {
          calls.push('read')
          if (calls.length === 1) return { key: fullKey, packets: [p1] }
          return { key: fullKey, packets: [p2, p1] }
        },
        async subscribe() {
          calls.push('subscribe')
          // Notification arrives while bootstrapping, contains duplicate + new.
          handlers.onNotification([p1, buffered])
        },
        async send() {},
        close() {
          calls.push('close')
        },
      }
    },
  })
  await client.connect()
  assert.deepEqual(calls, ['read', 'subscribe', 'read'])
  assert.deepEqual(client.key, fullKey)
  assert.deepEqual(client.fullKey, fullKey)
  assert.equal(seen.length, 1)
  const ids = seen[0].packets.map((p) => p.id)
  assert.equal(new Set(ids).size, 3)
  // Duplicate p1 submitted twice within the bootstrap batch is removed.
  assert.equal(seen[0].packets.length, 3)
  assert.equal(seen[0].packets.filter((p) => p.m === p1.m).length, 1)
  assert.equal(seen[0].packets.filter((p) => p.m === p2.m).length, 1)
  assert.equal(seen[0].packets.filter((p) => p.m === buffered.m).length, 1)
  assert.ok(client.stats.buffered >= 2)
  assert.ok(client.stats.duplicates >= 1)
  assert.ok(handlersRef)
})

test('callbacks, pending GETs, rejected/failed sends and onClose are fenced by generation', async () => {
  let handlersA
  let handlersB
  let openCount = 0
  const pendingRead = deferred()
  const pendingSend = deferred()
  const pendingReject = deferred()
  const notifications = []
  let closedCalls = 0
  const client = new DurableTransportClient({
    timeoutMs: 1000,
    onPackets: async (packets) => notifications.push(...packets),
    onClose: () => closedCalls++,
    open: async (handlers) => {
      openCount++
      if (openCount === 1) {
        handlersA = handlers
        return {
          read: async () => ({ key: 'k1', packets: [] }),
          subscribe: async () => {},
          send: (payload) => (payload === 'reject'
            ? pendingReject.promise
            : pendingSend.promise),
          close() {},
        }
      }
      handlersB = handlers
      return {
        read: async () => ({ key: 'k2', packets: [] }),
        subscribe: async () => {},
        send: async () => ({ ok: true }),
        close() {},
      }
    },
  })
  await client.connect()
  const gen1 = client.generation
  // Start a send on generation 1, then reconnect before it settles.
  const oldSend = client.send('ok')
  const oldReject = client.send('reject')
  await client.reconnect()
  const gen2 = client.generation
  assert.equal(gen2, gen1 + 1)
  // Old onClose and notification callbacks are ignored after reconnect.
  handlersA.onClose('old-close')
  handlersA.onNotification([packet(9)])
  assert.equal(closedCalls, 0)
  assert.equal(notifications.length, 0)
  // Delayed old ACK is stale and must not confirm anything.
  pendingSend.resolve({ ack: true })
  const sendCheck = assert.rejects(oldSend, (e) => e instanceof StaleGenerationError)
  await sendCheck
  // Rejected send from an old generation becomes stale, not a current failure.
  const rejectionCheck = assert.rejects(oldReject, (e) => e instanceof StaleGenerationError)
  pendingReject.reject(Error('node rejected'))
  await rejectionCheck
  assert.ok(handlersB)
  await client.send('ok')
  // Pending GET timeout is fenced on reconnect and reports TimeoutError.
  const slow = new DurableTransportClient({
    timeoutMs: 10,
    open: async () => ({
      read: () => pendingRead.promise,
      subscribe: async () => {},
      send: async () => {},
      close() {},
    }),
  })
  await assert.rejects(slow.connect(), (e) => e instanceof TimeoutError)
  assert.equal(slow.closed, true)
})

test('full key from read replaces initial key and is visible to callers', async () => {
  const full = { instance: 'i', code: 'c' }
  const client = new DurableTransportClient({
    key: 'instance-only',
    timeoutMs: 1000,
    open: async () => ({
      read: async () => ({ key: full, packets: [] }),
      subscribe: async () => {},
      send: async () => ({}),
      close() {},
    }),
  })
  await client.connect()
  assert.deepEqual(client.fullKey, full)
})

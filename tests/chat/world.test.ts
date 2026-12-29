// World channel client tests against a fake Freenet socket (no node, no network).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { newIdentity } from '../../packages/wasm-bindings/src/core.ts'
import { session } from '../../packages/world-client/src/store.ts'
import { createFakeIndexedDB } from '../sync/fake-indexeddb.ts'
import { MockContractWorld } from '../sync/mock-world.ts'
import {
  ChatChannel, ChatError, WORLD_ROOM, WorldChatTransport, chatContext, signChat,
} from '../../packages/chat-client/src/index.ts'

const ctx = chatContext(WORLD_ROOM)
const until = async (fn, label = 'condition') => {
  for (let i = 0; i < 400 && !fn(); i++) await new Promise((r) => setTimeout(r, 5))
  assert.ok(fn(), 'timed out: ' + label)
}

// A tiny room: bounded packet list, subscriptions, GET, UPDATE, forced drops.
class FakeRoom {
  constructor() {
    this.packets = []
    this.conns = new Set()
    this.calls = []
    this.failOpen = false
    this.failSend = false
    this.futureWindowMs = 0
  }
  open = async (handlers) => {
    if (this.failOpen) throw Error('Node unavailable')
    const room = this
    const conn = { handlers, subscribed: false }
    this.conns.add(conn)
    return {
      key: 'fake-key',
      async read() {
        room.calls.push('read')
        return { key: { instance: 'i' }, packets: room.packets.map((p) => ({ ...p })) }
      },
      async subscribe() {
        room.calls.push('subscribe')
        conn.subscribed = true
      },
      async send(payload) {
        room.calls.push('send')
        if (room.failSend) throw Error('update rejected')
        if (room.futureWindowMs) {
          const newest = room.packets.reduce((max, p) => Math.max(max, Number(JSON.parse(p.m)[3])), 0)
          for (const p of payload) {
            const seq = Number(JSON.parse(p.m)[3])
            if (seq > newest + room.futureWindowMs) throw Error('update rejected: future')
          }
        }
        room.push(payload)
      },
      close() {
        room.conns.delete(conn)
      },
    }
  }
  push(list) {
    this.packets.push(...list)
    this.packets = this.packets.slice(-200)
    for (const c of this.conns) if (c.subscribed) c.handlers.onNotification(list.map((p) => ({ ...p })))
  }
  drop() {
    for (const c of [...this.conns]) {
      this.conns.delete(c)
      c.handlers.onClose('dropped')
    }
  }
}

function world(room, extra = {}) {
  const timers = []
  const transport = new WorldChatTransport({
    key: 'k',
    open: room.open,
    timeoutMs: 500,
    backoff: { delayMs: (n) => 100 * 2 ** n },
    setTimeoutFn: (fn, ms) => (timers.push({ fn, ms }), timers.length),
    clearTimeoutFn: () => {},
    ...extra,
  })
  return { transport, timers }
}
async function peer(room, extra) {
  const identity = await newIdentity()
  const { transport, timers } = world(room, extra)
  const channel = new ChatChannel({ context: ctx, identity, transport })
  return { identity, transport, channel, timers }
}

test('connects with GET -> subscribe -> GET and delivers history as history', async () => {
  const room = new FakeRoom()
  const author = await newIdentity()
  const t = Date.now()
  for (let i = 0; i < 30; i++) {
    room.packets.push(await signChat(author, ctx, { seq: t + i, name: 'Old', text: 'old' + i }))
  }
  const p = await peer(room)
  assert.equal(p.transport.status, 'idle')
  const seen = []
  p.transport.onStatus((s) => seen.push(s))
  await p.transport.start()
  assert.deepEqual(room.calls.slice(0, 3), ['read', 'subscribe', 'read'])
  assert.deepEqual(seen, ['connecting', 'connected'])
  await until(() => p.channel.messages().length === 30, 'history')
  // 30 lines from one author exceed the 8/10 s flood guard, but history is exempt.
  assert.ok(p.channel.messages().every((m) => m.history === true))
})

test('live messages flow between peers; echo is not duplicated; html stays text', async () => {
  const room = new FakeRoom()
  const a = await peer(room)
  const b = await peer(room)
  await a.transport.start()
  await b.transport.start()
  const live = []
  b.channel.onMessage((e) => live.push(e))
  await a.channel.send('<script>x</script>', { name: 'Ann' })
  await until(() => live.length === 1, 'delivery')
  assert.equal(live[0].text, '<script>x</script>')
  assert.equal(live[0].history, false)
  assert.equal(a.channel.messages().length, 1)
  assert.equal(a.channel.messages()[0].own, true)
  assert.equal(room.packets.length, 1)
})

test('forged, tampered, wrong-context and malformed room packets are dropped', async () => {
  const room = new FakeRoom()
  const a = await peer(room)
  const evil = await newIdentity()
  await a.transport.start()
  const good = await signChat(evil, ctx, { seq: Date.now(), name: 'E', text: 'real' })
  const other = await signChat(evil, chatContext('elsewhere'), { seq: Date.now() + 1, name: 'E', text: 'ctx' })
  room.push([
    { m: good.m, s: '0'.repeat(128) },
    { m: good.m.replace('real', 'fake'), s: good.s },
    other,
    { m: 'junk', s: 'x' },
    { m: good.m },
  ])
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(a.channel.messages().length, 0)
  assert.ok(a.channel.stats.rejected >= 3)
  room.push([good])
  await until(() => a.channel.messages().length === 1, 'valid one shown')
})

test('mute/block apply to world messages', async () => {
  const room = new FakeRoom()
  const a = await peer(room)
  const b = await peer(room)
  await a.transport.start()
  await b.transport.start()
  const blocked = new Set([b.identity.pk])
  a.channel.setPreferences({ isBlocked: (pk) => blocked.has(pk), filterReason: ({ author }) => (blocked.has(author) ? 'blocked' : null) })
  await b.channel.send('hello', { name: 'B' })
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(a.channel.messages().length, 0)
  assert.equal(a.channel.stats.dropped, 1)
})

test('offline: publish fails fast without queueing, throttle or history side effects', async () => {
  const room = new FakeRoom()
  room.failOpen = true
  const a = await peer(room)
  await a.transport.start()
  assert.equal(a.transport.status, 'offline')
  assert.equal(a.timers.length, 1)
  assert.equal(a.timers[0].ms, 100)
  await assert.rejects(a.channel.send('hi', { name: 'A' }), { code: 'OFFLINE' })
  assert.equal(a.channel.messages().length, 0)
  assert.equal(a.channel.throttle.times.length, 0)
  assert.equal(room.packets.length, 0)
  // Retry timer fires once the node is back: status flips and sending works.
  room.failOpen = false
  a.timers.shift().fn()
  await until(() => a.transport.status === 'connected', 'reconnected')
  await a.channel.send('back', { name: 'A' })
  assert.equal(room.packets.length, 1)
})

test('dropped socket goes offline, backs off, reconnects and reloads history', async () => {
  const room = new FakeRoom()
  const a = await peer(room)
  const b = await peer(room)
  await a.transport.start()
  await b.transport.start()
  room.drop()
  assert.equal(a.transport.status, 'offline')
  assert.equal(b.transport.status, 'offline')
  await assert.rejects(a.channel.send('x', { name: 'A' }), { code: 'OFFLINE' })
  const missed = await signChat(b.identity, ctx, { seq: Date.now(), name: 'B', text: 'while away' })
  room.packets.push(missed)
  a.timers.shift().fn()
  await until(() => a.transport.status === 'connected', 'a back')
  await until(() => a.channel.messages().some((m) => m.text === 'while away'), 'caught up')
  assert.equal(a.channel.messages().find((m) => m.text === 'while away').history, true)
})

test('sends into a quiet room by staying inside the contract future window', async () => {
  const room = new FakeRoom()
  room.futureWindowMs = 300_000
  const old = await newIdentity()
  let nowMs = 1_700_000_100_000
  room.packets.push(await signChat(old, ctx, { seq: nowMs, name: 'Old', text: 'old' }))
  // Eight quiet hours later the room head is far behind wall-clock time.
  nowMs += 8 * 60 * 60 * 1000
  const identity = await newIdentity()
  const timers = []
  const transport = new WorldChatTransport({
    key: 'k',
    open: room.open,
    timeoutMs: 500,
    backoff: { delayMs: (n) => 100 * 2 ** n },
    setTimeoutFn: (fn, ms) => (timers.push({ fn, ms }), timers.length),
    clearTimeoutFn: () => {},
  })
  const channel = new ChatChannel({ context: ctx, identity, transport, now: () => nowMs })
  await transport.start()
  await channel.send('after quiet', { name: 'A' })
  assert.equal(room.packets.length, 2)
  // Steady sends past the contract burst window keep working at real-time pace.
  for (let i = 0; i < 6; i++) {
    nowMs += 10_000
    await channel.send('m' + i, { name: 'A' })
  }
  assert.equal(room.packets.length, 8)
  channel.close()
})

test('rejected update surfaces SEND_FAILED and frees the throttle slot', async () => {
  const room = new FakeRoom()
  const a = await peer(room)
  await a.transport.start()
  room.failSend = true
  await assert.rejects(a.channel.send('x', { name: 'A' }), (e) => e instanceof ChatError && e.code === 'SEND_FAILED')
  assert.equal(a.channel.messages().length, 0)
  room.failSend = false
  await a.channel.send('x', { name: 'A' }) // not throttled by the failed attempt
  assert.equal(room.packets.length, 1)
})

test('close stops retries and detaches', async () => {
  const room = new FakeRoom()
  const a = await peer(room)
  await a.transport.start()
  a.channel.close()
  assert.equal(a.transport.status, 'idle')
  assert.equal(room.conns.size, 0)
  await a.transport.start()
  assert.equal(room.conns.size, 0)
})

test('store wires a World channel for shared sessions only, never into exports', async () => {
  const room = new FakeRoom()
  const gameWorld = new MockContractWorld()
  const base = (shared) => ({
    domain: 'freeworld/v1/archipelago',
    key: gameWorld.key,
    wasmBytes: fs.readFileSync('artifacts/wasm/engine.wasm'),
    indexedDB: createFakeIndexedDB(),
    location: { pathname: '/v1/contract/web/' + gameWorld.key, protocol: 'http:', host: '127.0.0.1:7510' },
    window: new EventTarget(),
    BroadcastChannel: false,
    openTransport: gameWorld.openTransport,
    timeoutMs: 300,
    healthIntervalMs: 100000,
    unrefTimers: true,
    shared,
    chat: { worldKey: 'WorldKey', openWorld: (_url, _key, handlers) => room.open(handlers) },
  })
  const solo = await session(() => {}, () => {}, base(false))
  assert.equal(solo.worldChat, null)
  solo.close()
  const shared = await session(() => {}, () => {}, base(true))
  assert.ok(shared.worldChat)
  await until(() => shared.worldChat.status === 'connected', 'world connected')
  const before = shared.export()
  await shared.worldChat.send('over the world', { name: 'Zed' })
  assert.equal(room.packets.length, 1)
  assert.equal(shared.export(), before)
  assert.equal(shared.export().includes('over the world'), false)
  shared.close()
  assert.equal(shared.worldChat.transport.status, 'idle')
})

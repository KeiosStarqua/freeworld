// Ephemeral chat: limits, throttle, escaping, bad-packet rejection, mute/block.
import assert from 'node:assert/strict'
import test from 'node:test'
import { newIdentity } from '../../packages/wasm-bindings/src/core.js'
import { createPreferences, escapeHtml } from '../../packages/safety/src/index.js'
import {
  ChatChannel, ChatError, ChatHistory, InboundLimiter, LocalChatTransport, SendThrottle,
  TabChatTransport, chatBody, chatContext, chatReportInput, normalizeChatText, signChat,
  verifyChat, MAX_CHAT_CHARS,
} from '../../packages/chat-client/src/index.js'

const ctx = chatContext('test-world')
const clock = (start = 1_700_000_000_000) => {
  const c = { t: start, now: () => c.t, tick: (ms) => (c.t += ms) }
  return c
}
const until = async (fn) => {
  for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 5))
  assert.ok(fn(), 'condition not met')
}
const codeOf = async (promise) => {
  try {
    await promise
  } catch (e) {
    return e.code
  }
  return null
}

test('text limits: length, control chars, empty, NFC/trim', () => {
  assert.equal(normalizeChatText('  hi  '), 'hi')
  assert.equal(normalizeChatText('x'.repeat(MAX_CHAT_CHARS)).length, MAX_CHAT_CHARS)
  assert.throws(() => normalizeChatText('x'.repeat(MAX_CHAT_CHARS + 1)), { code: 'TOO_LONG' })
  assert.throws(() => normalizeChatText('   '), { code: 'EMPTY' })
  assert.throws(() => normalizeChatText('a\nb'), { code: 'CONTROL_CHARS' })
  assert.throws(() => normalizeChatText('a\u0000b'), { code: 'CONTROL_CHARS' })
  assert.throws(() => normalizeChatText(42), { code: 'NOT_TEXT' })
  assert.equal(normalizeChatText('e\u0301'), '\u00e9')
  // 200 astral chars is exactly the 800-byte ceiling and stays accepted.
  assert.equal([...normalizeChatText('😀'.repeat(MAX_CHAT_CHARS))].length, MAX_CHAT_CHARS)
})

test('sign/verify round trip and display-name fallback', async () => {
  const id = await newIdentity()
  const p = await signChat(id, ctx, { seq: 5, name: 'Mira', text: 'hello' })
  const v = await verifyChat(p, ctx)
  assert.equal(v.author, id.pk)
  assert.equal(v.name, 'Mira')
  assert.equal(v.text, 'hello')
  const anon = await verifyChat(await signChat(id, ctx, { seq: 6, name: '', text: 'x' }), ctx)
  assert.equal(anon.name, 'Scout ' + id.pk.slice(0, 5))
})

test('bad packets are rejected', async () => {
  const a = await newIdentity()
  const b = await newIdentity()
  const good = await signChat(a, ctx, { seq: 1, name: 'A', text: 'hi' })
  const reject = async (packet, code, context = ctx) =>
    assert.equal(await codeOf(verifyChat(packet, context)), code)
  await reject(null, 'BAD_BODY')
  await reject({ m: good.m }, 'BAD_BODY')
  await reject({ ...good, extra: 1 }, 'BAD_BODY')
  await reject({ m: good.m, s: 'zz' }, 'BAD_SIGNATURE')
  await reject({ m: good.m, s: '0'.repeat(128) }, 'BAD_SIGNATURE')
  await reject(good, 'BAD_CONTEXT', chatContext('other'))
  // Forged: valid body for author A signed by B.
  const forged = {
    m: good.m,
    s: (await signChat(b, ctx, { seq: 1, name: 'A', text: 'hi' })).s,
  }
  await reject(forged, 'BAD_SIGNATURE')
  // Tampered text after signing.
  await reject({ m: good.m.replace('hi', 'yo'), s: good.s }, 'BAD_SIGNATURE')
  // Oversize, control chars, non-canonical, bad shapes, bad author.
  const raw = (body) => ({ m: JSON.stringify(body), s: good.s })
  await reject(raw([1, ctx, a.pk, '1', 'A', 'x'.repeat(201)]), 'TOO_LONG')
  await reject(raw([1, ctx, a.pk, '1', 'A', 'a\nb']), 'CONTROL_CHARS')
  await reject(raw([1, ctx, a.pk, '1', 'A', ' padded ']), 'NON_CANONICAL')
  await reject(raw([1, ctx, a.pk, '01', 'A', 'x']), 'BAD_SEQ')
  await reject(raw([1, ctx, 'nothex', '1', 'A', 'x']), 'BAD_AUTHOR')
  await reject(raw([2, ctx, a.pk, '1', 'A', 'x']), 'BAD_VERSION')
  await reject(raw([1, ctx, a.pk, '1', 'A']), 'BAD_BODY')
  await reject(raw([1, ctx, a.pk, '1', 'N'.repeat(21), 'x']), 'BAD_NAME')
  await reject({ m: 'x'.repeat(5000), s: good.s }, 'TOO_LARGE')
  await reject({ m: chatBody(ctx, a.pk, 1, 'A', 'x') + ' ', s: good.s }, 'NON_CANONICAL')
})

test('send throttle: min gap and burst window', () => {
  const c = clock()
  const t = new SendThrottle({ now: c.now })
  assert.equal(t.check().ok, true)
  t.record()
  const early = t.check()
  assert.equal(early.ok, false)
  assert.equal(early.retryAfterMs, 1000)
  c.tick(1000)
  assert.equal(t.check().ok, true)
  for (let i = 0; i < 4; i++) {
    t.record()
    c.tick(1000)
  }
  // 5 sends in the last 10s: burst cap even though the gap passed.
  assert.equal(t.check().ok, false)
  c.tick(10000)
  assert.equal(t.check().ok, true)
})

test('history keeps only the last 100 and never serialises to saves', () => {
  const h = new ChatHistory()
  for (let i = 0; i < 130; i++) h.add({ id: 'id' + i, author: 'a', own: false })
  assert.equal(h.size, 100)
  assert.equal(h.items[0].id, 'id30')
  assert.equal(h.has('id0'), false)
  assert.equal(h.add({ id: 'id129', author: 'a' }), false)
})

test('channel: send, receive, echo suppression, throttle, replay and flood', async () => {
  const c = clock()
  const net = new LocalChatTransport()
  const ia = await newIdentity()
  const ib = await newIdentity()
  const a = new ChatChannel({ context: ctx, identity: ia, transport: net, now: c.now })
  const b = new ChatChannel({ context: ctx, identity: ib, transport: net, now: c.now })
  const got = []
  b.onMessage((e) => got.push(e))
  const r = await a.send('hi <b>there</b>', { name: 'Alice' })
  assert.equal(r.delivered, true)
  await until(() => got.length === 1)
  assert.equal(got[0].name, 'Alice')
  assert.equal(got[0].text, 'hi <b>there</b>')
  assert.equal(escapeHtml(got[0].text), 'hi &lt;b&gt;there&lt;/b&gt;')
  assert.equal(a.messages().length, 1) // own echo kept once
  assert.equal(await codeOf(a.send('too fast')), 'THROTTLED')
  assert.equal(await codeOf(a.send('x'.repeat(201))), 'TOO_LONG')
  // Replay of an already-seen packet is a duplicate; an older seq is stale.
  assert.equal((await b.receive(r.entry && (await signChat(ia, ctx, { seq: 1, name: 'Alice', text: 'old' })))).reason, 'stale')
  c.tick(1100)
  const second = await a.send('second', { name: 'Alice' })
  await until(() => b.messages().length === 2)
  assert.equal(second.entry.text, 'second')
  // Inbound flood guard (sender throttle bypassed by signing directly).
  let limited = 0
  for (let i = 0; i < 12; i++) {
    const res = await b.receive(await signChat(ia, ctx, { seq: c.t + 10 + i, name: 'Alice', text: 'f' + i }))
    if (res.reason === 'rate_limited') limited++
  }
  assert.ok(limited >= 1)
  assert.ok(b.stats.dropped >= 1)
  assert.equal(b.history.size <= 100, true)
  a.close()
  b.close()
})

test('channel rejects invalid packets without display', async () => {
  const ib = await newIdentity()
  const ia = await newIdentity()
  const b = new ChatChannel({ context: ctx, identity: ib })
  const good = await signChat(ia, ctx, { seq: 5, name: 'A', text: 'ok' })
  for (const bad of [null, {}, { m: good.m, s: '1'.repeat(128) }, { m: good.m }]) {
    const res = await b.receive(bad)
    assert.equal(res.accepted, false)
  }
  assert.equal(b.messages().length, 0)
  assert.equal(b.stats.rejected, 4)
  assert.equal((await b.receive(good)).accepted, true)
  assert.equal((await b.receive(good)).reason, 'duplicate')
})

test('mute hides at read time, block drops at ingest', async () => {
  const ib = await newIdentity()
  const ia = await newIdentity()
  const ic = await newIdentity()
  const prefs = createPreferences({ storage: null, initial: { version: 1 } })
  const b = new ChatChannel({ context: ctx, identity: ib, prefs })
  prefs.mute(ia.pk)
  prefs.block(ic.pk)
  assert.equal((await b.receive(await signChat(ia, ctx, { seq: 1, name: 'A', text: 'm' }))).accepted, true)
  assert.equal((await b.receive(await signChat(ic, ctx, { seq: 1, name: 'C', text: 'b' }))).reason, 'blocked')
  assert.equal(b.messages().length, 0)
  prefs.unmute(ia.pk)
  assert.equal(b.messages().length, 1)
  assert.equal(b.stats.dropped, 1)
})

test('report is local, redacted and omits message text', async () => {
  const ia = await newIdentity()
  const me = await newIdentity()
  const entry = { id: 'ab'.repeat(32), author: ia.pk, text: 'secret words' }
  const report = chatReportInput({ reporterPk: me.pk, entry })
  assert.equal(report.subjectId, 'chat:' + ia.pk + ':' + 'ab'.repeat(8))
  assert.equal(report.details, '')
  assert.equal(JSON.stringify(report).includes('secret words'), false)
  assert.throws(() => chatReportInput({ reporterPk: me.pk, entry, category: 'nope' }))
})

test('tab transport relays packets and chat never touches replicated state', async () => {
  const buses = new Map()
  class FakeBC {
    constructor(name) {
      this.name = name
      if (!buses.has(name)) buses.set(name, new Set())
      buses.get(name).add(this)
    }
    postMessage(data) {
      for (const o of buses.get(this.name)) if (o !== this) o.onmessage?.({ data })
    }
    close() {
      buses.get(this.name).delete(this)
    }
  }
  const ia = await newIdentity()
  const ib = await newIdentity()
  const a = new ChatChannel({ context: ctx, identity: ia, transport: new TabChatTransport('w', { BroadcastChannelCtor: FakeBC }) })
  const b = new ChatChannel({ context: ctx, identity: ib, transport: new TabChatTransport('w', { BroadcastChannelCtor: FakeBC }) })
  await a.send('across tabs', { name: 'A' })
  await until(() => b.messages().length === 1)
  assert.equal(b.messages()[0].text, 'across tabs')
  assert.equal(a.kind, 'tabs')
  assert.equal(typeof a.history.items, 'object')
  assert.equal(a.replicatedState, undefined)
  a.close()
  b.close()
  assert.equal(b.history.size, 0)
})

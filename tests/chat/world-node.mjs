// Live local-node integration for the World channel (not part of `node --test`).
// Driven by scripts/freenet/test-chat-node.sh: FW_PORT, bin/worldchat.* published.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { openTransport } from '../../packages/freenet-client/src/network.js'
import { newIdentity } from '../../packages/wasm-bindings/src/core.js'
import {
  ChatChannel, WORLD_ROOM, WorldChatTransport, chatContext, signChat,
} from '../../packages/chat-client/src/index.js'

const key = fs.readFileSync('artifacts/keys/worldchat.id', 'utf8').trim()
const url = 'ws://127.0.0.1:' + process.env.FW_PORT + '/v1/contract/command'
const ctx = chatContext(WORLD_ROOM)
const until = async (fn, label) => {
  for (let i = 0; i < 150 && !fn(); i++) await new Promise((r) => setTimeout(r, 100))
  assert.ok(fn(), 'timed out: ' + label)
}
async function client(name) {
  const identity = await newIdentity()
  const transport = new WorldChatTransport({
    key,
    timeoutMs: 8000,
    open: (handlers) => openTransport(url, key, handlers, { timeoutMs: 8000 }),
  })
  const channel = new ChatChannel({ context: ctx, identity, transport })
  await transport.start()
  assert.equal(transport.status, 'connected', name + ' connects')
  return { identity, transport, channel, name }
}

const alice = await client('alice')
const bob = await client('bob')
await alice.channel.send('hello world from alice', { name: 'Alice' })
await until(() => bob.channel.messages().some((m) => m.text === 'hello world from alice'), 'bob sees alice')
console.log('OK: live message delivered to a second client')

await new Promise((r) => setTimeout(r, 1100))
await bob.channel.send('hi alice <b>x</b>', { name: 'Bob' })
await until(() => alice.channel.messages().some((m) => m.text === 'hi alice <b>x</b>'), 'alice sees bob')
assert.equal(alice.channel.messages().filter((m) => m.own).length, 1)
console.log('OK: reply delivered, own lines marked')

// Late joiner receives room history without it counting as a burst/unread.
const carol = await client('carol')
await until(() => carol.channel.messages().length >= 2, 'carol history')
assert.ok(carol.channel.messages().every((m) => m.history === true))
console.log('OK: late joiner loads history')

// Contract rejects forged and oversized packets (bypassing the client).
const good = await signChat(alice.identity, ctx, { seq: Date.now() + 5000, name: 'Alice', text: 'forged?' })
const forged = { m: good.m, s: '0'.repeat(128) }
const raw = await openTransport(url, key, {}, { timeoutMs: 8000 })
await assert.rejects(raw.send([forged]))
const before = (await raw.read()).packets.length
const burst = []
for (let i = 0; i < 6; i++) {
  burst.push(await signChat(carol.identity, ctx, { seq: Date.now() + 100 + i, name: 'Carol', text: 'b' + i }))
}
await assert.rejects(raw.send(burst), undefined, 'burst over the per-author limit is rejected')
assert.equal((await raw.read()).packets.length, before)
console.log('OK: node/contract rejected forged signature and burst')

// Offline behaviour: closing the socket flips status and publish throws.
alice.transport.client.close()
alice.transport._lost(Object.assign(Error('closed'), { code: 'CLOSED' }))
assert.equal(alice.transport.status, 'offline')
await assert.rejects(alice.channel.send('nope', { name: 'Alice' }), { code: 'OFFLINE' })
console.log('OK: offline send fails fast, nothing queued')
for (const c of [alice, bob, carol]) c.channel.close()
raw.close()
console.log('World channel node integration passed')
process.exit(0)

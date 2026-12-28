// Store integration: chat is exposed on the session, uses an injected
// transport, and never appears in map exports or the durable event list.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { createFakeIndexedDB } from '../sync/fake-indexeddb.mjs'
import { MockContractWorld } from '../sync/mock-world.mjs'
import { session } from '../../packages/world-client/src/store.js'
import { LocalChatTransport } from '../../packages/chat-client/src/index.js'

const domain = 'freeworld/v1/archipelago'
const wasmBytes = fs.readFileSync('artifacts/wasm/engine.wasm')

function options(world, extra = {}) {
  return {
    domain,
    key: world.key,
    wasmBytes,
    indexedDB: createFakeIndexedDB(),
    location: { pathname: '/v1/contract/web/' + world.key, protocol: 'http:', host: '127.0.0.1:7510' },
    window: new EventTarget(),
    BroadcastChannel: false,
    openTransport: world.openTransport,
    timeoutMs: 300,
    healthIntervalMs: 100000,
    unrefTimers: true,
    ...extra,
  }
}
const until = async (fn) => {
  for (let i = 0; i < 400 && !fn(); i++) await new Promise((r) => setTimeout(r, 5))
  assert.ok(fn(), 'condition not met')
}

test('solo session has an inert local chat transport', async () => {
  const world = new MockContractWorld()
  const store = await session(() => {}, () => {}, options(world, { shared: false }))
  assert.equal(store.shared, false)
  assert.equal(store.chat.kind, 'local')
  store.close()
})

test('shared sessions chat over the injected transport; export has no chat', async () => {
  const world = new MockContractWorld()
  const net = new LocalChatTransport()
  const a = await session(() => {}, () => {}, options(world, { shared: true, chat: { transport: net } }))
  const b = await session(() => {}, () => {}, options(world, { shared: true, chat: { transport: net } }))
  const before = a.export()
  await a.chat.send('<img src=x onerror=alert(1)>', { name: 'Ann' })
  await until(() => b.chat.messages().length === 1)
  assert.equal(b.chat.messages()[0].text, '<img src=x onerror=alert(1)>')
  assert.equal(b.chat.messages()[0].name, 'Ann')
  assert.equal(a.export(), before)
  assert.equal(a.export().includes('onerror'), false)
  a.close()
  b.close()
  assert.equal(a.chat.history.size, 0)
})

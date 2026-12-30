import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { createGameRuntime } from '../../packages/game-runtime/src/index.ts'
import {
  defaultWorld,
  encodePresenceParams,
  encodeParams,
  gameParams,
  toHex,
  type WorldStorageNodeLike,
} from '../../packages/world-storage/src/index.ts'

const gameContractWasm = fs.readFileSync('artifacts/wasm/world-storage-game.wasm')
const ws1EngineWasm = fs.readFileSync('artifacts/wasm/world-storage-engine.wasm')
const worldgenWasm = fs.readFileSync('artifacts/wasm/worldgen.wasm')
const presenceWasm = new Uint8Array(fs.readFileSync('artifacts/wasm/world-presence.wasm'))

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => map.set(k, String(v)),
    removeItem: (k: string) => map.delete(k),
  }
}

function fakeRenderer(options: any) {
  const info = {
    target: [0, 7],
    resource: 1,
    height: 1,
    pos: [0, 8],
    dir: 0,
    yaw: 0,
    peers: [],
    travelers: [],
    distance: 1.2,
  }
  return {
    options,
    info: () => info,
    set: () => {},
    start: () => {},
    stop: () => {},
    moveKey: () => {},
    stick: { x: 0, z: 0 },
    drawMap: () => {},
    goToPeer: () => true,
    go: () => {},
    zoom: () => {},
    goHome: () => true,
    stats: () => ({ chunks: { chunks: 0 }, quality: { name: 'high' }, reducedMotion: false }),
    getQuality: () => ({ level: 0, name: 'high', manual: false }),
    setQuality: () => ({}),
    setKeymap: () => ({}),
    setReducedMotion: () => true,
    dispose: () => {},
  }
}

function makeNode() {
  const states = new Map<string, Uint8Array>()
  const subscribeCalls: Array<{ wasm: Uint8Array; params: Uint8Array }> = []
  const state = { unsubCalls: 0, closed: 0 }
  const node: WorldStorageNodeLike = {
    async get(_wasm, params) {
      const value = states.get(toHex(params))
      return value ? Uint8Array.from(value) : null
    },
    async put(_wasm, params, bytes) {
      states.set(toHex(params), Uint8Array.from(bytes))
    },
    async update(_wasm, params, delta) {
      const key = toHex(params)
      const current = states.get(key)
      if (!current) throw Error('contract not found')
      const parsed = JSON.parse(new TextDecoder().decode(delta))
      const existing = JSON.parse(new TextDecoder().decode(current))
      const events = Array.isArray(existing?.events) ? existing.events : []
      const incoming = Array.isArray(parsed) ? parsed : parsed?.events ?? []
      for (const packet of incoming) {
        const index = events.findIndex((e: any) => e.m === packet.m)
        if (index >= 0) events[index] = packet
        else events.push(packet)
      }
      states.set(key, new TextEncoder().encode(JSON.stringify({ events })))
    },
    async subscribe(wasm, params) {
      subscribeCalls.push({ wasm, params: Uint8Array.from(params) })
      return async () => {
        state.unsubCalls++
      }
    },
    async close() {
      state.closed++
    },
  }
  return { node, states, subscribeCalls, state }
}

async function waitFor(predicate: () => boolean, label: string, ms = 3000) {
  const deadline = Date.now() + ms
  while (!predicate()) {
    if (Date.now() > deadline) throw Error('timed out waiting for ' + label)
    await new Promise((r) => setTimeout(r, 5))
  }
}

async function boot(options: { presence?: boolean; node: WorldStorageNodeLike }) {
  const runtime = createGameRuntime({
    ports: {
      worldMode: 'ws1',
      ws1: {
        gameContractWasm: new Uint8Array(gameContractWasm),
        engineWasm: new Uint8Array(ws1EngineWasm),
        worldgenWasm: new Uint8Array(worldgenWasm),
        ...(options.presence ? { presenceContractWasm: presenceWasm } : {}),
        node: options.node,
      },
      storage: memoryStorage(),
      clock: {
        now: () => 1700000000000,
        setInterval: () => 1,
        clearInterval: () => {},
      },
      location: {
        pathname: '/v1/contract/web/test/',
        protocol: 'http:',
        host: 'node.test',
        search: '',
      },
      createRenderer: (o) => fakeRenderer(o) as never,
      session: {
        skipLegacy: true,
        unrefTimers: true,
        healthIntervalMs: 100000,
        timeoutMs: 50,
        openTransport: async () => {
          throw Error('node unavailable')
        },
      } as never,
    },
  })
  runtime.attachRenderer('canvas')
  return runtime
}

test('shared WSv1 runtime wires the real presence contract transport when WASM is present', async () => {
  const { node, subscribeCalls, state } = makeNode()
  const runtime = await boot({ presence: true, node })
  try {
    await runtime.start()
    const world = defaultWorld()
    const session = runtime.session!
    assert.ok(session)
    await session.heartbeat([0, 0], 0)
    await waitFor(() => subscribeCalls.length >= 9, 'presence subscriptions')
    assert.equal(subscribeCalls.length, 9)
    for (const call of subscribeCalls) {
      assert.equal(call.wasm, presenceWasm)
    }
    const origin = encodePresenceParams({
      worldIdPrefix16: toHex(world.worldId).slice(0, 16),
      epoch: world.epoch,
      realm: 'haven',
      rx: 0,
      rz: 0,
    })
    assert.ok(
      subscribeCalls.some((call) => toHex(call.params) === toHex(origin)),
      'subscribed to origin region presence contract params',
    )
    // Injected node is never closed by the runtime.
    assert.equal(state.closed, 0)
  } finally {
    runtime.dispose()
  }
  await waitFor(() => state.unsubCalls >= 9, 'transport unsubscribe on dispose')
  assert.equal(state.closed, 0)
})

test('shared WSv1 runtime falls back when presence contract WASM is missing', async () => {
  const { node, subscribeCalls } = makeNode()
  const runtime = await boot({ presence: false, node })
  try {
    await runtime.start()
    const session = runtime.session!
    assert.ok(session)
    await session.heartbeat([0, 0], 0)
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(subscribeCalls.length, 0)
    assert.ok(session.regionalPresence, 'fallback regional manager still exists')
  } finally {
    runtime.dispose()
  }
})

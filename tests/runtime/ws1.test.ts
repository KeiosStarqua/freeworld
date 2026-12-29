import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createGameRuntime } from '../../packages/game-runtime/src/index.ts'
import {
  codeHash,
  contractKeyBase58,
  defaultWorld,
  deriveWorldForIdentity,
  encodeParams,
  gameDomain,
  gameParams,
} from '../../packages/world-storage/src/index.ts'

const legacyDomain = 'freeworld/v1/archipelago'
const legacyKey = '4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3'
const legacyWasm = fs.readFileSync('artifacts/wasm/engine.wasm')
const gameContractWasm = fs.readFileSync('artifacts/wasm/world-storage-game.wasm')
const ws1EngineWasm = fs.readFileSync('artifacts/wasm/world-storage-engine.wasm')
const worldgenWasm = fs.readFileSync('artifacts/wasm/worldgen.wasm')

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

function fakeRenderer(options) {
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
  const renderer = {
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
  return renderer
}

async function boot() {
  const renderers = []
  const runtime = createGameRuntime({
    ports: {
      worldMode: 'ws1',
      ws1: {
        gameContractWasm: new Uint8Array(gameContractWasm),
        engineWasm: new Uint8Array(ws1EngineWasm),
        worldgenWasm: new Uint8Array(worldgenWasm),
      },
      storage: memoryStorage(),
      clock: {
        now: () => 1700000000000,
        setInterval: () => 1,
        clearInterval: () => {},
      },
      location: { pathname: '/', protocol: 'http:', host: '127.0.0.1:8080', search: '' },
      createRenderer: (options) => {
        const renderer = fakeRenderer(options)
        renderers.push(renderer)
        return renderer
      },
      session: {
        domain: legacyDomain,
        key: legacyKey,
        wasmBytes: legacyWasm,
        skipLegacy: true,
        unrefTimers: true,
        healthIntervalMs: 100000,
      },
    },
  })
  runtime.attachRenderer('canvas')
  return { runtime, renderers }
}

test('default ws1 session uses shared default world and stream renderer', async () => {
  const { runtime, renderers } = await boot()
  try {
    await runtime.start()
    const state = runtime.store.getState()
    assert.equal(state.status, 'ready')
    assert.equal(state.worldInfo?.kind, 'ws1')
    const pk = runtime.session?.pk || ''
    assert.match(pk, /^[0-9a-f]{64}$/)
    const world = defaultWorld()
    assert.equal(runtime.session?.domain, gameDomain(world.worldId, world.epoch))
    assert.equal(
      runtime.session?.key,
      contractKeyBase58(
        codeHash(new Uint8Array(gameContractWasm)),
        encodeParams(gameParams(world.worldId, world.epoch, world.owner)),
      ),
    )
    assert.match(runtime.session?.domain || '', /^freeworld\/v1\/ws1-/)
    const identityWorld = deriveWorldForIdentity(pk)
    assert.notDeepEqual(world.worldId, identityWorld.worldId)
    assert.notEqual(runtime.session?.domain, gameDomain(identityWorld.worldId, identityWorld.epoch))
    const renderer = renderers[0]
    assert.ok(renderer?.options?.stream, 'stream renderer options passed')
    const chunk = await renderer.options.stream.loadChunk(0, 0)
    assert.equal(chunk.size, 32)
    assert.equal(chunk.halo, 33)
    assert.equal(chunk.heights.length, 1089)
    assert.equal(chunk.heights.length, 33 * 33)
    // Shared spawn tile (0, 0) must be dry land with trees nearby.
    assert.ok((chunk.heights[0] ?? 0) > 0, 'origin spawn tile is land')
    assert.notEqual(chunk.materials[0], 0, 'origin spawn tile is not water')
    assert.ok(
      chunk.entities.some((e) => e.template === 5 || e.template === 6),
      'trees exist in the origin chunk',
    )
  } finally {
    runtime.dispose()
  }
})

test('legacy v1 fallback warns that it is unmaintained and can return to ws1', async () => {
  const { runtime } = await boot()
  try {
    await runtime.start()
    assert.equal(runtime.store.getState().worldInfo?.kind, 'ws1')
    await runtime.commands.chooseStart('legacy')
    const legacy = runtime.store.getState()
    assert.equal(legacy.worldInfo?.kind, 'v1')
    assert.equal(runtime.session?.domain, legacyDomain)
    assert.match(legacy.notice?.message || legacy.announcement?.message || '', /no longer maintained/i)
    await runtime.commands.useWorldStorage()
    assert.equal(runtime.store.getState().worldInfo?.kind, 'ws1')
    assert.match(runtime.session?.domain || '', /^freeworld\/v1\/ws1-/)
  } finally {
    runtime.dispose()
  }
})

test('different traveler identities boot into the same default world', async () => {
  const a = await boot()
  const b = await boot()
  try {
    await a.runtime.start()
    await b.runtime.start()
    const pkA = a.runtime.session?.pk || ''
    const pkB = b.runtime.session?.pk || ''
    assert.match(pkA, /^[0-9a-f]{64}$/)
    assert.match(pkB, /^[0-9a-f]{64}$/)
    assert.notEqual(pkA, pkB)
    const world = defaultWorld()
    for (const runtime of [a.runtime, b.runtime]) {
      assert.equal(runtime.session?.domain, gameDomain(world.worldId, world.epoch))
      assert.equal(
        runtime.session?.key,
        contractKeyBase58(
          codeHash(new Uint8Array(gameContractWasm)),
          encodeParams(gameParams(world.worldId, world.epoch, world.owner)),
        ),
      )
    }
    assert.equal(a.runtime.session?.domain, b.runtime.session?.domain)
    assert.equal(a.runtime.session?.key, b.runtime.session?.key)
  } finally {
    a.runtime.dispose()
    b.runtime.dispose()
  }
})

import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { createGameRuntime } from '../../packages/game-runtime/src/index.ts'
import {
  TERRAIN_LAYERS,
  decodeEntityState,
  decodeParams,
  decodeTerrainState,
  defaultWorld,
  encodeEntityState,
  encodeTerrainState,
  fromHex,
  mergeEntity,
  mergeTerrain,
  newIdentity,
  toHex,
  type WorldStorageNodeLike,
} from '../../packages/world-storage/src/index.ts'

const gameContractWasm = fs.readFileSync('artifacts/wasm/world-storage-game.wasm')
const ws1EngineWasm = fs.readFileSync('artifacts/wasm/world-storage-engine.wasm')
const worldgenWasm = fs.readFileSync('artifacts/wasm/worldgen.wasm')
const terrainWasm = fs.readFileSync('artifacts/wasm/world-storage-terrain.wasm')
const entityWasm = fs.readFileSync('artifacts/wasm/world-storage-entities.wasm')

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => map.set(k, String(v)),
    removeItem: (k: string) => map.delete(k),
  }
}

function fakeRenderer() {
  const info = {
    target: [0, 7] as [number, number],
    resource: 1,
    height: 1,
    pos: [0, 8] as [number, number],
    dir: 0,
    yaw: 0,
    peers: [],
    travelers: [],
    distance: 1.2,
  }
  return {
    options: {},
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

function makeContractNode(options: { failUpdate?: boolean } = {}) {
  const store = new Map<string, Uint8Array>()
  const node: WorldStorageNodeLike = {
    async get(_wasm, params) {
      const key = toHex(params)
      const state = store.get(key)
      return state ? Uint8Array.from(state) : null
    },
    async put(_wasm, params, state) {
      store.set(toHex(params), Uint8Array.from(state))
    },
    async update(_wasm, params, delta) {
      if (options.failUpdate) throw Error('Freenet update rejected')
      const key = toHex(params)
      const kind = decodeParams(params).kind
      const existing = store.get(key)
      if (kind === 3) {
        const remote = existing ? decodeTerrainState(existing) : []
        const incoming = decodeTerrainState(delta)
        store.set(key, encodeTerrainState(mergeTerrain(remote, incoming)))
      } else if (kind === 4) {
        const remote = existing ? decodeEntityState(existing, 64) : []
        const incoming = decodeEntityState(delta, 64)
        store.set(key, encodeEntityState(mergeEntity(remote, incoming)))
      } else {
        store.set(key, Uint8Array.from(delta))
      }
    },
    async subscribe() {
      return async () => {}
    },
    close: () => {},
  }
  return { node, store }
}

test('runtime world editor writes terrain and entity records when identity is a writer', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const { node, store } = makeContractNode()
  const runtime = createGameRuntime({
    ports: {
      worldMode: 'ws1',
      ws1: {
        gameContractWasm: new Uint8Array(gameContractWasm),
        engineWasm: new Uint8Array(ws1EngineWasm),
        worldgenWasm: new Uint8Array(worldgenWasm),
        terrainWasm: new Uint8Array(terrainWasm),
        entityWasm: new Uint8Array(entityWasm),
        writers: [pk],
        node,
      } as never,
      storage: memoryStorage(),
      clock: { now: () => 1700000000000, setInterval: () => 1, clearInterval: () => {} },
      location: { pathname: '/v1/contract/web/test/', protocol: 'http:', host: 'node.test', search: '' },
      createRenderer: () => fakeRenderer() as never,
      session: {
        identity: id,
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
  try {
    await runtime.start()
    const status = runtime.store.getState().worldEdit
    assert.equal(status.available, true)
    assert.equal(status.authorized, true)
    const list = await runtime.commands.editWorldTerrain({ layer: 0, value: 12 })
    assert.equal(list.ok, true)
    const list2 = await runtime.commands.editWorldEntity({ template: 5, state: 0, slot: 2 })
    assert.equal(list2.ok, true)
    assert.equal(list2.slot, 2)
    const world = defaultWorld()
    let foundTerrain = false
    let foundEntity = false
    for (const [key, bytes] of store) {
      const params = decodeParams(fromHex(key))
      if (params.kind === 3) {
        const records = decodeTerrainState(bytes)
        if (
          records.some(
            (r) =>
              r.worldId.length === world.worldId.length &&
              toHex(r.worldId) === toHex(world.worldId) &&
              r.cx === 0 &&
              r.cz === 0 &&
              r.layer === TERRAIN_LAYERS.height &&
              r.value === 12 &&
              toHex(r.writer) === id.pk,
          )
        )
          foundTerrain = true
      } else if (params.kind === 4) {
        const records = decodeEntityState(bytes, 64)
        if (records.some((r) => r.slot === 2 && r.state === 0 && toHex(r.writer) === id.pk)) {
          foundEntity = true
        }
      }
    }
    assert.equal(foundTerrain, true)
    assert.equal(foundEntity, true)
    assert.equal(runtime.store.getState().worldEdit.lastError, null)
  } finally {
    runtime.dispose()
  }
})

test('runtime world editor rejects non-writers and failed writes stay retryable', async () => {
  const id = await newIdentity()
  const world = defaultWorld()
  const { node } = makeContractNode({ failUpdate: true })
  const notWriter = createGameRuntime({
    ports: {
      worldMode: 'ws1',
      ws1: {
        gameContractWasm: new Uint8Array(gameContractWasm),
        engineWasm: new Uint8Array(ws1EngineWasm),
        worldgenWasm: new Uint8Array(worldgenWasm),
        terrainWasm: new Uint8Array(terrainWasm),
        entityWasm: new Uint8Array(entityWasm),
        writers: [world.owner],
        node,
      } as never,
      storage: memoryStorage(),
      clock: { now: () => 1700000000000, setInterval: () => 1, clearInterval: () => {} },
      location: { pathname: '/v1/contract/web/test/', protocol: 'http:', host: 'node.test', search: '' },
      createRenderer: () => fakeRenderer() as never,
      session: {
        identity: id,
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
  notWriter.attachRenderer('canvas')
  try {
    await notWriter.start()
    assert.equal(notWriter.store.getState().worldEdit.authorized, false)
    await assert.rejects(
      () => notWriter.commands.editWorldTerrain({ layer: 0, value: 12 }),
      /read-only/i,
    )
  } finally {
    notWriter.dispose()
  }

  // A writer whose remote update fails keeps the edit pending and reports the error.
  const writerId = await newIdentity()
  const writerPk = fromHex(writerId.pk)
  // Pre-seed a contract state so the writer takes the UPDATE path (which fails).
  const { node: failingNode, store } = makeContractNode({ failUpdate: true })
  const writer = createGameRuntime({
    ports: {
      worldMode: 'ws1',
      ws1: {
        gameContractWasm: new Uint8Array(gameContractWasm),
        engineWasm: new Uint8Array(ws1EngineWasm),
        worldgenWasm: new Uint8Array(worldgenWasm),
        terrainWasm: new Uint8Array(terrainWasm),
        entityWasm: new Uint8Array(entityWasm),
        writers: [writerPk],
        node: failingNode,
      } as never,
      storage: memoryStorage(),
      clock: { now: () => 1700000000000, setInterval: () => 1, clearInterval: () => {} },
      location: { pathname: '/v1/contract/web/test/', protocol: 'http:', host: 'node.test', search: '' },
      createRenderer: () => fakeRenderer() as never,
      session: {
        identity: writerId,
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
  writer.attachRenderer('canvas')
  try {
    await writer.start()
    // No remote state means PUT succeeds first; seed a second write that will UPDATE and fail.
    await writer.commands.editWorldTerrain({ layer: 0, value: 8 })
    await assert.rejects(() => writer.commands.editWorldTerrain({ layer: 0, value: 9 }))
    assert.ok(writer.store.getState().worldEdit.pendingTerrain! >= 1)
    assert.ok(store.size > 0)
  } finally {
    writer.dispose()
  }
})

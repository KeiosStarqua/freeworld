import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { createGameRuntime } from '../../packages/game-runtime/src/index.ts'
import type { Ws1PatchStatus } from '../../packages/game-runtime/src/ports.ts'
import {
  TERRAIN_LAYERS,
  decodeParams,
  defaultWorld,
  encodeParams,
  encodeTerrainState,
  fromHex,
  newIdentity,
  signTerrainRecord,
  toHex,
  type PatchReader,
  type TerrainRecord,
  type WorldStorageNodeLike,
} from '../../packages/world-storage/src/index.ts'

const gameContractWasm = fs.readFileSync('artifacts/wasm/world-storage-game.wasm')
const ws1EngineWasm = fs.readFileSync('artifacts/wasm/world-storage-engine.wasm')
const worldgenWasm = fs.readFileSync('artifacts/wasm/worldgen.wasm')
const terrainWasm = fs.readFileSync('artifacts/wasm/world-storage-terrain.wasm')
const entityWasm = fs.readFileSync('artifacts/wasm/world-storage-entities.wasm')

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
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

function makeNode(options: { fail?: boolean; delayGetMs?: number } = {}) {
  const store = new Map<string, Uint8Array>()
  const calls = { get: [] as string[], put: [] as string[], subscribe: 0 }
  const fail = () => Error('Freenet disconnected')
  const node: WorldStorageNodeLike = {
    async get(_wasm, params) {
      if (options.fail) throw fail()
      if (options.delayGetMs) await new Promise((r) => setTimeout(r, options.delayGetMs))
      const key = toHex(params)
      calls.get.push(key)
      const state = store.get(key)
      return state ? Uint8Array.from(state) : null
    },
    async put(_wasm, params, state) {
      if (options.fail) throw fail()
      const key = toHex(params)
      calls.put.push(key)
      store.set(key, Uint8Array.from(state))
    },
    async update(_wasm, params, _delta) {
      if (options.fail) throw fail()
      const key = toHex(params)
      const existing = store.get(key) ?? new Uint8Array()
      store.set(key, existing)
    },
    async subscribe() {
      if (options.fail) throw fail()
      calls.subscribe++
      return async () => {}
    },
  }
  return { node, store, calls }
}

async function boot(
  id: Awaited<ReturnType<typeof newIdentity>>,
  ws1Tooling: Record<string, unknown>,
  statuses: Ws1PatchStatus[] = [],
) {
  const pk = fromHex(id.pk)
  const renderers: any[] = []
  const runtime = createGameRuntime({
    ports: {
      worldMode: 'ws1',
      ws1: {
        gameContractWasm: new Uint8Array(gameContractWasm),
        engineWasm: new Uint8Array(ws1EngineWasm),
        worldgenWasm: new Uint8Array(worldgenWasm),
        ...ws1Tooling,
        onPatchStatus: (status) => statuses.push(status),
      } as never,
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
      createRenderer: (options) => {
        const renderer = fakeRenderer(options)
        renderers.push(renderer)
        return renderer as never
      },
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
  return { runtime, renderers, pk }
}

async function waitFor(predicate: () => boolean, label: string, ms = 2000) {
  const deadline = Date.now() + ms
  while (!predicate()) {
    if (Date.now() > deadline) throw Error('timed out waiting for ' + label)
    await new Promise((r) => setTimeout(r, 10))
  }
}

async function chunkRecord(
  id: Awaited<ReturnType<typeof newIdentity>>,
  value: number,
): Promise<TerrainRecord> {
  const world = defaultWorld()
  return signTerrainRecord(
    {
      worldId: world.worldId,
      epoch: world.epoch,
      cx: 0,
      cz: 0,
      page: 0,
      layer: TERRAIN_LAYERS.height,
      cell: 1,
      value,
      revision: 1n,
    },
    id,
  )
}

test('runtime loads verified terrain shards through persistent node adapter when shared', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const world = defaultWorld()
  const record = await chunkRecord(id, 44)
  const { node, store, calls } = makeNode({ delayGetMs: 20 })
  const params = {
    kind: 3 as const,
    worldId: world.worldId,
    epoch: world.epoch,
    cx: 0,
    cz: 0,
    page: 0,
    layer: TERRAIN_LAYERS.height,
    owner: world.owner,
    writers: [pk],
  }
  store.set(toHex(encodeParams(params)), encodeTerrainState([record]))
  const statuses: Ws1PatchStatus[] = []
  const { runtime, renderers } = await boot(
    id,
    {
      terrainWasm: new Uint8Array(terrainWasm),
      entityWasm: new Uint8Array(entityWasm),
      writers: [pk],
      node,
    },
    statuses,
  )
  try {
    await runtime.start()
    const stream = renderers[0]!.options.stream
    assert.ok(stream, 'stream passed to renderer')
    // Generated terrain is returned immediately; verified shards arrive via watchers.
    const chunk = await stream.loadChunk(0, 0)
    assert.equal(chunk.status, 'generated')
    assert.equal(chunk.heights.length, 33 * 33)
    await waitFor(() => runtime.getWs1PatchStatus().terrain === 'verified', 'verified patch status')
    const updated = await stream.loadChunk(0, 0)
    assert.equal(updated.patchStatus, 'verified')
    assert.equal(updated.heights[1], 44)
    assert.equal(updated.status, 'synced')
    assert.ok(calls.get.includes(toHex(encodeParams(params))))
    const status = runtime.getWs1PatchStatus()
    assert.equal(status.mode, 'active')
    assert.ok(statuses.some((s) => s.mode === 'active' && s.terrain === 'verified'))
  } finally {
    runtime.dispose()
  }
})

test('runtime falls back safely to local generation when the node is unavailable', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const { node } = makeNode({ fail: true })
  const statuses: Ws1PatchStatus[] = []
  const { runtime, renderers } = await boot(
    id,
    {
      terrainWasm: new Uint8Array(terrainWasm),
      entityWasm: new Uint8Array(entityWasm),
      writers: [pk],
      node,
    },
    statuses,
  )
  try {
    await runtime.start()
    assert.equal(runtime.store.getState().status, 'ready')
    const stream = renderers[0]!.options.stream
    const chunk = await stream.loadChunk(0, 0)
    assert.equal(chunk.heights.length, 33 * 33)
    assert.equal(chunk.status, 'generated')
    assert.equal(chunk.patchStatus, 'not-loaded')
    // Generated base terrain/entities are still usable for offline play.
    assert.ok(chunk.heights.some((h: number) => h !== 0))
    assert.ok(Array.isArray(chunk.entities))
    const notice = runtime.store.getState().notice?.message || ''
    assert.match(notice, /game contract|verified terrain\/entity storage/i)
    await waitFor(() => runtime.getWs1PatchStatus().mode === 'degraded', 'degraded status')
    assert.equal(runtime.getWs1PatchStatus().mode, 'degraded')
  } finally {
    runtime.dispose()
  }
})

test('runtime skips shard probes for the read-only shared default world', async () => {
  const id = await newIdentity()
  const { node, calls } = makeNode()
  const statuses: Ws1PatchStatus[] = []
  const { runtime, renderers } = await boot(
    id,
    {
      terrainWasm: new Uint8Array(terrainWasm),
      entityWasm: new Uint8Array(entityWasm),
      node,
    },
    statuses,
  )
  try {
    await runtime.start()
    const chunk = await renderers[0]!.options.stream.loadChunk(0, 0)
    assert.equal(chunk.status, 'generated')
    await new Promise((r) => setTimeout(r, 30))
    const shardGets = calls.get.filter((key) => {
      const kind = decodeParams(fromHex(key)).kind
      return kind === 3 || kind === 4
    })
    assert.deepEqual(shardGets, [])
    assert.equal(calls.subscribe, 0)
    assert.equal(statuses.some((s) => s.mode === 'degraded'), false)
    assert.doesNotMatch(
      runtime.store.getState().notice?.message || '',
      /verified terrain\/entity storage/i,
    )
    assert.equal(runtime.store.getState().worldEdit.reason, 'NOT_A_WRITER')
  } finally {
    runtime.dispose()
  }
})

test('runtime uses an injected verified PatchReader in headless mode', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const record = await chunkRecord(id, 51)
  const { node } = makeNode()
  let reads = 0
  const patchReader: PatchReader = {
    async read() {
      reads++
      return []
    },
    async readTerrain(_cx, _cz, page, layer) {
      reads++
      if (page === 0 && layer === TERRAIN_LAYERS.height)
        return { status: 'verified' as const, records: [record] }
      return { status: 'not-found' as const, records: [] }
    },
    async readEntity() {
      return { status: 'not-found' as const, records: [] }
    },
    maxEntityPages: 1,
  }
  const { runtime, renderers } = await boot(id, {
    writers: [pk],
    node,
    patchReader,
  })
  try {
    await runtime.start()
    const chunk = await renderers[0]!.options.stream.loadChunk(0, 0)
    assert.equal(chunk.patchStatus, 'verified')
    assert.equal(chunk.heights[1], 51)
    assert.equal(chunk.status, 'synced')
    assert.ok(reads >= 16)
    assert.equal(runtime.getWs1PatchStatus().mode, 'active')
  } finally {
    runtime.dispose()
  }
})

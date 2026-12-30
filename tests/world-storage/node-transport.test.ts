import assert from 'node:assert/strict'
import test from 'node:test'
import { ContractKey } from '@freenetorg/freenet-stdlib'
import {
  NodePatchReader,
  PatchReadError,
  WorldStorageNode,
  codeHash,
  contractKey,
  encodeParams,
  encodeTerrainState,
  fromHex,
  newIdentity,
  signTerrainRecord,
  toHex,
  type PersistentNodeSocket,
  type PersistentSocketHandlers,
  type Params,
} from '../../packages/world-storage/src/index.ts'
import { isRemoteOperationError } from '../../packages/world-storage/src/node.ts'

const world = {
  worldId: new Uint8Array(32).fill(0x2a),
  epoch: 1,
}

function keyOf(wasm: Uint8Array, params: Uint8Array) {
  const code = codeHash(wasm)
  const key = contractKey(code, params)
  return new ContractKey(key.instance, code)
}

function fakeSocket(
  handlers: PersistentSocketHandlers,
  behavior: {
    get?: (key: string) => Promise<{ state: number[] }>
    subscribe?: () => Promise<void>
  } = {},
) {
  let closed = false
  let closeCalls = 0
  const socket: PersistentNodeSocket & { closed: boolean; closeCalls: number } = {
    api: {
      async get(request) {
        const key = (request as { key: ContractKey }).key.encode()
        return behavior.get ? behavior.get(key) : { state: [] }
      },
      async put(request) {
        const key = (request as { container: { contract: { key: ContractKey } } }).container.contract.key
        return { key } as never
      },
      async update() {
        return {} as never
      },
      async subscribe() {
        if (behavior.subscribe) await behavior.subscribe()
      },
      async disconnect() {},
    },
    close() {
      closed = true
    },
    get closed() {
      return closed
    },
    get closeCalls() {
      return closeCalls
    },
    async closeAsync() {
      closeCalls++
      closed = true
    },
  }
  void handlers
  return socket
}

test('persistent transport correlates concurrent replies on one socket and bounds queue', async () => {
  const pending: Array<{ key: string; resolve: (reply: { state: number[] }) => void }> = []
  let opens = 0
  const node = new WorldStorageNode({
    url: 'ws://node.test/v1/contract/command',
    persistent: true,
    maxInFlight: 1,
    maxQueue: 1,
    timeoutMs: 100,
    openPersistentSocket: async (_url, handlers) => {
      opens++
      return fakeSocket(handlers, {
        get: (key) =>
          new Promise((resolve) => {
            pending.push({ key, resolve })
          }),
      })
    },
  })
  try {
    const wasm = new Uint8Array([1, 2, 3])
    const p1 = encodeParams({ kind: 6, worldId: world.worldId, epoch: 1, owner: new Uint8Array(32).fill(1) })
    const p2 = encodeParams({ kind: 6, worldId: world.worldId, epoch: 1, owner: new Uint8Array(32).fill(2) })
    const p3 = encodeParams({ kind: 6, worldId: world.worldId, epoch: 1, owner: new Uint8Array(32).fill(3) })
    const k1 = keyOf(wasm, p1).encode()
    const k2 = keyOf(wasm, p2).encode()
    const first = node.get(wasm, p1)
    const second = node.get(wasm, p2)
    // maxInFlight=1 + maxQueue=1: third request is rejected without opening a socket.
    await assert.rejects(() => node.get(wasm, p3), /queue full/)
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(opens, 1)
    assert.equal(pending.length, 1)
    assert.equal(pending[0]!.key, k1)
    // Reply to the first request; the queued second request then uses the same socket.
    pending[0]!.resolve({ state: [9, 8, 7] })
    assert.deepEqual(Array.from((await first)!), [9, 8, 7])
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(pending.length, 2)
    assert.equal(pending[1]!.key, k2)
    pending[1]!.resolve({ state: [1] })
    assert.deepEqual(Array.from((await second)!), [1])
    assert.equal(opens, 1)
  } finally {
    await node.close()
  }
})

test('persistent transport timeouts drop the socket, reconnect boundedly, and close cleanly', async () => {
  let attempts = 0
  let failUntil = 1
  let currentSocket: ReturnType<typeof fakeSocket> | null = null
  const node = new WorldStorageNode({
    url: 'ws://node.test/v1/contract/command',
    persistent: true,
    timeoutMs: 20,
    reconnectAttempts: 2,
    reconnectBaseMs: 1,
    reconnectMaxMs: 5,
    openPersistentSocket: async (_url, handlers) => {
      attempts++
      if (attempts <= failUntil) throw Error('connect refused')
      currentSocket = fakeSocket(handlers, {
        get: () => new Promise(() => {}),
      })
      return currentSocket
    },
  })
  const wasm = new Uint8Array([4])
  const params = encodeParams({ kind: 6, worldId: world.worldId, epoch: 1, owner: new Uint8Array(32).fill(5) })
  // First attempt fails, second attempt succeeds, then get times out and drops the socket.
  await assert.rejects(() => node.get(wasm, params), /timeout/)
  assert.equal(attempts, 2)
  assert.equal(currentSocket?.closed, true)
  // Next request reconnects once; persistent reconnect failure is bounded.
  failUntil = 10
  await assert.rejects(() => node.get(wasm, params), /connection failed after 2 attempt/)
  assert.equal(attempts, 4)
  await node.close()
  await assert.rejects(() => node.get(wasm, params), /closed/)
})

test('persistent transport keeps its socket after remote operation errors', async () => {
  let opens = 0
  const node = new WorldStorageNode({
    url: 'ws://node.test/v1/contract/command',
    persistent: true,
    timeoutMs: 100,
    openPersistentSocket: async (_url, handlers) => {
      opens++
      return fakeSocket(handlers, {
        get: async () => ({ state: [7] }),
        subscribe: async () => {
          throw Error(
            'client error: error while executing operation in the network: Node error: Cannot subscribe: contract WASM/parameters not cached locally',
          )
        },
      })
    },
  })
  try {
    const wasm = new Uint8Array([8, 9])
    const params = encodeParams({ kind: 6, worldId: world.worldId, epoch: 1, owner: new Uint8Array(32).fill(6) })
    await assert.rejects(() => node.subscribe(wasm, params, () => {}), /Cannot subscribe/)
    assert.equal(opens, 1)
    assert.deepEqual(Array.from((await node.get(wasm, params))!), [7])
    assert.equal(opens, 1)
  } finally {
    await node.close()
  }
})

test('persistent transport ignores remote operation errors as disconnects', () => {
  assert.equal(
    isRemoteOperationError({
      cause:
        'client error: error while executing operation in the network: Node error: Cannot subscribe: contract WASM/parameters not cached locally',
    }),
    true,
  )
  assert.equal(isRemoteOperationError(Error('Connection closed: 1005')), false)
  assert.equal(isRemoteOperationError(Error('Freenet disconnected: offline')), false)
})

test('persistent transport reconnects after disconnect and dispatches subscribed notifications', async () => {
  const sockets: ReturnType<typeof fakeSocket>[] = []
  let handlersRef: PersistentSocketHandlers | null = null
  let notify: (() => void) | null = null
  let notified = 0
  let opens = 0
  const node = new WorldStorageNode({
    url: 'ws://node.test/v1/contract/command',
    persistent: true,
    timeoutMs: 100,
    reconnectBaseMs: 1,
    maxReconnectMs: 2,
    openPersistentSocket: async (_url, handlers) => {
      opens++
      handlersRef = handlers
      const socket = fakeSocket(handlers, {
        get: async () => ({ state: [1, 2, 3] }),
        subscribe: async () => {},
      })
      sockets.push(socket)
      return socket
    },
  })
  const wasm = new Uint8Array([7, 8])
  const params = encodeParams({ kind: 6, worldId: world.worldId, epoch: 1, owner: new Uint8Array(32).fill(9) })
  const key = keyOf(wasm, params).encode()
  try {
    assert.deepEqual(Array.from((await node.get(wasm, params))!), [1, 2, 3])
    assert.equal(opens, 1)
    const off = await node.subscribe(wasm, params, () => notified++)
    handlersRef!.onNotification({ key: { encode: () => 'other-key' } })
    assert.equal(notified, 0)
    handlersRef!.onNotification({ key: { encode: () => key } })
    assert.equal(notified, 1)
    // Closing a persistent subscription only removes its listener.
    await off()
    handlersRef!.onNotification({ key: { encode: () => key } })
    assert.equal(notified, 1)
    assert.equal(sockets[0]!.closed, false)
    // Unexpected disconnect drops the socket; next request opens a new one.
    handlersRef!.onDisconnect(Error('Freenet disconnected: offline'))
    assert.deepEqual(Array.from((await node.get(wasm, params))!), [1, 2, 3])
    assert.equal(opens, 2)
  } finally {
    await node.close()
  }
  assert.equal(sockets.at(-1)!.closed, true)
})

test('persistent NodePatchReader rejects tampered shard bytes without retrying', async () => {
  const id = await newIdentity()
  const pk = fromHex(id.pk)
  const params: Params = {
    kind: 3,
    worldId: world.worldId,
    epoch: world.epoch,
    cx: 0,
    cz: 0,
    page: 0,
    layer: 0,
    owner: pk,
    writers: [pk],
  }
  const record = await signTerrainRecord(
    {
      worldId: world.worldId,
      epoch: world.epoch,
      cx: 0,
      cz: 0,
      page: 0,
      layer: 0,
      cell: 3,
      value: 24,
      revision: 1n,
    },
    id,
  )
  const tampered = encodeTerrainState([{ ...record, value: 25 }])
  let gets = 0
  const node = new WorldStorageNode({
    url: 'ws://node.test/v1/contract/command',
    persistent: true,
    timeoutMs: 100,
    openPersistentSocket: async (_url, handlers) =>
      fakeSocket(handlers, {
        get: async () => {
          gets++
          return { state: Array.from(tampered) }
        },
      }),
  })
  try {
    const reader = new NodePatchReader({
      node,
      wasm: new Uint8Array([1]),
      world,
      owner: pk,
      writers: [pk],
      retries: 2,
      retryDelayMs: 0,
      timeoutMs: 100,
    })
    await assert.rejects(
      () => reader.readTerrain(0, 0, 0, 0),
      (error: unknown) => error instanceof PatchReadError && error.kind === 'invalid',
    )
    assert.equal(gets, 1)
    assert.equal(encodeParams(params).length > 0, true)
  } finally {
    await node.close()
  }
})

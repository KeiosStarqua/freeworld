// Browser runtime World Storage v1 helper: persistent node transport + verified
// NodePatchReader + bounded shard reconcile/watch + bounded verified writer.
import {
  type PatchReadResult,
  NodePatchReader,
  type PatchReader,
} from './patches.ts'
import {
  type PersistentSocketFactory,
  type WorldStorageNodeLike,
  WorldStorageNode,
} from './node.ts'
import {
  type ReconcileStatus,
  type ReconcileTransport,
  type ShardReconcileHandle,
  openShardReconcile,
} from './reconcile.ts'
import { decodeEntityState, decodeTerrainState, validateEntityRecord, validateTerrainRecord } from './state.ts'
import type { EntityRecord, Params, TerrainRecord } from './protocol.ts'
import { MAX_ENTITY_PAGE_SLOTS } from './constants.ts'
import type { WorldConfig } from './types.ts'
import { WorldPatchWriter, type WorldPatchWriterOptions } from './writer.ts'
import { normalizeWriters } from './sync.ts'

export type PatchShardKind = 'terrain' | 'entity'
export type PatchShardStatus = 'unknown' | 'verified' | 'not-found' | 'offline' | 'error'

export interface BrowserWorldStorageStatus {
  mode: 'active' | 'degraded' | 'closed'
  terrain: PatchShardStatus
  entities: PatchShardStatus
  watchedChunks: number
  lastError?: string
}

export interface ChunkPatchUpdate {
  kind: PatchShardKind
  cx: number
  cz: number
  page: number
  layer?: number
  status: ReconcileStatus
  records: TerrainRecord[] | EntityRecord[]
  root: string | null
  source: 'initial' | 'gap' | 'notification' | 'poll'
  error?: string
}

export interface ChunkWatchHandle {
  readonly cx: number
  readonly cz: number
  close(): Promise<void>
}

export interface BrowserWorldStorageOptions {
  url?: string
  /** Inject an existing/browser-safe transport; otherwise a persistent WorldStorageNode is created. */
  node?: WorldStorageNodeLike
  /** When a node is supplied, close it with this handle too (default true when created here). */
  ownsNode?: boolean
  terrainWasm: Uint8Array
  entityWasm: Uint8Array
  world: Pick<WorldConfig, 'worldId' | 'epoch'>
  owner: Uint8Array
  writers: Uint8Array[]
  timeoutMs?: number
  retries?: number
  retryDelayMs?: number
  maxEntityPages?: number
  pollIntervalMs?: number
  maxPollIntervalMs?: number
  periodicIntervalMs?: number
  maxWatchedChunks?: number
  maxInFlight?: number
  maxQueue?: number
  reconnectAttempts?: number
  reconnectBaseMs?: number
  reconnectMaxMs?: number
  openPersistentSocket?: PersistentSocketFactory
  writer?: Omit<
    WorldPatchWriterOptions,
    'node' | 'terrainWasm' | 'entityWasm' | 'world' | 'owner' | 'writers'
  >
  onStatus?: (status: BrowserWorldStorageStatus) => void
}

export interface BrowserWorldStorage {
  readonly reader: NodePatchReader
  readonly writer: WorldPatchWriter
  readonly node: WorldStorageNodeLike
  readonly world: Pick<WorldConfig, 'worldId' | 'epoch'>
  readonly owner: Uint8Array
  readonly writers: Uint8Array[]
  readonly status: BrowserWorldStorageStatus
  /** Read verified shards for one chunk through NodePatchReader. */
  readTerrain(cx: number, cz: number, page: number, layer: number): Promise<PatchReadResult<TerrainRecord>>
  readEntity(cx: number, cz: number, page: number): Promise<PatchReadResult<EntityRecord>>
  /** Open bounded GET->subscribe->gap-GET reconcile watchers for one chunk's shards. */
  watchChunk(
    cx: number,
    cz: number,
    onUpdate: (update: ChunkPatchUpdate) => void,
  ): ChunkWatchHandle
  /** Alias of `reader` for injection into WorldStreamer. */
  patchReader(): PatchReader
  close(): Promise<void>
}

interface ActiveWatch {
  cx: number
  cz: number
  stopped: boolean
  handles: ShardReconcileHandle<unknown>[]
  promise: Promise<void>
  close(): Promise<void>
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.floor(value)))
}

export async function openBrowserWorldStorage(
  options: BrowserWorldStorageOptions,
): Promise<BrowserWorldStorage> {
  if (!options?.world?.worldId || typeof options.world.epoch !== 'number')
    throw Error('Browser World Storage world required')
  if (!options.terrainWasm?.length || !options.entityWasm?.length)
    throw Error('Browser World Storage terrain/entity contract WASM required')
  if (!options.node && !options.url) throw Error('Browser World Storage URL or node required')
  // Terrain/entity params encode (worldId, epoch, cx/cz, page/layer, owner, sorted writers).
  // Changing the owner or writers allowlist changes the encoded params and therefore the
  // contract key; reader, writer, watcher and edit controller must all share the same ACL.
  if (!(options.owner instanceof Uint8Array) || options.owner.length !== 32)
    throw Error('Browser World Storage owner must be a 32-byte public key')
  const writers = normalizeWriters(options.writers)
  if (writers.length > 16) throw Error('Browser World Storage allows at most 16 writers')
  const timeoutMs = clampInt(options.timeoutMs, 15000, 1, 120000)
  const node: WorldStorageNodeLike =
    options.node ??
    new WorldStorageNode({
      url: options.url!,
      timeoutMs,
      persistent: true,
      maxInFlight: options.maxInFlight,
      maxQueue: options.maxQueue,
      reconnectAttempts: options.reconnectAttempts,
      reconnectBaseMs: options.reconnectBaseMs,
      reconnectMaxMs: options.reconnectMaxMs,
      openPersistentSocket: options.openPersistentSocket,
    })
  const ownsNode = options.ownsNode ?? !options.node
  const reader = new NodePatchReader({
    node,
    terrainWasm: options.terrainWasm,
    entityWasm: options.entityWasm,
    world: options.world,
    owner: options.owner,
    writers,
    retries: options.retries,
    timeoutMs,
    retryDelayMs: options.retryDelayMs,
    maxEntityPages: options.maxEntityPages,
  })
  const writer = new WorldPatchWriter({
    ...(options.writer ?? {}),
    node,
    terrainWasm: options.terrainWasm,
    entityWasm: options.entityWasm,
    world: options.world,
    owner: options.owner,
    writers,
  })
  const maxWatchedChunks = clampInt(options.maxWatchedChunks, 8, 1, 64)
  const pollIntervalMs = clampInt(options.pollIntervalMs, 1000, 1, 30000)
  const maxPollIntervalMs = clampInt(options.maxPollIntervalMs, 30000, pollIntervalMs, 120000)
  const periodicIntervalMs =
    options.periodicIntervalMs !== undefined && options.periodicIntervalMs > 0
      ? Math.floor(options.periodicIntervalMs)
      : undefined
  const status: BrowserWorldStorageStatus = {
    mode: 'active',
    terrain: 'unknown',
    entities: 'unknown',
    watchedChunks: 0,
  }
  let closed = false
  const watches = new Map<string, ActiveWatch>()
  // Watchers open 16 terrain + bounded entity shard reconciles per chunk; gate
  // both the opens and the node operations so chunk bursts and poll fallbacks
  // cannot overrun the node's in-flight/queue bounds.
  const maxConcurrentOpens = clampInt(options.maxInFlight, 4, 1, 16)
  const createGate = (limit: number) => {
    let free = limit
    const waiters: Array<() => void> = []
    return async <T>(fn: () => Promise<T>): Promise<T> => {
      if (free > 0) free--
      else await new Promise<void>((resolve) => waiters.push(resolve))
      try {
        return await fn()
      } finally {
        const next = waiters.shift()
        if (next) next()
        else free++
      }
    }
  }
  const openGate = createGate(maxConcurrentOpens)
  const networkGate = createGate(maxConcurrentOpens)

  const emitStatus = () => {
    options.onStatus?.({ ...status })
  }

  const updateStatus = (kind: PatchShardKind, next: ReconcileStatus, error?: string) => {
    const field = kind === 'terrain' ? 'terrain' : 'entities'
    const mapped: PatchShardStatus =
      next === 'verified'
        ? 'verified'
        : next === 'not-found'
          ? status[field] === 'verified'
            ? 'verified'
            : 'not-found'
          : next === 'offline'
            ? 'offline'
            : 'error'
    status[field] = mapped
    if (error) status.lastError = error
    if (mapped === 'offline' || mapped === 'error') status.mode = 'degraded'
    else if (status.terrain === 'verified' || status.entities === 'verified') status.mode = 'active'
    status.watchedChunks = watches.size
    emitStatus()
  }

  const transport: ReconcileTransport = {
    get: (wasm, params) => networkGate(() => node.get(wasm, params)),
    ...(node.subscribe
      ? {
          subscribe: (wasm, params, onNotify) =>
            networkGate(() => node.subscribe!(wasm, params, onNotify, { timeoutMs })),
        }
      : {}),
  }

  const terrainParams = (cx: number, cz: number, page: number, layer: number): Params => ({
    kind: 3,
    worldId: options.world.worldId,
    epoch: options.world.epoch,
    cx,
    cz,
    page,
    layer,
    owner: options.owner,
    writers,
  })
  const entityParams = (cx: number, cz: number, page: number): Params => ({
    kind: 4,
    worldId: options.world.worldId,
    epoch: options.world.epoch,
    cx,
    cz,
    page,
    owner: options.owner,
    writers,
  })

  const entityPages = clampInt(
    options.maxEntityPages ?? reader.maxEntityPages,
    reader.maxEntityPages,
    1,
    16,
  )

  const openTerrainShard = (
    cx: number,
    cz: number,
    page: number,
    layer: number,
    onUpdate: (update: ChunkPatchUpdate) => void,
    isActive: () => boolean = () => true,
  ) =>
    openShardReconcile<TerrainRecord>({
      transport,
      wasm: options.terrainWasm,
      params: terrainParams(cx, cz, page, layer),
      decode: async (bytes, params) => {
        const records = decodeTerrainState(bytes)
        for (const record of records) await validateTerrainRecord(record, params)
        return records
      },
      onState: (state) => {
        if (!isActive()) return
        updateStatus('terrain', state.status, state.error)
        onUpdate({
          kind: 'terrain',
          cx,
          cz,
          page,
          layer,
          status: state.status,
          records: state.records,
          root: state.root,
          source: state.source,
          ...(state.error ? { error: state.error } : {}),
        })
      },
      onError: (error) => {
        if (!isActive()) return
        status.lastError = error.message
        status.mode = 'degraded'
        emitStatus()
      },
      timeoutMs,
      retries: options.retries,
      retryDelayMs: options.retryDelayMs,
      pollIntervalMs,
      maxPollIntervalMs,
      periodicIntervalMs,
    })

  const openEntityShard = (
    cx: number,
    cz: number,
    page: number,
    onUpdate: (update: ChunkPatchUpdate) => void,
    isActive: () => boolean = () => true,
  ) =>
    openShardReconcile<EntityRecord>({
      transport,
      wasm: options.entityWasm,
      params: entityParams(cx, cz, page),
      decode: async (bytes, params) => {
        const records = decodeEntityState(bytes, MAX_ENTITY_PAGE_SLOTS)
        for (const record of records) await validateEntityRecord(record, params)
        return records
      },
      onState: (state) => {
        if (!isActive()) return
        updateStatus('entity', state.status, state.error)
        onUpdate({
          kind: 'entity',
          cx,
          cz,
          page,
          status: state.status,
          records: state.records,
          root: state.root,
          source: state.source,
          ...(state.error ? { error: state.error } : {}),
        })
      },
      onError: (error) => {
        if (!isActive()) return
        status.lastError = error.message
        status.mode = 'degraded'
        emitStatus()
      },
      timeoutMs,
      retries: options.retries,
      retryDelayMs: options.retryDelayMs,
      pollIntervalMs,
      maxPollIntervalMs,
      periodicIntervalMs,
    })

  const stopWatch = async (watch: ActiveWatch) => {
    if (watch.stopped) return
    watch.stopped = true
    await Promise.all(
      watch.handles.map((handle) =>
        handle.stop().catch(() => {}),
      ),
    )
  }

  const closeStorage = async () => {
    if (closed) return
    closed = true
    const active = [...watches.values()]
    watches.clear()
    await Promise.all(active.map((watch) => stopWatch(watch)))
    if (ownsNode) await node.close?.()
    status.mode = 'closed'
    status.watchedChunks = 0
    emitStatus()
  }

  const watchChunk = (
    cx: number,
    cz: number,
    onUpdate: (update: ChunkPatchUpdate) => void,
  ): ChunkWatchHandle => {
    if (closed) throw Error('Browser World Storage closed')
    const key = `${cx},${cz}`
    const existing = watches.get(key)
    if (existing) {
      // Refresh LRU order and return a handle that closes this watch.
      watches.delete(key)
      watches.set(key, existing)
      return {
        cx,
        cz,
        close: async () => {
          if (watches.get(key) === existing) watches.delete(key)
          await stopWatch(existing)
          status.watchedChunks = watches.size
          emitStatus()
        },
      }
    }
    while (watches.size >= maxWatchedChunks) {
      const oldestKey = watches.keys().next().value as string | undefined
      if (!oldestKey) break
      const oldest = watches.get(oldestKey)!
      watches.delete(oldestKey)
      void stopWatch(oldest).catch(() => {})
    }
    const watch: ActiveWatch = {
      cx,
      cz,
      stopped: false,
      handles: [],
      promise: Promise.resolve(),
      close: async () => {},
    }
    watch.close = async () => {
      if (watches.get(key) === watch) watches.delete(key)
      await stopWatch(watch)
      status.watchedChunks = watches.size
      emitStatus()
    }
    watches.set(key, watch)
    status.watchedChunks = watches.size
    emitStatus()
    watch.promise = (async () => {
      const openGated = (
        open: () => Promise<ShardReconcileHandle<unknown>>,
      ): Promise<void> =>
        openGate(async () => {
          if (watch.stopped || closed) return
          const handle = await open()
          if (watch.stopped || closed) await handle.stop().catch(() => {})
          else watch.handles.push(handle)
        })
      const opens: Promise<void>[] = []
      for (let page = 0; page <= 3; page++) {
        for (let layer = 0; layer <= 3; layer++) {
          opens.push(
            openGated(
              () =>
                openTerrainShard(
                  cx,
                  cz,
                  page,
                  layer,
                  (update) => {
                    if (!watch.stopped && !closed) {
                      try {
                        onUpdate(update)
                      } catch {}
                    }
                  },
                  () => !watch.stopped && !closed,
                ) as Promise<ShardReconcileHandle<unknown>>,
            ),
          )
        }
      }
      for (let page = 0; page < entityPages; page++) {
        opens.push(
          openGated(
            () =>
              openEntityShard(
                cx,
                cz,
                page,
                (update) => {
                  if (!watch.stopped && !closed) {
                    try {
                      onUpdate(update)
                    } catch {}
                  }
                },
                () => !watch.stopped && !closed,
              ) as Promise<ShardReconcileHandle<unknown>>,
          ),
        )
      }
      await Promise.allSettled(opens)
    })().catch((error) => {
      if (!closed)
        updateStatus(
          'entity',
          'error',
          error instanceof Error ? error.message : String(error),
        )
    })
    return {
      cx,
      cz,
      close: async () => {
        if (watches.get(key) === watch) watches.delete(key)
        await stopWatch(watch)
        status.watchedChunks = watches.size
        emitStatus()
      },
    }
  }

  const patchReader = (): PatchReader => reader

  return {
    reader,
    writer,
    node,
    world: { worldId: Uint8Array.from(options.world.worldId), epoch: options.world.epoch },
    owner: Uint8Array.from(options.owner),
    writers: writers.map((key) => Uint8Array.from(key)),
    get status() {
      return { ...status }
    },
    readTerrain: (cx, cz, page, layer) => reader.readTerrain(cx, cz, page, layer),
    async readEntity(cx, cz, page) {
      if (!reader.readEntity) return { status: 'not-found', records: [] }
      return reader.readEntity(cx, cz, page)
    },
    watchChunk,
    patchReader,
    close: closeStorage,
  }
}

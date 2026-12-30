// Bounded, idempotent shard writer: verifies local records, merges over verified remote
// state by max rank, and only PUTs absent contracts or UPDATEs differing records.
import type { WorldStorageNode } from './node.ts'
import type { WorldCache } from './cache.ts'
import { MAX_ENTITY_PAGE_SLOTS, MAX_UPDATE_RECORDS } from './constants.ts'
import {
  type EntityRecord,
  type Params,
  type TerrainRecord,
  encodeParams,
} from './protocol.ts'
import { validateEntityRecord, validateTerrainRecord } from './state.ts'
import {
  type EntitySyncResult,
  type SyncResult,
  normalizeWriters,
  syncEntityShard,
  syncTerrainShard,
} from './sync.ts'
import type { WorldConfig } from './types.ts'

export interface WorldPatchWriterOptions {
  node: Pick<WorldStorageNode, 'get' | 'put' | 'update'>
  terrainWasm: Uint8Array
  entityWasm: Uint8Array
  world: Pick<WorldConfig, 'worldId' | 'epoch'>
  owner: Uint8Array
  writers: Uint8Array[]
  cache?: WorldCache
  /** Per-shard local record cap (default MAX_UPDATE_RECORDS=64). */
  maxRecordsPerShard?: number
  /** Max shards per write call (default 16). */
  maxShards?: number
  /** Max concurrent shard operations (default 2, min 1). */
  maxInFlight?: number
  /** Max queued shard operations (default 16). */
  maxQueue?: number
}

interface Waiter {
  cancelled: boolean
  resolve(release: () => void): void
  reject(error: Error): void
}

export class WorldPatchWriter {
  private readonly node: Pick<WorldStorageNode, 'get' | 'put' | 'update'>
  private readonly terrainWasm: Uint8Array
  private readonly entityWasm: Uint8Array
  private readonly world: Pick<WorldConfig, 'worldId' | 'epoch'>
  private readonly owner: Uint8Array
  private readonly writers: Uint8Array[]
  private readonly cache?: WorldCache
  private readonly maxRecordsPerShard: number
  private readonly maxShards: number
  private readonly maxInFlight: number
  private readonly maxQueue: number
  private active = 0
  private waiters: Waiter[] = []
  private readonly shardLocks = new Map<string, Promise<void>>()

  constructor(options: WorldPatchWriterOptions) {
    if (!options?.world?.worldId || typeof options.world.epoch !== 'number')
      throw Error('WorldPatchWriter world required')
    if (!options.owner || options.owner.length !== 32)
      throw Error('WorldPatchWriter owner public key required')
    this.node = options.node
    this.terrainWasm = options.terrainWasm
    this.entityWasm = options.entityWasm
    this.world = options.world
    this.owner = options.owner
    this.writers = normalizeWriters(options.writers)
    if (this.writers.length > 16) throw Error('WorldPatchWriter allows at most 16 writers')
    this.cache = options.cache
    this.maxRecordsPerShard = Math.max(
      1,
      Math.min(
        MAX_UPDATE_RECORDS,
        Math.floor(
          Number.isFinite(options.maxRecordsPerShard)
            ? (options.maxRecordsPerShard as number)
            : MAX_UPDATE_RECORDS,
        ),
      ),
    )
    this.maxShards = Math.max(
      1,
      Math.floor(Number.isFinite(options.maxShards) ? (options.maxShards as number) : 16),
    )
    this.maxInFlight = Math.max(
      1,
      Math.floor(Number.isFinite(options.maxInFlight) ? (options.maxInFlight as number) : 2),
    )
    this.maxQueue = Math.max(
      0,
      Math.floor(Number.isFinite(options.maxQueue) ? (options.maxQueue as number) : 16),
    )
  }

  // encodeParams binds (worldId, epoch, cx/cz, page/layer, owner, sorted writers) into the
  // contract key; the ACL is immutable per shard contract and must match the reader's params.
  terrainParams(cx: number, cz: number, page: number, layer: number): Params {
    return {
      kind: 3,
      worldId: this.world.worldId,
      epoch: this.world.epoch,
      cx,
      cz,
      page,
      layer,
      owner: this.owner,
      writers: this.writers,
    }
  }

  entityParams(cx: number, cz: number, page: number): Params {
    return {
      kind: 4,
      worldId: this.world.worldId,
      epoch: this.world.epoch,
      cx,
      cz,
      page,
      owner: this.owner,
      writers: this.writers,
    }
  }

  private makeRelease(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      while (this.waiters.length) {
        const waiter = this.waiters.shift()!
        if (waiter.cancelled) continue
        waiter.resolve(this.makeRelease())
        return
      }
      this.active = Math.max(0, this.active - 1)
    }
  }

  private acquireSlot(): Promise<() => void> | (() => void) {
    if (this.active < this.maxInFlight) {
      this.active++
      return this.makeRelease()
    }
    if (this.waiters.length >= this.maxQueue) throw Error('Patch writer queue full')
    return new Promise((resolve, reject) => {
      this.waiters.push({ cancelled: false, resolve, reject })
    })
  }

  private async withSlot<T>(fn: () => Promise<T>): Promise<T> {
    const pending = this.acquireSlot()
    const release = typeof pending === 'function' ? pending : await pending
    try {
      return await fn()
    } finally {
      release()
    }
  }

  private async withShardLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (!this.shardLocks.has(key) && this.shardLocks.size >= this.maxQueue + this.maxInFlight)
      throw Error('Patch writer shard queue full')
    const previous = this.shardLocks.get(key) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.catch(() => {}).then(() => gate)
    this.shardLocks.set(key, tail)
    try {
      await previous
      return await this.withSlot(fn)
    } finally {
      release()
      if (this.shardLocks.get(key) === tail) this.shardLocks.delete(key)
    }
  }

  /** Publish/update all terrain shards touched by verified local records. */
  async writeTerrain(records: TerrainRecord[]): Promise<SyncResult[]> {
    const groups = new Map<
      string,
      { cx: number; cz: number; page: number; layer: number; records: TerrainRecord[] }
    >()
    for (const record of records) {
      const key = `${record.cx},${record.cz},${record.page},${record.layer}`
      const group = groups.get(key)
      if (group) group.records.push(record)
      else
        groups.set(key, {
          cx: record.cx,
          cz: record.cz,
          page: record.page,
          layer: record.layer,
          records: [record],
        })
    }
    if (groups.size > this.maxShards)
      throw Error(`Terrain write touches too many shards (${groups.size} > ${this.maxShards})`)
    const plans = [...groups.entries()]
      .map(([key, group]) => ({
        key,
        params: this.terrainParams(group.cx, group.cz, group.page, group.layer),
        records: group.records,
      }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    for (const plan of plans) {
      const { page, layer } = plan.params.kind === 3 ? plan.params : { page: -1, layer: -1 }
      if (!Number.isInteger(page) || page < 0 || page > 3 || !Number.isInteger(layer) || layer < 0 || layer > 3)
        throw Error('Terrain shard params out of range')
      if (plan.records.length > this.maxRecordsPerShard)
        throw Error(
          `Terrain shard write exceeds record cap (${plan.records.length} > ${this.maxRecordsPerShard})`,
        )
      for (const record of plan.records) await validateTerrainRecord(record, plan.params)
      encodeParams(plan.params)
    }
    const results = await Promise.all(
      plans.map((plan) =>
        this.withShardLock(`t:${plan.key}`, () =>
          syncTerrainShard({
            node: this.node,
            wasm: this.terrainWasm,
            params: plan.params,
            localRecords: plan.records,
            cache: this.cache,
            maxRecords: this.maxRecordsPerShard,
          }),
        ),
      ),
    )
    return results
  }

  /** Publish/update all entity pages touched by verified local records. */
  async writeEntity(records: EntityRecord[]): Promise<EntitySyncResult[]> {
    const groups = new Map<
      string,
      { cx: number; cz: number; page: number; records: EntityRecord[] }
    >()
    for (const record of records) {
      const key = `${record.cx},${record.cz},${record.page}`
      const group = groups.get(key)
      if (group) group.records.push(record)
      else
        groups.set(key, {
          cx: record.cx,
          cz: record.cz,
          page: record.page,
          records: [record],
        })
    }
    if (groups.size > this.maxShards)
      throw Error(`Entity write touches too many pages (${groups.size} > ${this.maxShards})`)
    const plans = [...groups.entries()]
      .map(([key, group]) => ({
        key,
        params: this.entityParams(group.cx, group.cz, group.page),
        records: group.records,
      }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    for (const plan of plans) {
      if (plan.records.length > this.maxRecordsPerShard)
        throw Error(
          `Entity page write exceeds record cap (${plan.records.length} > ${this.maxRecordsPerShard})`,
        )
      if (
        plan.params.kind !== 4 ||
        !Number.isInteger(plan.params.page) ||
        plan.params.page < 0 ||
        plan.params.page > 0xffff
      )
        throw Error('Entity page out of range')
      for (const record of plan.records) await validateEntityRecord(record, plan.params)
      encodeParams(plan.params)
    }
    const results = await Promise.all(
      plans.map((plan) =>
        this.withShardLock(`e:${plan.key}`, () =>
          syncEntityShard({
            node: this.node,
            wasm: this.entityWasm,
            params: plan.params,
            localRecords: plan.records,
            cache: this.cache,
            maxRecords: Math.min(this.maxRecordsPerShard, MAX_ENTITY_PAGE_SLOTS),
          }),
        ),
      ),
    )
    return results
  }
}

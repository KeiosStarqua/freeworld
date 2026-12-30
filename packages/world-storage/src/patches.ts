// Verified PatchReader over the Freenet node adapter (terrain 4x4 shards, bounded entity pages).
import type { WorldStorageNode } from './node.ts'
import { bytesEqual } from './codec.ts'
import { decodeEntityState, decodeTerrainState, validateEntityRecord, validateTerrainRecord } from './state.ts'
import {
  type EntityRecord,
  type Params,
  type TerrainRecord,
  encodeParams,
  sortedWriters,
} from './protocol.ts'
import { MAX_ENTITY_PAGE_SLOTS, MAX_TERRAIN_PAGE } from './constants.ts'
import type { WorldConfig } from './types.ts'

export type PatchReadStatus = 'verified' | 'not-found'

export interface PatchReadResult<T> {
  status: PatchReadStatus
  records: T[]
}

export type PatchErrorKind = 'not-found' | 'offline' | 'timeout' | 'invalid' | 'unavailable'

export class PatchReadError extends Error {
  readonly kind: PatchErrorKind
  readonly shard: string | undefined

  constructor(kind: PatchErrorKind, message: string, shard?: string) {
    super(message)
    this.name = 'PatchReadError'
    this.kind = kind
    this.shard = shard
  }
}

export function classifyPatchError(error: unknown, shard?: string): PatchReadError {
  if (error instanceof PatchReadError) return error
  const message = error instanceof Error ? error.message : String(error ?? '')
  if (/not found|missing contract/i.test(message))
    return new PatchReadError('not-found', message, shard)
  if (/timeout|timed out/i.test(message)) return new PatchReadError('timeout', message, shard)
  if (/disconnect|offline|network|ECONNREFUSED|ECONNRESET|ENOTFOUND|websocket|closed/i.test(message))
    return new PatchReadError('offline', message, shard)
  return new PatchReadError('unavailable', message, shard)
}

export interface PatchReader {
  /** Return verified terrain records for one shard (page 0..3, layer 0..3), or [] when missing. */
  read(cx: number, cz: number, page: number, layer: number): Promise<TerrainRecord[]>
  /** Optional rich read distinguishing an existing verified shard from an absent contract. */
  readTerrain?(
    cx: number,
    cz: number,
    page: number,
    layer: number,
  ): Promise<PatchReadResult<TerrainRecord>>
  /** Optional verified entity page read (max 64 slots per page). */
  readEntity?(cx: number, cz: number, page: number): Promise<PatchReadResult<EntityRecord>>
  /** Upper bound on entity pages probed per chunk; avoids unbounded page fan-out. */
  readonly maxEntityPages?: number
}

export const DEFAULT_ENTITY_PAGES = 4
export const MAX_ENTITY_PAGES = 16

export function clampEntityPages(value: number | undefined): number {
  if (value === undefined) return DEFAULT_ENTITY_PAGES
  if (!Number.isFinite(value)) return DEFAULT_ENTITY_PAGES
  return Math.min(MAX_ENTITY_PAGES, Math.max(1, Math.floor(value)))
}

export interface NodePatchReaderOptions {
  node: Pick<WorldStorageNode, 'get'>
  /** Fallback WASM for both shard kinds (tests/single-build deployments). */
  wasm?: Uint8Array
  /** Terrain contract WASM (world-storage-terrain.wasm); falls back to `wasm`. */
  terrainWasm?: Uint8Array
  /** Entities contract WASM (world-storage-entities.wasm); falls back to `wasm`. */
  entityWasm?: Uint8Array
  world: Pick<WorldConfig, 'worldId' | 'epoch'>
  owner: Uint8Array
  writers: Uint8Array[]
  /** Additional attempts after the first on transient offline/timeout failures (0..8, default 2). */
  retries?: number
  /** Per-attempt timeout in ms (default 15000). */
  timeoutMs?: number
  /** Delay between transient retries in ms (default 50). */
  retryDelayMs?: number
  /** Bounded number of entity pages probed (1..16, default 4). */
  maxEntityPages?: number
}

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function withTimeout<T>(promise: Promise<T>, ms: number, shard: string): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) return promise
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new PatchReadError('timeout', `Freenet patch read timeout after ${ms}ms`, shard)),
      ms,
    )
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

export class NodePatchReader implements PatchReader {
  readonly maxEntityPages: number
  private readonly node: Pick<WorldStorageNode, 'get'>
  private readonly terrainWasm: Uint8Array
  private readonly entityWasm: Uint8Array
  private readonly world: Pick<WorldConfig, 'worldId' | 'epoch'>
  private readonly owner: Uint8Array
  private readonly writers: Uint8Array[]
  private readonly retries: number
  private readonly timeoutMs: number
  private readonly retryDelayMs: number

  constructor(options: NodePatchReaderOptions) {
    if (!options?.world?.worldId || typeof options.world.epoch !== 'number')
      throw Error('NodePatchReader world required')
    if (!options.owner || options.owner.length !== 32)
      throw Error('NodePatchReader owner public key required')
    if (!Array.isArray(options.writers) || !options.writers.length)
      throw Error('NodePatchReader writers allowlist required')
    this.node = options.node
    const terrain = options.terrainWasm ?? options.wasm
    const entity = options.entityWasm ?? options.wasm
    if (!terrain || !entity) throw Error('NodePatchReader contract WASM required')
    this.terrainWasm = terrain
    this.entityWasm = entity
    this.world = options.world
    this.owner = options.owner
    this.writers = sortedWriters(
      options.writers.map((k) => {
        if (!(k instanceof Uint8Array) || k.length !== 32)
          throw Error('NodePatchReader writer must be a 32-byte key')
        return k
      }),
    )
    if (this.writers.length > 16) throw Error('NodePatchReader allows at most 16 writers')
    for (let i = 1; i < this.writers.length; i++)
      if (bytesEqual(this.writers[i - 1]!, this.writers[i]!)) throw Error('Duplicate writer key')
    const retries = options.retries ?? 2
    this.retries = Number.isFinite(retries) ? Math.min(8, Math.max(0, Math.floor(retries))) : 2
    const timeoutMs = options.timeoutMs ?? 15000
    this.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15000
    const retryDelayMs = options.retryDelayMs ?? 50
    this.retryDelayMs = Number.isFinite(retryDelayMs) ? Math.max(0, retryDelayMs) : 50
    this.maxEntityPages = clampEntityPages(options.maxEntityPages)
  }

  private terrainParams(cx: number, cz: number, page: number, layer: number): Params {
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

  private entityParams(cx: number, cz: number, page: number): Params {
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

  private async fetchState(
    wasm: Uint8Array,
    params: Params,
    shard: string,
  ): Promise<{ status: PatchReadStatus; bytes: Uint8Array | null }> {
    const paramBytes = encodeParams(params)
    let lastError: PatchReadError | null = null
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      try {
        const bytes = await withTimeout(
          this.node.get(wasm, paramBytes),
          this.timeoutMs,
          shard,
        )
        if (bytes === null)
          return { status: 'not-found', bytes: null }
        return { status: 'verified', bytes: Uint8Array.from(bytes) }
      } catch (error) {
        const classified = classifyPatchError(error, shard)
        if (classified.kind === 'not-found')
          return { status: 'not-found', bytes: null }
        if (classified.kind === 'invalid')
          throw classified
        lastError = classified
        if (
          attempt < this.retries &&
          (classified.kind === 'offline' ||
            classified.kind === 'timeout' ||
            classified.kind === 'unavailable')
        ) {
          await delay(this.retryDelayMs)
          continue
        }
        throw classified
      }
    }
    throw lastError ?? new PatchReadError('unavailable', 'Patch read failed', shard)
  }

  async read(cx: number, cz: number, page: number, layer: number): Promise<TerrainRecord[]> {
    return (await this.readTerrain(cx, cz, page, layer)).records
  }

  async readTerrain(
    cx: number,
    cz: number,
    page: number,
    layer: number,
  ): Promise<PatchReadResult<TerrainRecord>> {
    if (!Number.isInteger(page) || page < 0 || page > MAX_TERRAIN_PAGE)
      throw new PatchReadError('invalid', 'Terrain page out of range', `terrain:${page}:${layer}`)
    if (!Number.isInteger(layer) || layer < 0 || layer > 3)
      throw new PatchReadError('invalid', 'Terrain layer out of range', `terrain:${page}:${layer}`)
    const shard = `terrain:${cx},${cz}:${page}:${layer}`
    const params = this.terrainParams(cx, cz, page, layer)
    const { status, bytes } = await this.fetchState(this.terrainWasm, params, shard)
    if (status === 'not-found' || bytes === null) return { status: 'not-found', records: [] }
    let records: TerrainRecord[]
    try {
      records = decodeTerrainState(bytes)
      for (const record of records) await validateTerrainRecord(record, params)
    } catch (error) {
      throw new PatchReadError(
        'invalid',
        `Invalid terrain shard ${shard}: ${error instanceof Error ? error.message : String(error)}`,
        shard,
      )
    }
    return { status: 'verified', records }
  }

  async readEntity(cx: number, cz: number, page: number): Promise<PatchReadResult<EntityRecord>> {
    if (!Number.isInteger(page) || page < 0 || page >= this.maxEntityPages)
      throw new PatchReadError(
        'invalid',
        `Entity page out of bounded range 0..${this.maxEntityPages - 1}`,
        `entity:${cx},${cz}:${page}`,
      )
    const shard = `entity:${cx},${cz}:${page}`
    const params = this.entityParams(cx, cz, page)
    const { status, bytes } = await this.fetchState(this.entityWasm, params, shard)
    if (status === 'not-found' || bytes === null) return { status: 'not-found', records: [] }
    let records: EntityRecord[]
    try {
      records = decodeEntityState(bytes, MAX_ENTITY_PAGE_SLOTS)
      for (const record of records) await validateEntityRecord(record, params)
    } catch (error) {
      throw new PatchReadError(
        'invalid',
        `Invalid entity shard ${shard}: ${error instanceof Error ? error.message : String(error)}`,
        shard,
      )
    }
    return { status: 'verified', records }
  }
}



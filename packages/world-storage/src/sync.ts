import type { WorldStorageNode } from './node.ts'
import {
  type EntityRecord,
  type Params,
  type TerrainRecord,
  encodeParams,
  sortedWriters,
} from './protocol.ts'
import { bytesEqual, toHex } from './codec.ts'
import {
  decodeEntityState,
  decodeTerrainState,
  encodeEntityState,
  encodeTerrainState,
  mergeEntity,
  mergeTerrain,
  validateEntityRecord,
  validateTerrainRecord,
} from './state.ts'
import { MAX_ENTITY_PAGE_SLOTS, MAX_STATE_RECORDS, MAX_UPDATE_RECORDS } from './constants.ts'
import type { WorldCache } from './cache.ts'

export interface SyncResult {
  records: TerrainRecord[]
  status: 'created' | 'updated' | 'synced' | 'pending'
  bytes: Uint8Array
}

export interface EntitySyncResult {
  records: EntityRecord[]
  status: 'created' | 'updated' | 'synced' | 'pending'
  bytes: Uint8Array
}

export function filterTerrainShard(records: TerrainRecord[], params: Params): TerrainRecord[] {
  if (params.kind !== 3) throw Error('Terrain params required')
  return records.filter(
    (r) =>
      bytesEqual(r.worldId, params.worldId) &&
      r.epoch === params.epoch &&
      r.cx === params.cx &&
      r.cz === params.cz &&
      r.page === params.page &&
      r.layer === params.layer,
  )
}

export function filterEntityShard(records: EntityRecord[], params: Params): EntityRecord[] {
  if (params.kind !== 4) throw Error('Entity params required')
  return records.filter(
    (r) =>
      bytesEqual(r.worldId, params.worldId) &&
      r.epoch === params.epoch &&
      r.cx === params.cx &&
      r.cz === params.cz &&
      r.page === params.page,
  )
}

function clampRecordCap(value: number | undefined, fallback = MAX_UPDATE_RECORDS): number {
  if (value === undefined) return fallback
  if (!Number.isFinite(value)) return fallback
  return Math.max(1, Math.min(MAX_STATE_RECORDS, Math.floor(value)))
}

/**
 * Two-way sync of one ChunkTerrain shard:
 * verify local records -> GET -> verify remote records -> merge by max rank ->
 * PUT when absent else UPDATE only differing records (bounded, idempotent).
 */
export async function syncTerrainShard(options: {
  node: Pick<WorldStorageNode, 'get' | 'put' | 'update'>
  wasm: Uint8Array
  params: Params
  localRecords: TerrainRecord[]
  cache?: WorldCache
  /** Bounded local write cap per shard (default MAX_UPDATE_RECORDS=64). */
  maxRecords?: number
}): Promise<SyncResult> {
  const { node, wasm, params, cache } = options
  if (params.kind !== 3) throw Error('Terrain params required')
  const local = filterTerrainShard(options.localRecords, params)
  const maxRecords = clampRecordCap(options.maxRecords)
  if (local.length > maxRecords)
    throw Error(`Terrain shard write exceeds record cap (${local.length} > ${maxRecords})`)
  for (const r of local) await validateTerrainRecord(r, params)
  const paramBytes = encodeParams(params)
  const remoteBytes = await node.get(wasm, paramBytes)
  const remote = remoteBytes ? decodeTerrainState(remoteBytes) : []
  for (const r of remote) await validateTerrainRecord(r, params)
  const merged = mergeTerrain(remote, local)
  const remoteKeys = new Map(remote.map((r) => [r.cell, toHex(encodeTerrainState([r]))]))
  const toSend = merged.filter((r) => remoteKeys.get(r.cell) !== toHex(encodeTerrainState([r])))
  if (toSend.length > MAX_UPDATE_RECORDS)
    throw Error('Terrain shard delta exceeds bounded update cap')
  if (!remoteBytes) {
    if (merged.length > MAX_STATE_RECORDS)
      throw Error('Terrain shard state exceeds record cap')
    if (merged.length) {
      const state = encodeTerrainState(merged)
      await node.put(wasm, paramBytes, state)
      if (cache?.available) {
        for (const r of local) await cache.deletePending(toHex(r.sig))
      }
      return { records: merged, status: 'created', bytes: state }
    }
    return { records: [], status: 'synced', bytes: new Uint8Array() }
  }
  if (toSend.length) {
    const delta = encodeTerrainState(toSend)
    await node.update(wasm, paramBytes, delta)
    if (cache?.available) {
      for (const r of local) await cache.deletePending(toHex(r.sig))
    }
    return { records: merged, status: 'updated', bytes: delta }
  }
  return { records: merged, status: 'synced', bytes: new Uint8Array() }
}

/**
 * Two-way sync of one ChunkEntities page:
 * verify local records -> GET -> verify remote records -> merge by max rank ->
 * PUT when absent else UPDATE only differing records (bounded, idempotent).
 */
export async function syncEntityShard(options: {
  node: Pick<WorldStorageNode, 'get' | 'put' | 'update'>
  wasm: Uint8Array
  params: Params
  localRecords: EntityRecord[]
  cache?: WorldCache
  /** Bounded local write cap per page (default MAX_UPDATE_RECORDS=64). */
  maxRecords?: number
}): Promise<EntitySyncResult> {
  const { node, wasm, params, cache } = options
  if (params.kind !== 4) throw Error('Entity params required')
  const local = filterEntityShard(options.localRecords, params)
  const maxRecords = clampRecordCap(options.maxRecords, MAX_ENTITY_PAGE_SLOTS)
  if (local.length > maxRecords)
    throw Error(`Entity page write exceeds record cap (${local.length} > ${maxRecords})`)
  for (const r of local) await validateEntityRecord(r, params)
  const paramBytes = encodeParams(params)
  const remoteBytes = await node.get(wasm, paramBytes)
  const remote = remoteBytes ? decodeEntityState(remoteBytes, MAX_ENTITY_PAGE_SLOTS) : []
  for (const r of remote) await validateEntityRecord(r, params)
  const merged = mergeEntity(remote, local)
  const remoteKeys = new Map(remote.map((r) => [r.slot, toHex(encodeEntityState([r]))]))
  const toSend = merged.filter((r) => remoteKeys.get(r.slot) !== toHex(encodeEntityState([r])))
  if (toSend.length > MAX_UPDATE_RECORDS)
    throw Error('Entity page delta exceeds bounded update cap')
  if (merged.length > MAX_ENTITY_PAGE_SLOTS)
    throw Error('Entity page state exceeds slot cap')
  if (!remoteBytes) {
    if (merged.length) {
      const state = encodeEntityState(merged)
      await node.put(wasm, paramBytes, state)
      if (cache?.available) {
        for (const r of local) await cache.deletePending(toHex(r.sig))
      }
      return { records: merged, status: 'created', bytes: state }
    }
    return { records: [], status: 'synced', bytes: new Uint8Array() }
  }
  if (toSend.length) {
    const delta = encodeEntityState(toSend)
    await node.update(wasm, paramBytes, delta)
    if (cache?.available) {
      for (const r of local) await cache.deletePending(toHex(r.sig))
    }
    return { records: merged, status: 'updated', bytes: delta }
  }
  return { records: merged, status: 'synced', bytes: new Uint8Array() }
}

export function normalizeWriters(writers: Uint8Array[]): Uint8Array[] {
  if (!Array.isArray(writers) || !writers.length) throw Error('Writers allowlist required')
  for (const key of writers)
    if (!(key instanceof Uint8Array) || key.length !== 32)
      throw Error('Writer must be a 32-byte key')
  return sortedWriters(writers)
}


import type { WorldStorageNode } from './node.ts'
import { encodeParams, type Params, type TerrainRecord } from './protocol.ts'
import { bytesEqual, toHex } from './codec.ts'
import {
  decodeTerrainState,
  encodeTerrainState,
  mergeTerrain,
  validateTerrainRecord,
} from './state.ts'
import type { WorldCache } from './cache.ts'

export interface SyncResult {
  records: TerrainRecord[]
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

/**
 * Two-way sync of one ChunkTerrain shard:
 * GET -> verify every record -> merge local pending -> PUT when absent else UPDATE with
 * only records the remote does not have (max-register merge is idempotent).
 */
export async function syncTerrainShard(options: {
  node: WorldStorageNode
  wasm: Uint8Array
  params: Params
  localRecords: TerrainRecord[]
  cache?: WorldCache
}): Promise<SyncResult> {
  const { node, wasm, params, cache } = options
  if (params.kind !== 3) throw Error('Terrain params required')
  const local = filterTerrainShard(options.localRecords, params)
  const paramBytes = encodeParams(params)
  const remoteBytes = await node.get(wasm, paramBytes)
  const remote = remoteBytes ? decodeTerrainState(remoteBytes) : []
  for (const r of remote) await validateTerrainRecord(r, params)
  const merged = mergeTerrain(remote, local)
  const remoteKeys = new Map(remote.map((r) => [r.cell, toHex(encodeTerrainState([r]))]))
  const toSend = merged.filter((r) => remoteKeys.get(r.cell) !== toHex(encodeTerrainState([r])))
  if (!remoteBytes) {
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

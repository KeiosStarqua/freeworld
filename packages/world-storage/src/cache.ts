import { toHex } from './codec.ts'
import type { BaseChunk } from './types.ts'

export interface CachedBaseChunk {
  key: string
  worldId: string
  epoch: number
  cx: number
  cz: number
  chunk: BaseChunk
  digest: string
}

export interface CachedPending {
  id: string
  kind: 'terrain' | 'entity'
  worldId: string
  epoch: number
  cx: number
  cz: number
  paramsKey: string
  bytes: Uint8Array
  createdAt: number
}

export interface WorldCache {
  readonly available: boolean
  putBase(
    worldId: Uint8Array | string,
    epoch: number,
    cx: number,
    cz: number,
    chunk: BaseChunk,
  ): Promise<void>
  getBase(
    worldId: Uint8Array | string,
    epoch: number,
    cx: number,
    cz: number,
  ): Promise<CachedBaseChunk | null>
  putSnapshot(kind: string, scope: string, key: string, bytes: Uint8Array): Promise<void>
  getSnapshot(kind: string, scope: string, key: string): Promise<Uint8Array | null>
  putPending(entry: CachedPending): Promise<void>
  deletePending(id: string): Promise<void>
  listPending(): Promise<CachedPending[]>
}

const DB_NAME = 'freeworld-world-storage-v1'

function idOf(v: Uint8Array | string): string {
  return typeof v === 'string' ? v : toHex(v)
}

// In-memory chunk cache for the current page session. Verified terrain lives
// in Freenet contracts; generated base chunks are regenerated deterministically.
export async function openWorldCache(_name = DB_NAME): Promise<WorldCache> {
  const base = new Map<string, CachedBaseChunk>()
  const snapshots = new Map<string, Uint8Array>()
  const pending = new Map<string, CachedPending>()
  return {
    available: true,
    async putBase(worldId, epoch, cx, cz, chunk) {
      const wid = idOf(worldId)
      if(base.size>=96)base.delete(base.keys().next().value!)
      base.set(`${wid}:${epoch}:${cx},${cz}`, {
        key: `${wid}:${epoch}:${cx},${cz}`,
        worldId: wid,
        epoch,
        cx,
        cz,
        chunk,
        digest: `${cx},${cz}:${chunk.heights.length}`,
      })
    },
    async getBase(worldId, epoch, cx, cz) {
      const wid = idOf(worldId)
      return base.get(`${wid}:${epoch}:${cx},${cz}`) ?? null
    },
    async putSnapshot(kind, scope, key, bytes) {
      snapshots.set(`${kind}:${scope}:${key}`, bytes)
    },
    async getSnapshot(kind, scope, key) {
      return snapshots.get(`${kind}:${scope}:${key}`) ?? null
    },
    async putPending(entry) {
      pending.set(entry.id, entry)
    },
    async deletePending(id) {
      pending.delete(id)
    },
    async listPending() {
      return [...pending.values()]
    },
  }
}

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

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error ?? Error('IndexedDB error'))
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? Error('IndexedDB transaction error'))
    tx.onabort = () => reject(tx.error ?? Error('IndexedDB transaction aborted'))
  })
}

export async function openWorldCache(
  idb?: IDBFactory | null,
  name = DB_NAME,
): Promise<WorldCache> {
  // Sandboxed Freenet windows have an opaque origin where indexedDB.open throws.
  let factory: IDBFactory | null = idb ?? null
  if (idb === undefined) {
    try {
      factory = typeof indexedDB !== 'undefined' ? indexedDB : null
    } catch {
      factory = null
    }
  }
  let db: IDBDatabase | null = null
  if (factory) {
    try {
      db = await indexedDBOpen(factory, name)
    } catch {
      db = null
    }
  }
  if (!db) {
    return {
      available: false,
      async putBase() {},
      async getBase() {
        return null
      },
      async putSnapshot() {},
      async getSnapshot() {
        return null
      },
      async putPending() {},
      async deletePending() {},
      async listPending() {
        return []
      },
    }
  }
  return {
    available: true,
    async putBase(worldId, epoch, cx, cz, chunk) {
      const wid = idOf(worldId)
      const entry: CachedBaseChunk = {
        key: `${wid}:${epoch}:${cx},${cz}`,
        worldId: wid,
        epoch,
        cx,
        cz,
        chunk,
        digest: `${cx},${cz}:${chunk.heights.length}`,
      }
      const tx = db.transaction('base', 'readwrite')
      tx.objectStore('base').put(entry)
      await txDone(tx)
    },
    async getBase(worldId, epoch, cx, cz) {
      const wid = idOf(worldId)
      const tx = db.transaction('base', 'readonly')
      const value = await req(tx.objectStore('base').get(`${wid}:${epoch}:${cx},${cz}`))
      return (value as CachedBaseChunk | undefined) ?? null
    },
    async putSnapshot(kind, scope, key, bytes) {
      const tx = db.transaction('snapshots', 'readwrite')
      tx.objectStore('snapshots').put({ key: `${kind}:${scope}:${key}`, bytes })
      await txDone(tx)
    },
    async getSnapshot(kind, scope, key) {
      const tx = db.transaction('snapshots', 'readonly')
      const value = (await req(tx.objectStore('snapshots').get(`${kind}:${scope}:${key}`))) as
        | { bytes: Uint8Array }
        | undefined
      return value?.bytes ?? null
    },
    async putPending(entry) {
      const tx = db.transaction('pending', 'readwrite')
      tx.objectStore('pending').put(entry)
      await txDone(tx)
    },
    async deletePending(id) {
      const tx = db.transaction('pending', 'readwrite')
      tx.objectStore('pending').delete(id)
      await txDone(tx)
    },
    async listPending() {
      const tx = db.transaction('pending', 'readonly')
      const rows = (await req(tx.objectStore('pending').getAll())) as CachedPending[]
      return rows
    },
  }
}

function indexedDBOpen(idb: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = idb.open(name, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('base')) db.createObjectStore('base', { keyPath: 'key' })
      if (!db.objectStoreNames.contains('snapshots'))
        db.createObjectStore('snapshots', { keyPath: 'key' })
      if (!db.objectStoreNames.contains('pending'))
        db.createObjectStore('pending', { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? Error('IndexedDB open error'))
  })
}

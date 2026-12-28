// v2 durable storage namespace (decision 0007) with atomic transactions.
// Old v1 saves (`freeworld-<key>-solo|net`) stay untouched; the v1 adapter in
// store.js only reads them. IndexedDB denial produces an explicit volatile
// descriptor instead of silently falling back to temporary storage.
import type {
  CommitImportEntry,
  CommitIncomingEntry,
  CommitIntentEntry,
  DurableStorage,
  ExpectedHead,
  HeadRecord,
  Identity,
  JournalEntry,
  LegacySave,
  OutboxRecord,
  SignedPacket,
  StoredPacket,
} from '../types.ts'

export const V2_NAMESPACE_PREFIX = 'freeworld-v2-'
export const STORE_NAMES = ['packets', 'heads', 'outbox']

export function v2DatabaseName(scope: unknown): string {
  const clean = String(scope).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 180)
  return V2_NAMESPACE_PREFIX + clean
}

export class HeadConflictError extends Error {
  code: string
  constructor(message = 'author head conflict') {
    super(message)
    this.name = 'HeadConflictError'
    this.code = 'HEAD_CONFLICT'
  }
}

export class StorageUnavailableError extends Error {
  code: string
  constructor(reason = 'storage unavailable') {
    super(reason)
    this.name = 'StorageUnavailableError'
    this.code = 'STORAGE_UNAVAILABLE'
  }
}

function req<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || Error('IndexedDB request failed'))
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error || Error('IndexedDB transaction aborted'))
    tx.onerror = () => reject(tx.error || Error('IndexedDB transaction error'))
  })
}

function matchesHead(current: HeadRecord | null, expected: ExpectedHead | null | undefined): boolean {
  if (!expected) return !current
  if (!current) return expected.id === null || expected.id === undefined
  return (current.packetId ?? current.id) === expected.id && current.seq === expected.seq
}

export function volatileStorage(reason = 'storage unavailable'): DurableStorage {
  return {
    available: false,
    volatile: true,
    reason,
    name: null,
    cas: false,
    async getIdentity() {
      return null
    },
    async putIdentity() {
      throw new StorageUnavailableError(reason)
    },
    async getPackets() {
      return []
    },
    async getHeads() {
      return []
    },
    async getHead() {
      return null
    },
    async getOutbox() {
      return []
    },
    async getJournal() {
      return []
    },
    async commitIntent() {
      throw new StorageUnavailableError(reason)
    },
    async commitIncoming() {
      throw new StorageUnavailableError(reason)
    },
    async commitImport() {
      throw new StorageUnavailableError(reason)
    },
    async putOutbox() {
      throw new StorageUnavailableError(reason)
    },
    async deleteOutbox() {
      throw new StorageUnavailableError(reason)
    },
    async appendJournal() {
      throw new StorageUnavailableError(reason)
    },
    close() {},
  }
}

/** IndexedDB-backed storage; adds the raw `getAll` accessor. */
export interface IdbDurableStorage extends DurableStorage {
  getAll<T = unknown>(store: string): Promise<T[]>
}

export interface OpenStorageOptions {
  indexedDB?: IDBFactory | null
  forceDeny?: boolean
  name?: string
  scope?: string
  profileId?: string
}

export async function openDurableStorage(options: OpenStorageOptions = {}): Promise<DurableStorage> {
  const idb =
    options.indexedDB !== undefined
      ? options.indexedDB
      : typeof indexedDB !== 'undefined'
        ? indexedDB
        : null
  if (!idb || typeof idb.open !== 'function') {
    return volatileStorage('IndexedDB unavailable')
  }
  if (options.forceDeny) return volatileStorage('storage denied')
  const name =
    options.name ??
    v2DatabaseName(options.scope ?? options.profileId ?? 'default')
  let db: IDBDatabase
  try {
    const openReq = idb.open(name, 1)
    const openPromise = new Promise<IDBDatabase>((resolve, reject) => {
      openReq.onupgradeneeded = () => {
        const database = openReq.result
        for (const store of STORE_NAMES) {
          if (!database.objectStoreNames.contains(store))
            database.createObjectStore(store, { keyPath: 'id' })
        }
        if (!database.objectStoreNames.contains('journal'))
          database.createObjectStore('journal', { keyPath: 'key', autoIncrement: true })
        if (!database.objectStoreNames.contains('meta'))
          database.createObjectStore('meta', { keyPath: 'id' })
      }
      openReq.onsuccess = () => resolve(openReq.result)
      openReq.onerror = () => reject(openReq.error || Error('IndexedDB open failed'))
      openReq.onblocked = () => reject(Error('IndexedDB open blocked'))
    })
    db = await openPromise
  } catch (error) {
    const e = error as { name?: string; message?: string } | undefined
    return volatileStorage(e?.name || e?.message || 'IndexedDB denied')
  }

  db.onversionchange = () => {
    try {
      db.close()
    } catch {}
  }

  const storage: IdbDurableStorage = {
    available: true,
    volatile: false,
    reason: null,
    name,
    cas: true,
    async getAll<T = unknown>(store: string): Promise<T[]> {
      const tx = db.transaction(store, 'readonly')
      const done = txDone(tx)
      const result = await req(tx.objectStore(store).getAll())
      await done
      return (result ?? []) as T[]
    },
    async getPackets() {
      return (await storage.getAll<SignedPacket>('packets')).map((p) => ({ m: p.m, s: p.s }))
    },
    async getIdentity() {
      const tx = db.transaction('meta', 'readonly')
      const done = txDone(tx)
      const value = await req(tx.objectStore('meta').get('identity'))
      await done
      return (value as { identity?: Identity } | undefined)?.identity ?? null
    },
    async putIdentity(identity: Identity) {
      if (!identity || typeof identity.pk !== 'string' || !identity.key) {
        throw Error('putIdentity requires a traveler identity')
      }
      const tx = db.transaction('meta', 'readwrite')
      tx.objectStore('meta').put({ id: 'identity', identity })
      await txDone(tx)
    },
    async getHeads() {
      return storage.getAll<HeadRecord>('heads')
    },
    async getHead(author: string) {
      const tx = db.transaction('heads', 'readonly')
      const done = txDone(tx)
      const value = await req(tx.objectStore('heads').get(author))
      await done
      return (value as HeadRecord | undefined) ?? null
    },
    async getOutbox() {
      return storage.getAll<OutboxRecord>('outbox')
    },
    async getJournal() {
      return storage.getAll<JournalEntry>('journal')
    },
    async putOutbox(record: OutboxRecord) {
      const tx = db.transaction('outbox', 'readwrite')
      tx.objectStore('outbox').put({ ...record })
      await txDone(tx)
    },
    async deleteOutbox(id: string) {
      const tx = db.transaction('outbox', 'readwrite')
      tx.objectStore('outbox').delete(id)
      await txDone(tx)
    },
    async appendJournal(entry: JournalEntry) {
      const tx = db.transaction('journal', 'readwrite')
      const { key: _key, ...record } = entry
      tx.objectStore('journal').add(record)
      await txDone(tx)
    },

    // Persist signed bytes, authenticated ID, author head and SavedLocal
    // outbox record in ONE readwrite transaction. The head comparison is a
    // transactional compare-and-set; conflicting writers fail closed.
    async commitIntent(entry: CommitIntentEntry) {
      const { packet, id, author, seq, expectedHead, outbox, journal } = entry
      if (!packet?.m || !packet?.s || !id || !author) {
        throw Error('commitIntent requires packet, id and author')
      }
      const tx = db.transaction(
        ['packets', 'heads', 'outbox', 'journal'],
        'readwrite',
      )
      const done = txDone(tx)
      let failure: unknown = null
      const headStore = tx.objectStore('heads')
      const getReq = headStore.get(author)
      getReq.onsuccess = () => {
        const current = (getReq.result as HeadRecord | undefined) || null
        if (!matchesHead(current, expectedHead)) {
          failure = new HeadConflictError()
          try {
            tx.abort()
          } catch {}
          return
        }
        try {
          tx.objectStore('packets').put({
            id,
            m: packet.m,
            s: packet.s,
            author,
            seq,
          })
          headStore.put({ id: author, author, seq, packetId: id })
          tx.objectStore('outbox').put({ ...outbox, id })
          if (journal) {
            const { key: _key, ...record } = journal
            tx.objectStore('journal').add(record)
          }
        } catch (error) {
          failure = error
          try {
            tx.abort()
          } catch {}
        }
      }
      getReq.onerror = () => {
        failure = getReq.error || Error('head read failed')
        try {
          tx.abort()
        } catch {}
      }
      try {
        await done
      } catch (error) {
        if (failure) throw failure
        if ((error as { name?: string } | undefined)?.name === 'AbortError') throw new HeadConflictError()
        throw error
      }
      return { head: { author, seq, packetId: id } }
    },

    async commitIncoming({ packets = [], heads = [] }: CommitIncomingEntry) {
      if (!packets.length && !heads.length) return
      const stores = heads.length ? ['packets', 'heads'] : ['packets']
      const tx = db.transaction(stores, 'readwrite')
      const done = txDone(tx)
      const packetStore = tx.objectStore('packets')
      for (const p of packets) packetStore.put(p)
      if (heads.length) {
        const headStore = tx.objectStore('heads')
        for (const h of heads) headStore.put(h)
      }
      await done
    },

    async commitImport({ packets = [], outbox = [], journal = [] }: CommitImportEntry) {
      const tx = db.transaction(
        ['packets', 'outbox', 'journal'],
        'readwrite',
      )
      const done = txDone(tx)
      const packetStore = tx.objectStore('packets')
      for (const p of packets) packetStore.put(p)
      const outboxStore = tx.objectStore('outbox')
      for (const o of outbox) outboxStore.put(o)
      const journalStore = tx.objectStore('journal')
      for (const j of journal) {
        const { key: _key, ...record } = j
        journalStore.add(record)
      }
      await done
    },
    close() {
      try {
        db.close()
      } catch {}
    },
  }
  return storage
}

// Legacy v1 identity/events reader. Existing v1 saves are read-only and never
// created or modified unless a caller explicitly seeds a fixture with
// `create: true`; v2 sessions must opt in to reading them.
/** Fixture IndexedDB factories may expose a private `_databases` map. */
type LegacyIdbFactory = IDBFactory & { _databases?: Map<string, unknown> }

async function legacyDatabaseExists(idb: LegacyIdbFactory, name: string): Promise<boolean> {
  if (idb._databases instanceof Map) return idb._databases.has(name)
  if (typeof idb.databases === 'function') {
    try {
      const list = await idb.databases()
      return Array.isArray(list) && list.some((db) => db && db.name === name)
    } catch {}
  }
  return false
}

export async function openV1Legacy({
  indexedDB: idbArg,
  space,
  create = false,
}: {
  indexedDB?: IDBFactory | null
  space: string
  create?: boolean
}): Promise<LegacySave> {
  const idb =
    idbArg !== undefined
      ? idbArg
      : typeof indexedDB !== 'undefined'
        ? indexedDB
        : null
  if (!idb || typeof idb.open !== 'function') {
    return { available: false, volatile: true, identity: null, events: [] }
  }
  const name = 'freeworld-' + space
  if (!create && !(await legacyDatabaseExists(idb, name))) {
    return { available: false, volatile: true, identity: null, events: [], reason: 'missing' }
  }
  return new Promise<LegacySave>((resolve) => {
    let openReq: IDBOpenDBRequest
    try {
      openReq = idb.open(name, 1)
    } catch (error) {
      resolve({
        available: false,
        volatile: true,
        identity: null,
        events: [],
        reason: (error as { name?: string } | null | undefined)?.name,
      })
      return
    }
    openReq.onupgradeneeded = () => {
      if (!create) {
        try {
          openReq.transaction?.abort()
        } catch {}
        return
      }
      if (!openReq.result.objectStoreNames.contains('records'))
        openReq.result.createObjectStore('records')
    }
    openReq.onerror = () =>
      resolve({ available: false, volatile: true, identity: null, events: [], reason: openReq.error?.name })
    openReq.onblocked = () =>
      resolve({ available: false, volatile: true, identity: null, events: [], reason: 'blocked' })
    openReq.onsuccess = async () => {
      const db = openReq.result
      const get = (key: string) =>
        new Promise<unknown>((res, rej) => {
          const tx = db.transaction('records', 'readonly')
          const r = tx.objectStore('records').get(key)
          r.onsuccess = () => res(r.result)
          r.onerror = () => rej(r.error)
        })
      const put = (key: string, value: unknown, add = false) =>
        new Promise<void>((res, rej) => {
          const tx = db.transaction('records', 'readwrite')
          const store = tx.objectStore('records')
          if (add) store.add(value, key)
          else store.put(value, key)
          tx.oncomplete = () => res()
          tx.onabort = () => rej(tx.error)
          tx.onerror = () => rej(tx.error)
        })
      try {
        let identity = (await get('identity')) as Identity | null | undefined
        if (create && !identity) {
          const { newIdentity } = await import('../../../wasm-bindings/src/core.ts')
          identity = (await newIdentity()) as Identity
          try {
            await put('identity', identity, true)
          } catch (error) {
            if ((error as { name?: string } | undefined)?.name !== 'ConstraintError') throw error
            identity = (await get('identity')) as Identity | null | undefined
          }
        }
        const events = ((await get('events')) || []) as SignedPacket[]
        resolve({
          available: true,
          volatile: false,
          readOnly: !create,
          identity: identity ?? null,
          events,
          close() {
            try {
              db.close()
            } catch {}
          },
        })
      } catch (error) {
        resolve({
          available: false,
          volatile: true,
          identity: null,
          events: [],
          reason: (error as { name?: string; message?: string } | undefined)?.name || (error as { message?: string } | undefined)?.message,
        })
      }
    }
  })
}

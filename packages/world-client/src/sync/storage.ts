// Per-session transient storage for the session/outbox view. Durable state is
// owned by Freenet contracts (game action log, identity vault) via WebSocket.
// Callers that pass `forceDeny` get an explicit volatile descriptor.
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

// Per-session in-memory store. No browser IndexedDB: durable state lives in
// Freenet contracts (game action log, identity vault) and is re-read over the
// node WebSocket API; this store only holds the transient session/outbox view.
export interface OpenStorageOptions {
  forceDeny?: boolean
  name?: string
  scope?: string
  profileId?: string
}

export async function openDurableStorage(options: OpenStorageOptions = {}): Promise<DurableStorage> {
  if (options.forceDeny) return volatileStorage('storage denied')
  const name =
    options.name ??
    v2DatabaseName(options.scope ?? options.profileId ?? 'default')
  const packets = new Map<string, StoredPacket>()
  const heads = new Map<string, HeadRecord>()
  const outbox = new Map<string, OutboxRecord>()
  const journal: JournalEntry[] = []
  let identity: Identity | null = null

  const storage: DurableStorage = {
    available: true,
    volatile: true,
    reason: null,
    name,
    cas: true,
    async getIdentity() {
      return identity
    },
    async putIdentity(next: Identity) {
      if (!next || typeof next.pk !== 'string' || !next.key) {
        throw Error('putIdentity requires a traveler identity')
      }
      identity = next
    },
    async getPackets() {
      return [...packets.values()].map((p) => ({ m: p.m, s: p.s }))
    },
    async getHeads() {
      return [...heads.values()]
    },
    async getHead(author: string) {
      return heads.get(author) ?? null
    },
    async getOutbox() {
      return [...outbox.values()]
    },
    async getJournal() {
      return [...journal]
    },
    async putOutbox(record: OutboxRecord) {
      outbox.set(record.id, { ...record })
    },
    async deleteOutbox(id: string) {
      outbox.delete(id)
    },
    async appendJournal(entry: JournalEntry) {
      const { key: _key, ...record } = entry
      journal.push(record as JournalEntry)
    },

    // Signed bytes, authenticated ID, author head and SavedLocal outbox record
    // are committed together; the head comparison is a synchronous CAS.
    async commitIntent(entry: CommitIntentEntry) {
      const { packet, id, author, seq, expectedHead, outbox: record, journal: journalEntry } = entry
      if (!packet?.m || !packet?.s || !id || !author) {
        throw Error('commitIntent requires packet, id and author')
      }
      if (!matchesHead(heads.get(author) ?? null, expectedHead)) {
        throw new HeadConflictError()
      }
      packets.set(id, { id, m: packet.m, s: packet.s, author, seq })
      heads.set(author, { id: author, author, seq, packetId: id } as HeadRecord)
      outbox.set(id, { ...record, id })
      if (journalEntry) {
        const { key: _key, ...stored } = journalEntry
        journal.push(stored as JournalEntry)
      }
      return { head: { author, seq, packetId: id } }
    },

    async commitIncoming({ packets: incoming = [], heads: incomingHeads = [] }: CommitIncomingEntry) {
      for (const p of incoming) packets.set(p.id, { ...p })
      for (const h of incomingHeads) heads.set(h.author ?? (h.id as string), { ...h })
    },

    async commitImport({ packets: incoming = [], outbox: incomingOutbox = [], journal: incomingJournal = [] }: CommitImportEntry) {
      for (const p of incoming) packets.set(p.id, { ...p })
      for (const o of incomingOutbox) outbox.set(o.id, { ...o })
      for (const j of incomingJournal) {
        const { key: _key, ...record } = j
        journal.push(record as JournalEntry)
      }
    },
    close() {},
  }
  return storage
}

// Legacy v1 IndexedDB saves are no longer read or written. The unmaintained v1
// atlas still works through its Freenet contract in shared sessions.
export async function openV1Legacy(_options: { space: string; create?: boolean }): Promise<LegacySave> {
  return { available: false, volatile: true, identity: null, events: [], reason: 'storage removed' }
}

// Durable outbox state machine:
//   Draft -> SavedLocal -> Sent -> TransportAck -> ObservedInState
// Reducer status is independent: Pending | Applied | Rejected.
// Outbox entries are deleted only after observed inclusion in authoritative
// state or an explicitly quarantined terminal input error. A timed-out send is
// marked unknown; recovery reads state and compares before retrying the exact
// same signed bytes (never re-signing).
import { authenticatedId, isTerminalInputError } from '../../../freenet-client/src/packet.ts'
import type {
  DurableStorage,
  OutboxDraft,
  OutboxRecord,
  OutboxState,
  ReducerStatus,
  SignedPacket,
  TraceEvent,
} from '../types.ts'

export const OUTBOX_STATES: readonly OutboxState[] = [
  'Draft',
  'SavedLocal',
  'Sent',
  'TransportAck',
  'ObservedInState',
]
export const REDUCER_STATUSES: readonly ReducerStatus[] = ['Pending', 'Applied', 'Rejected']

const NEXT: Record<OutboxState, Set<OutboxState>> = {
  Draft: new Set(['SavedLocal']),
  SavedLocal: new Set(['Sent']),
  Sent: new Set(['Sent', 'TransportAck', 'ObservedInState']),
  TransportAck: new Set(['TransportAck', 'Sent', 'ObservedInState']),
  ObservedInState: new Set([]),
}

export class OutboxTransitionError extends Error {
  code: string
  constructor(message: string) {
    super(message)
    this.name = 'OutboxTransitionError'
    this.code = 'OUTBOX_TRANSITION'
  }
}

export interface OutboxOptions {
  storage?: DurableStorage | null
  now?: () => number
  trace?: TraceEvent[]
}

export interface OutboxReducerChange {
  id: string
  from: ReducerStatus
  to: ReducerStatus
}

export type OutboxOutcomeChange = {
  id: string
  kind: 'rollback' | 'outcome_change'
  from: ReducerStatus
  to: ReducerStatus
  at: number
}

export interface UnknownReconcileResult {
  id: string
  result: 'observed' | 'unknown' | 'retried_ack' | 'quarantined' | 'failed'
  code?: string
  error?: string
}

type CodedError = { code?: string; message?: string } | undefined

export class Outbox {
  storage: DurableStorage | null | undefined
  now: () => number
  trace: TraceEvent[]
  records: Map<string, OutboxRecord>

  constructor({ storage, now = () => Date.now(), trace = [] }: OutboxOptions = {}) {
    this.storage = storage
    this.now = now
    this.trace = trace
    this.records = new Map()
  }

  async load(): Promise<this> {
    this.records.clear()
    if (!this.storage?.available) return this
    const rows = await this.storage.getOutbox()
    for (const row of rows) this.records.set(row.id, { ...row })
    return this
  }

  traceEvent(kind: string, record: OutboxRecord | null | undefined, extra: Record<string, unknown> = {}): TraceEvent {
    const event: TraceEvent = {
      ...extra,
      kind,
      id: record?.id ?? (extra.id as string | undefined) ?? null,
      state: record?.state ?? null,
      reducerStatus: record?.reducerStatus ?? null,
      unknown: record?.unknown === true,
      at: this.now(),
    }
    this.trace.push(event)
    return event
  }

  draft({ packet, author, seq, reducerStatus = 'Pending' }: {
    packet: SignedPacket
    author: string
    seq: number | null
    reducerStatus?: ReducerStatus
  }): OutboxDraft {
    const id = null
    return {
      id,
      packet: { m: packet.m, s: packet.s },
      author,
      seq,
      state: 'Draft',
      reducerStatus,
      unknown: false,
      attempts: 0,
      quarantined: false,
      createdAt: this.now(),
      updatedAt: this.now(),
    }
  }

  async trackSaved(record: OutboxRecord): Promise<OutboxRecord> {
    const saved: OutboxRecord = { ...record, state: 'SavedLocal', updatedAt: this.now() }
    this.records.set(saved.id, saved)
    this.traceEvent('saved_local', saved)
    return saved
  }

  async _persist(record: OutboxRecord): Promise<OutboxRecord> {
    this.records.set(record.id, record)
    if (this.storage?.available) {
      try {
        await this.storage.putOutbox({ ...record })
      } catch (error) {
        const e = error as CodedError
        record.persistError = e?.code || e?.message || 'persist failed'
      }
    }
    return record
  }

  _require(id: string): OutboxRecord {
    const record = this.records.get(id)
    if (!record) throw new OutboxTransitionError('unknown outbox entry ' + id)
    return record
  }

  async transition(id: string, nextState: OutboxState, patch: Partial<OutboxRecord> = {}): Promise<OutboxRecord> {
    const record = this._require(id)
    if (!NEXT[record.state]?.has(nextState)) {
      throw new OutboxTransitionError(
        `invalid outbox transition ${record.state} -> ${nextState}`,
      )
    }
    const next: OutboxRecord = {
      ...record,
      ...patch,
      state: nextState,
      updatedAt: this.now(),
    }
    if (nextState === 'Sent') next.attempts = record.attempts + 1
    await this._persist(next)
    this.traceEvent('transition', next, {
      from: record.state,
      to: nextState,
    })
    return next
  }

  async markSent(id: string): Promise<OutboxRecord> {
    return this.transition(id, 'Sent')
  }

  async markTransportAck(id: string, _detail?: Record<string, unknown>): Promise<OutboxRecord> {
    return this.transition(id, 'TransportAck', { unknown: false })
  }

  async markUnknown(id: string, reason = 'send_timeout'): Promise<OutboxRecord> {
    const record = this._require(id)
    if (record.state !== 'Sent' && record.state !== 'TransportAck') {
      throw new OutboxTransitionError(
        `cannot mark ${record.state} unknown`,
      )
    }
    const next: OutboxRecord = {
      ...record,
      unknown: true,
      unknownReason: reason,
      updatedAt: this.now(),
    }
    await this._persist(next)
    this.traceEvent('unknown', next, { reason })
    return next
  }

  async noteFailure(id: string, error: unknown): Promise<OutboxRecord> {
    const record = this._require(id)
    const e = error as CodedError
    const next: OutboxRecord = {
      ...record,
      lastError: {
        code: e?.code || 'SEND_FAILED',
        message: e?.message || String(error),
      },
      updatedAt: this.now(),
    }
    await this._persist(next)
    this.traceEvent('send_failure', next, { ...next.lastError })
    return next
  }

  async observe(id: string, detail: Record<string, unknown> = {}): Promise<boolean> {
    const record = this.records.get(id)
    if (!record) return false
    if (record.quarantined) return false
    const next: OutboxRecord = {
      ...record,
      state: 'ObservedInState',
      updatedAt: this.now(),
    }
    this.traceEvent('observed_in_state', next, detail)
    this.records.delete(id)
    if (this.storage?.available) {
      try {
        await this.storage.deleteOutbox(id)
      } catch (error) {
        const e = error as CodedError
        next.persistError = e?.code || e?.message
      }
    }
    return true
  }

  async quarantine(id: string, code: string): Promise<OutboxRecord> {
    if (!isTerminalInputError(code)) {
      throw new OutboxTransitionError(
        `refusing to quarantine non-terminal error ${code}`,
      )
    }
    const record = this._require(id)
    const next: OutboxRecord = {
      ...record,
      quarantined: true,
      quarantineCode: code,
      updatedAt: this.now(),
    }
    this.traceEvent('quarantined', next, { code })
    this.records.delete(id)
    if (this.storage?.available) {
      try {
        await this.storage.deleteOutbox(id)
      } catch (error) {
        const e = error as CodedError
        next.persistError = e?.code || e?.message
      }
      try {
        await this.storage.appendJournal({
          id,
          kind: 'quarantine',
          code,
          at: this.now(),
        })
      } catch {}
    }
    return next
  }

  async updateReducerStatuses(statusById: Map<string, ReducerStatus>): Promise<OutboxReducerChange[]> {
    const changes: OutboxReducerChange[] = []
    for (const [id, status] of statusById) {
      const record = this.records.get(id)
      if (!record) continue
      if (!REDUCER_STATUSES.includes(status)) continue
      if (record.reducerStatus === status) continue
      const previous = record.reducerStatus
      const next: OutboxRecord = {
        ...record,
        reducerStatus: status,
        updatedAt: this.now(),
      }
      await this._persist(next)
      this.traceEvent('reducer_status', next, { from: previous, to: status })
      changes.push({ id, from: previous, to: status })
    }
    return changes
  }

  // Journal updates are independent of outbox lifetime: a late branch can
  // roll back an Applied outcome after its outbox entry was deleted.
  async recordOutcomeChanges(previous: Map<string, ReducerStatus>, current: Map<string, ReducerStatus>): Promise<OutboxOutcomeChange[]> {
    const ids = new Set([...previous.keys(), ...current.keys()])
    const changes: OutboxOutcomeChange[] = []
    for (const id of ids) {
      const from = previous.get(id) ?? 'Pending'
      const to = current.get(id) ?? 'Pending'
      if (from === to) continue
      const rollback = from === 'Applied' && to !== 'Applied'
      const entry: OutboxOutcomeChange = {
        id,
        kind: rollback ? 'rollback' : 'outcome_change',
        from,
        to,
        at: this.now(),
      }
      changes.push(entry)
      this.traceEvent('journal', null, entry)
      if (this.storage?.available) {
        try {
          await this.storage.appendJournal({ ...entry })
        } catch {}
      }
    }
    return changes
  }

  async reconcileUnknown({ readPackets, sendPacket }: {
    readPackets?: () => Promise<SignedPacket[]>
    sendPacket?: (packet: SignedPacket, record: OutboxRecord) => Promise<unknown>
  }): Promise<UnknownReconcileResult[]> {
    const results: UnknownReconcileResult[] = []
    const unknown = [...this.records.values()].filter(
      (r) => r.unknown && !r.quarantined,
    )
    if (!unknown.length) return results
    let remoteIds: Set<string> | null = null
    if (typeof readPackets === 'function') {
      const packets = await readPackets()
      remoteIds = new Set()
      for (const p of packets) {
        try {
          remoteIds.add(await authenticatedId(p))
        } catch {}
      }
    }
    for (const record of unknown) {
      if (remoteIds?.has(record.id)) {
        await this.observe(record.id, { resolution: 'observed_on_read' })
        results.push({ id: record.id, result: 'observed' })
        continue
      }
      if (typeof sendPacket !== 'function') {
        results.push({ id: record.id, result: 'unknown' })
        continue
      }
      try {
        await this.transition(record.id, 'Sent', { unknown: false })
        await sendPacket(record.packet, record)
        await this.markTransportAck(record.id, { retriedExactBytes: true })
        results.push({ id: record.id, result: 'retried_ack' })
      } catch (error) {
        const code = (error as CodedError)?.code
        if (code === 'TIMEOUT') {
          await this.markUnknown(record.id, 'retry_timeout')
          results.push({ id: record.id, result: 'unknown' })
        } else if (isTerminalInputError(code)) {
          await this.quarantine(record.id, code as string)
          results.push({ id: record.id, result: 'quarantined', code })
        } else {
          results.push({
            id: record.id,
            result: 'failed',
            error: (error as CodedError)?.message || String(error),
          })
        }
      }
    }
    return results
  }

  outstanding(): OutboxRecord[] {
    return [...this.records.values()].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    )
  }

  visibleFailures(): OutboxRecord[] {
    return [...this.records.values()].filter(
      (r) =>
        r.unknown ||
        r.reducerStatus === 'Rejected' ||
        r.quarantined ||
        Boolean(r.lastError) ||
        Boolean(r.persistError),
    )
  }
}

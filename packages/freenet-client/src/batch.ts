// Bounded batching, jittered backoff, in-flight caps, invalid-batch splitting
// and reconciliation triggers for durable transport updates.
import type { SignedPacket } from '../../protocol-types/src/index.ts'
import { envelopeBytes } from './packet.ts'

export interface Batch {
  packets: SignedPacket[]
  bytes: number
  cost: number
}

export interface BatchLimits {
  maxBytes?: number
  maxCost?: number
}

/** Error-like value inspected by the batch sender (codes from the node/transport). */
interface ErrorLike {
  code?: string
  message?: string
  invalidBatch?: boolean
}
const asErrorLike = (error: unknown): ErrorLike | undefined =>
  error as ErrorLike | undefined

export type SendOutcome =
  | { status: 'sent'; packet: SignedPacket }
  | {
      status: 'unknown' | 'quarantined' | 'failed'
      packet: SignedPacket
      error: { code: string; message: string }
    }

export const DEFAULT_MAX_BATCH_BYTES = 64 * 1024
export const DEFAULT_MAX_BATCH_COST = 72 * 1024
export const PACKET_COST_BASE = 128
export const DEFAULT_MAX_IN_FLIGHT = 2
export const BACKOFF_MIN_MS = 500
export const BACKOFF_MAX_MS = 30000

export function packetCost(packet: SignedPacket): number {
  return envelopeBytes(packet) + PACKET_COST_BASE
}

export function planBatches(
  packets: SignedPacket[],
  options: BatchLimits = {},
): Batch[] {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BATCH_BYTES
  const maxCost = options.maxCost ?? DEFAULT_MAX_BATCH_COST
  const batches: Batch[] = []
  let current: SignedPacket[] = []
  let bytes = 0
  let cost = 0
  const flush = () => {
    if (!current.length) return
    batches.push({ packets: current, bytes, cost })
    current = []
    bytes = 0
    cost = 0
  }
  for (const packet of packets) {
    const b = envelopeBytes(packet)
    const c = packetCost(packet)
    if (current.length && (bytes + b > maxBytes || cost + c > maxCost)) flush()
    current.push(packet)
    bytes += b
    cost += c
  }
  flush()
  return batches
}

export interface JitterBackoffOptions {
  minMs?: number
  maxMs?: number
  jitter?: () => number
}

export class JitterBackoff {
  minMs: number
  maxMs: number
  jitter: () => number

  constructor(options: JitterBackoffOptions = {}) {
    this.minMs = options.minMs ?? BACKOFF_MIN_MS
    this.maxMs = options.maxMs ?? BACKOFF_MAX_MS
    this.jitter = options.jitter ?? Math.random
  }

  delayMs(attempt: number): number {
    const exp = Math.min(this.maxMs, this.minMs * 2 ** Math.max(0, attempt))
    const sample = Number(this.jitter())
    const boundedSample = Number.isFinite(sample)
      ? Math.min(1, Math.max(0, sample))
      : 0.5
    const jittered = exp * (0.5 + boundedSample)
    return Math.max(this.minMs, Math.min(this.maxMs, Math.round(jittered)))
  }
}

export class InFlightLimiter {
  max: number
  active: number
  peak: number
  waiters: Array<() => void>

  constructor(max = DEFAULT_MAX_IN_FLIGHT) {
    this.max = Math.max(1, max)
    this.active = 0
    this.peak = 0
    this.waiters = []
  }

  acquire(): Promise<void> {
    if (this.active < this.max) {
      this.active++
      this.peak = Math.max(this.peak, this.active)
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => this.waiters.push(resolve))
  }

  release(): void {
    const next = this.waiters.shift()
    if (next) {
      next()
      return
    }
    this.active = Math.max(0, this.active - 1)
  }
}

export interface BatchSenderOptions extends BatchLimits {
  send(packets: SignedPacket[]): Promise<unknown>
  maxInFlight?: number
  limiter?: InFlightLimiter
  isInvalidBatch?(error: unknown): boolean
  isTimeout?(error: unknown): boolean
}

export class BatchSender {
  send: (packets: SignedPacket[]) => Promise<unknown>
  maxInFlight: number
  limiter: InFlightLimiter
  maxBytes: number | undefined
  maxCost: number | undefined
  isInvalidBatch: (error: unknown) => boolean
  isTimeout: (error: unknown) => boolean
  stats: {
    batches: number
    splits: number
    sent: number
    quarantined: number
    unknown: number
    failed: number
  }

  constructor(options: BatchSenderOptions) {
    if (typeof options?.send !== 'function') throw Error('send function required')
    this.send = options.send
    this.maxInFlight = options.maxInFlight ?? DEFAULT_MAX_IN_FLIGHT
    this.limiter = options.limiter ?? new InFlightLimiter(this.maxInFlight)
    this.maxBytes = options.maxBytes
    this.maxCost = options.maxCost
    this.isInvalidBatch =
      options.isInvalidBatch ??
      ((error: unknown) =>
        asErrorLike(error)?.invalidBatch === true ||
        asErrorLike(error)?.code === 'INVALID_BATCH' ||
        asErrorLike(error)?.code === 'INVALID_PACKET')
    this.isTimeout =
      options.isTimeout ?? ((error: unknown) => asErrorLike(error)?.code === 'TIMEOUT')
    this.stats = { batches: 0, splits: 0, sent: 0, quarantined: 0, unknown: 0, failed: 0 }
  }

  async _attempt(
    packets: SignedPacket[],
  ): Promise<Array<SendOutcome | { error: unknown; packets: SignedPacket[] }>> {
    await this.limiter.acquire()
    this.stats.batches++
    try {
      await this.send(packets)
      this.stats.sent += packets.length
      return packets.map((packet): SendOutcome => ({ status: 'sent', packet }))
    } catch (error) {
      return [{ error, packets }]
    } finally {
      this.limiter.release()
    }
  }

  async _sendWithSplit(batch: { packets: SignedPacket[] }): Promise<SendOutcome[]> {
    const outcome = await this._attempt(batch.packets)
    const first = outcome[0]
    if (!first || !('error' in first)) return outcome as SendOutcome[]
    const error = asErrorLike(first.error)
    if (this.isInvalidBatch(error) && batch.packets.length > 1) {
      this.stats.splits++
      const mid = Math.ceil(batch.packets.length / 2)
      const left = { packets: batch.packets.slice(0, mid) }
      const right = { packets: batch.packets.slice(mid) }
      const leftResults = await this._sendWithSplit(left)
      const rightResults = await this._sendWithSplit(right)
      return [...leftResults, ...rightResults]
    }
    if (this.isTimeout(error)) {
      this.stats.unknown += batch.packets.length
      return batch.packets.map((packet): SendOutcome => ({
        status: 'unknown',
        packet,
        error: { code: 'TIMEOUT', message: error?.message || 'timeout' },
      }))
    }
    if (this.isInvalidBatch(error)) {
      this.stats.quarantined += batch.packets.length
      return batch.packets.map((packet): SendOutcome => ({
        status: 'quarantined',
        packet,
        error: {
          code: error?.code || 'BAD_PACKET',
          message: error?.message || String(error),
        },
      }))
    }
    this.stats.failed += batch.packets.length
    return batch.packets.map((packet): SendOutcome => ({
      status: 'failed',
      packet,
      error: { code: error?.code || 'SEND_FAILED', message: error?.message || String(error) },
    }))
  }

  async sendAll(packets: SignedPacket[]): Promise<SendOutcome[]> {
    const batches = planBatches(packets, {
      maxBytes: this.maxBytes,
      maxCost: this.maxCost,
    })
    const results = await Promise.all(batches.map((batch) => this._sendWithSplit(batch)))
    return results.flat()
  }
}

export interface ReconcileResult {
  skipped: boolean
  trigger: string
  packets: SignedPacket[]
  durationMs?: number
}

export interface ReconcilerOptions {
  readState(): Promise<SignedPacket[] | unknown> | SignedPacket[] | unknown
  onPackets?(
    packets: SignedPacket[],
    meta: { trigger: string; source: 'get' },
  ): unknown
  now?: () => number
  minIntervalMs?: number
  healthIntervalMs?: number
  measureBytes?: (packets: SignedPacket[]) => number
}

export class Reconciler {
  readState: ReconcilerOptions['readState']
  onPackets: ReconcilerOptions['onPackets']
  now: () => number
  minIntervalMs: number
  healthIntervalMs: number
  measureBytes: (packets: SignedPacket[]) => number
  lastReadAt: number
  inFlight: Promise<ReconcileResult> | null
  stats: {
    triggers: Record<string, number>
    reads: number
    skipped: number
    bytesRead: number
    fullGetMs: number[]
  }

  constructor(options: ReconcilerOptions) {
    this.readState = options.readState
    this.onPackets = options.onPackets
    this.now = options.now ?? (() => Date.now())
    this.minIntervalMs = options.minIntervalMs ?? 5000
    this.healthIntervalMs = options.healthIntervalMs ?? 30000
    this.measureBytes = options.measureBytes ?? ((packets) => envelopeBytes({ m: JSON.stringify(packets), s: '' }))
    this.lastReadAt = -Infinity
    this.inFlight = null
    this.stats = {
      triggers: {},
      reads: 0,
      skipped: 0,
      bytesRead: 0,
      fullGetMs: [],
    }
  }

  async reconcile(
    trigger = 'manual',
    options: { force?: boolean } = {},
  ): Promise<ReconcileResult> {
    if (this.inFlight) return this.inFlight
    this.stats.triggers[trigger] = (this.stats.triggers[trigger] || 0) + 1
    const now = this.now()
    const automatic = trigger === 'health' || trigger === 'focus'
    if (
      automatic &&
      !options.force &&
      now - this.lastReadAt < this.minIntervalMs
    ) {
      this.stats.skipped++
      return { skipped: true, trigger, packets: [] }
    }
    this.inFlight = (async () => {
      const started = this.now()
      try {
        const packets = await this.readState()
        const list: SignedPacket[] = Array.isArray(packets) ? packets : []
        this.stats.reads++
        this.stats.bytesRead += this.measureBytes(list)
        await this.onPackets?.(list, { trigger, source: 'get' })
        this.lastReadAt = this.now()
        return {
          skipped: false,
          trigger,
          packets: list,
          durationMs: this.lastReadAt - started,
        }
      } finally {
        this.inFlight = null
      }
    })()
    return this.inFlight
  }
}

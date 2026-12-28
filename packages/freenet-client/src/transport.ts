// Generation-fenced durable transport client.
//
// The low-level factory (`open`) returns a transport with:
//   read(): Promise<{key, packets}>
//   subscribe(): Promise<void>
//   send(payload): Promise<unknown>
//   close(): void
// and invokes handlers.onNotification(packets) / handlers.onClose(reason).
//
// Every callback, pending GET, send result and reconnect is fenced by its
// connection generation. Startup performs GET -> subscribe -> GET so events
// between the first GET and the subscription are covered; notifications that
// arrive during bootstrap are buffered and deduplicated by authenticated ID.
import type { PacketId, SignedPacket } from '../../protocol-types/src/index.ts'
import { authenticatedId } from './packet.ts'

/** Packet as handed to `onPackets`: the envelope plus its authenticated ID. */
export type FreshPacket = SignedPacket & { id: PacketId }

export interface ReadResult {
  key?: unknown
  packets?: SignedPacket[]
}

/** Low-level transport returned by `options.open` (see `openTransport`). */
export interface RawTransport {
  read(): Promise<ReadResult>
  subscribe(): Promise<void>
  send(payload: unknown): Promise<unknown>
  close(): void
}

export interface OpenHandlers {
  generation: number
  onNotification(packets: SignedPacket | SignedPacket[] | null | undefined): void
  onClose(reason?: unknown): void
}

export interface PacketsMeta {
  source: 'bootstrap' | 'notification' | 'get'
  generation: number
}

export interface DurableTransportOptions {
  open(handlers: OpenHandlers): Promise<RawTransport>
  key?: unknown
  timeoutMs?: number
  idOf?: (packet: SignedPacket) => Promise<PacketId> | PacketId
  onPackets?(packets: FreshPacket[], meta: PacketsMeta): unknown
  onClose?(reason: unknown, generation: number): void
  onError?(error: unknown): void
}

export interface TransportStats {
  generations: number
  reads: number
  subscribes: number
  sends: number
  notifications: number
  duplicates: number
  buffered: number
  staleCallbacks: number
  timeouts: number
}

/** Narrow an unknown thrown value to its optional string `code`. */
const codeOf = (error: unknown): string | undefined =>
  (error as { code?: string } | null | undefined)?.code

export class StaleGenerationError extends Error {
  code: string
  constructor(message = 'stale connection generation') {
    super(message)
    this.name = 'StaleGenerationError'
    this.code = 'STALE_GENERATION'
  }
}

export class TimeoutError extends Error {
  code: string
  constructor(label = 'request') {
    super(label + ' timeout')
    this.name = 'TimeoutError'
    this.code = 'TIMEOUT'
  }
}

export class TransportClosedError extends Error {
  code: string
  constructor(message = 'transport closed') {
    super(message)
    this.name = 'TransportClosedError'
    this.code = 'TRANSPORT_CLOSED'
  }
}

export function withTimeout<T>(
  promise: T | PromiseLike<T>,
  ms: number | undefined,
  label = 'request',
): Promise<Awaited<T>> {
  if (!ms || ms <= 0) return Promise.resolve(promise) as Promise<Awaited<T>>
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(label)), ms)
  })
  return Promise.race([Promise.resolve(promise), timeout]).finally(() =>
    clearTimeout(timer),
  )
}

export class DurableTransportClient {
  options: DurableTransportOptions
  timeoutMs: number
  generation: number
  transport: RawTransport | null
  key: unknown
  fullKey: unknown
  ready: boolean
  booting: boolean
  closed: boolean
  buffer: SignedPacket[][]
  seen: Map<string, SignedPacket>
  callbacks: DurableTransportOptions
  queue: Promise<unknown>
  stats: TransportStats

  constructor(options: DurableTransportOptions) {
    if (typeof options?.open !== 'function') {
      throw Error('open transport factory required')
    }
    this.options = options
    this.timeoutMs = options.timeoutMs ?? 15000
    this.generation = 0
    this.transport = null
    this.key = options.key ?? null
    this.fullKey = null
    this.ready = false
    this.booting = false
    this.closed = true
    this.buffer = []
    this.seen = new Map()
    this.callbacks = options
    this.queue = Promise.resolve()
    this.stats = {
      generations: 0,
      reads: 0,
      subscribes: 0,
      sends: 0,
      notifications: 0,
      duplicates: 0,
      buffered: 0,
      staleCallbacks: 0,
      timeouts: 0,
    }
  }

  isCurrent(gen: number): boolean {
    return !this.closed && gen === this.generation
  }

  _stale(gen: number): boolean {
    if (!this.isCurrent(gen)) {
      this.stats.staleCallbacks++
      return true
    }
    return false
  }

  async connect(): Promise<number> {
    const gen = ++this.generation
    this.stats.generations++
    this.closed = false
    this.ready = false
    this.booting = true
    this.buffer = []
    const old = this.transport
    this.transport = null
    if (old) {
      try {
        old.close()
      } catch {}
    }
    let transport: RawTransport
    try {
      transport = await this.options.open({
        generation: gen,
        onNotification: (packets: SignedPacket | SignedPacket[] | null | undefined) => this._notification(gen, packets),
        onClose: (reason?: unknown) => this._closed(gen, reason),
      })
    } catch (error) {
      if (gen === this.generation) this.closed = true
      throw error
    }
    if (this._stale(gen)) {
      try {
        transport.close()
      } catch {}
      throw new StaleGenerationError()
    }
    this.transport = transport
    try {
      // 1. Initial GET. Preserve the full contract key returned by the node;
      // UPDATE and later GETs use that full key, never the instance-only key.
      this.stats.reads++
      const first = await withTimeout(
        transport.read(),
        this.timeoutMs,
        'initial GET',
      )
      if (this._stale(gen)) throw new StaleGenerationError()
      if (first?.key) {
        this.key = first.key
        this.fullKey = first.key
      }
      // 2. Subscribe, then 3. second GET covers the GET-to-subscribe gap.
      this.stats.subscribes++
      await withTimeout(transport.subscribe(), this.timeoutMs, 'subscribe')
      if (this._stale(gen)) throw new StaleGenerationError()
      this.stats.reads++
      const second = await withTimeout(
        transport.read(),
        this.timeoutMs,
        'gap GET',
      )
      if (this._stale(gen)) throw new StaleGenerationError()
      if (second?.key) {
        this.key = second.key
        this.fullKey = second.key
      }
      const buffered = this.buffer
      this.buffer = []
      this.booting = false
      this.ready = true
      const packets = [
        ...(first?.packets ?? []),
        ...(second?.packets ?? []),
        ...buffered.flat(),
      ]
      await this._process(gen, packets, 'bootstrap')
      return gen
    } catch (error) {
      if (gen === this.generation) {
        this.booting = false
        this.closed = true
      }
      try {
        transport.close()
      } catch {}
      if (codeOf(error) === 'TIMEOUT') this.stats.timeouts++
      throw error
    }
  }

  _notification(
    gen: number,
    packets: SignedPacket | SignedPacket[] | null | undefined,
  ): void {
    if (!this.isCurrent(gen)) {
      this.stats.staleCallbacks++
      return
    }
    this.stats.notifications++
    const list = Array.isArray(packets) ? packets : packets ? [packets] : []
    if (this.booting) {
      this.stats.buffered += list.length
      this.buffer.push(list)
      return
    }
    this.queue = this.queue
      .then(() => this._process(gen, list, 'notification'))
      .catch((error) => this._fail(gen, error))
  }

  _closed(gen: number, reason: unknown): void {
    if (!this.isCurrent(gen)) {
      this.stats.staleCallbacks++
      return
    }
    this.closed = true
    this.ready = false
    this.booting = false
    this.transport = null
    try {
      this.callbacks.onClose?.(reason, gen)
    } catch (error) {
      this.callbacks.onError?.(error)
    }
  }

  async _process(
    gen: number,
    packets: SignedPacket[],
    source: PacketsMeta['source'],
  ): Promise<FreshPacket[]> {
    if (this._stale(gen)) return []
    const fresh: FreshPacket[] = []
    for (const packet of packets) {
      let id: PacketId
      try {
        id = await (this.options.idOf ?? authenticatedId)(packet)
      } catch {
        // Malformed/unsigned envelopes never mutate state or enter dedup maps.
        continue
      }
      if (this._stale(gen)) return []
      // Dedup by full envelope identity (body ID + signature), never by body
      // hash alone: an invalid twin must not suppress a later valid signature.
      const key = id + '\u0000' + packet.s
      const existing = this.seen.get(key)
      if (existing) {
        this.stats.duplicates++
        continue
      }
      this.seen.set(key, { m: packet.m, s: packet.s })
      fresh.push({ ...packet, id })
    }
    if (fresh.length && !this._stale(gen)) {
      await this.callbacks.onPackets?.(fresh, { source, generation: gen })
    }
    return fresh
  }

  _fail(gen: number, error: unknown): void {
    if (this._stale(gen)) return
    if (codeOf(error) === 'TIMEOUT') this.stats.timeouts++
    try {
      this.callbacks.onError?.(error)
    } catch {}
  }

  async send(
    payload: unknown,
    options: { timeoutMs?: number } = {},
  ): Promise<unknown> {
    const gen = this.generation
    if (this.closed || !this.ready || !this.transport) {
      throw new TransportClosedError()
    }
    this.stats.sends++
    let result: unknown
    try {
      result = await withTimeout(
        this.transport.send(payload),
        options.timeoutMs ?? this.timeoutMs,
        'update',
      )
    } catch (error) {
      if (codeOf(error) === 'TIMEOUT') {
        this.stats.timeouts++
        await this._fail(gen, error)
      }
      if (this._stale(gen)) throw new StaleGenerationError()
      throw error
    }
    // A delayed ACK from an old generation is discarded, never treated as
    // confirmation of the current socket.
    if (gen !== this.generation || this.closed) {
      this.stats.staleCallbacks++
      throw new StaleGenerationError()
    }
    return result
  }

  async read(): Promise<{
    key: unknown
    packets: SignedPacket[]
    fresh: FreshPacket[]
  }> {
    const gen = this.generation
    if (this.closed || !this.transport) throw new TransportClosedError()
    this.stats.reads++
    try {
      const result = await withTimeout(
        this.transport.read(),
        this.timeoutMs,
        'read',
      )
      if (gen !== this.generation || this.closed) {
        this.stats.staleCallbacks++
        throw new StaleGenerationError()
      }
      if (result?.key) {
        this.key = result.key
        this.fullKey = result.key
      }
      const fresh = await this._process(
        gen,
        result?.packets ?? [],
        'get',
      )
      return { key: this.key, packets: result?.packets ?? [], fresh }
    } catch (error) {
      if (codeOf(error) === 'TIMEOUT') this.stats.timeouts++
      if (gen !== this.generation || this.closed) {
        this.stats.staleCallbacks++
        throw new StaleGenerationError()
      }
      throw error
    }
  }

  async subscribe(): Promise<void> {
    const gen = this.generation
    if (this.closed || !this.transport) throw new TransportClosedError()
    this.stats.subscribes++
    try {
      await withTimeout(
        this.transport.subscribe(),
        this.timeoutMs,
        'subscribe',
      )
    } catch (error) {
      if (gen !== this.generation || this.closed) {
        this.stats.staleCallbacks++
        throw new StaleGenerationError()
      }
      throw error
    }
    if (gen !== this.generation || this.closed) {
      throw new StaleGenerationError()
    }
  }

  async reconnect(): Promise<number> {
    return this.connect()
  }

  close(): void {
    this.generation++
    this.closed = true
    this.ready = false
    this.booting = false
    this.buffer = []
    const transport = this.transport
    this.transport = null
    try {
      transport?.close()
    } catch {}
  }
}

export function createDurableTransportClient(
  options: DurableTransportOptions,
): DurableTransportClient {
  return new DurableTransportClient(options)
}

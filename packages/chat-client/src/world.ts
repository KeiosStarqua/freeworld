// World channel transport: the public room lives in its own Freenet contract
// (contracts/world-chat/, never the game contract). publish() sends one signed packet as a
// contract delta; incoming room contents and updates arrive through the shared
// GET -> subscribe -> gap GET client. There is no offline queue: while not
// connected publish() throws OFFLINE and the player keeps their text.
import { DurableTransportClient } from '../../freenet-client/src/transport.ts'
import type { DurableTransportOptions } from '../../freenet-client/src/transport.ts'
import { JitterBackoff } from '../../freenet-client/src/batch.ts'
import { sha256Hex, toBytes } from '../../freenet-client/src/packet.ts'
import { ChatError } from './message.ts'
import type {
  ChatPacketListener,
  ChatStatusListener,
  ChatTransport,
} from './transport.ts'
import type { SignedPacket } from '../../protocol-types/src/index.ts'

export const WORLD_ROOM = 'world'
export type WorldChatState = 'idle' | 'connecting' | 'connected' | 'offline'
export const WORLD_STATES: readonly WorldChatState[] = Object.freeze([
  'idle',
  'connecting',
  'connected',
  'offline',
])

const chatId = (packet: unknown): Promise<string> => {
  const record = packet as { m?: unknown; s?: unknown } | null | undefined
  if (!record || typeof record.m !== 'string' || typeof record.s !== 'string') {
    throw new ChatError('BAD_BODY')
  }
  return sha256Hex(toBytes(record.m))
}

const reasonOf = (error: unknown): string => {
  const e = error as { code?: string; message?: string } | null | undefined
  return e?.code || e?.message || 'offline'
}

export interface WorldChatTransportOptions {
  open: DurableTransportOptions['open']
  key?: unknown
  timeoutMs?: number
  backoff?: { delayMs(attempt: number): number }
  setTimeoutFn?: (fn: () => void, ms: number) => unknown
  clearTimeoutFn?: (id: unknown) => void
  ClientCtor?: typeof DurableTransportClient
}

export class WorldChatTransport implements ChatTransport {
  kind: string
  status: WorldChatState
  error: string | null
  open: DurableTransportOptions['open']
  key: unknown
  timeoutMs: number
  backoff: { delayMs(attempt: number): number }
  setTimeoutFn: (fn: () => void, ms: number) => unknown
  clearTimeoutFn: (id: unknown) => void
  ClientCtor: typeof DurableTransportClient
  listeners: Set<ChatPacketListener>
  statusListeners: Set<ChatStatusListener>
  client: DurableTransportClient | null
  timer: unknown
  attempt: number
  closed: boolean
  starting: boolean

  constructor({
    open,
    key,
    timeoutMs = 15000,
    backoff = new JitterBackoff(),
    setTimeoutFn = (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeoutFn = (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
    ClientCtor = DurableTransportClient,
  }: WorldChatTransportOptions) {
    if (typeof open !== 'function') throw new Error('open transport factory required')
    this.kind = 'world'
    this.status = 'idle'
    this.error = null
    this.open = open
    this.key = key
    this.timeoutMs = timeoutMs
    this.backoff = backoff
    this.setTimeoutFn = setTimeoutFn
    this.clearTimeoutFn = clearTimeoutFn
    this.ClientCtor = ClientCtor
    this.listeners = new Set()
    this.statusListeners = new Set()
    this.client = null
    this.timer = null
    this.attempt = 0
    this.closed = false
    this.starting = false
  }

  canPublish(): boolean {
    return this.status === 'connected'
  }

  subscribe(listener: ChatPacketListener): () => boolean {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onStatus(listener: ChatStatusListener): () => boolean {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  _set(status: WorldChatState, error: string | null = null): void {
    if (this.status === status && this.error === error) return
    this.status = status
    this.error = error
    for (const listener of [...this.statusListeners]) {
      try {
        listener(status, error)
      } catch {}
    }
  }

  // Idempotent; resolves once the first attempt has finished (connected or
  // scheduled for retry). Never rejects.
  async start(): Promise<void> {
    if (this.closed || this.starting || this.client) return
    this.starting = true
    this._set('connecting')
    let client: DurableTransportClient | null = null
    client = new this.ClientCtor({
      open: (handlers) => this.open(handlers),
      key: this.key,
      timeoutMs: this.timeoutMs,
      idOf: chatId,
      onPackets: (packets, meta) => {
        const history = meta?.source !== 'notification'
        for (const { m, s } of packets) {
          for (const listener of [...this.listeners]) {
            try {
              listener({ m, s }, { history })
            } catch {}
          }
        }
      },
      onClose: () => {
        if (this.client === client) this._lost(Object.assign(Error('closed'), { code: 'CLOSED' }))
      },
      onError: () => {},
    })
    this.client = client
    try {
      await client.connect()
      if (this.client !== client || this.closed) return
      this.attempt = 0
      this._set('connected')
    } catch (error) {
      if (this.client === client) this._lost(error)
    } finally {
      this.starting = false
    }
  }

  _lost(error: unknown): void {
    const old = this.client
    this.client = null
    try {
      old?.close()
    } catch {}
    if (this.closed) return
    this._set('offline', reasonOf(error))
    this.clearTimeoutFn(this.timer)
    this.timer = this.setTimeoutFn(() => {
      this.timer = null
      this.start()
    }, this.backoff.delayMs(this.attempt++))
    ;(this.timer as { unref?: () => void } | null)?.unref?.()
  }

  async publish(packet: SignedPacket): Promise<void> {
    const client = this.client
    if (!client || this.status !== 'connected') throw new ChatError('OFFLINE')
    await client.send([{ m: packet.m, s: packet.s }])
  }

  close(): void {
    this.closed = true
    this.clearTimeoutFn(this.timer)
    this.timer = null
    const client = this.client
    this.client = null
    try {
      client?.close()
    } catch {}
    this._set('idle')
    this.listeners.clear()
    this.statusListeners.clear()
  }
}

// World channel transport: the public room lives in its own Freenet contract
// (contracts/world-chat/, never the game contract). publish() sends one signed packet as a
// contract delta; incoming room contents and updates arrive through the shared
// GET -> subscribe -> gap GET client. There is no offline queue: while not
// connected publish() throws OFFLINE and the player keeps their text.
import { DurableTransportClient } from '../../freenet-client/src/transport.js'
import { JitterBackoff } from '../../freenet-client/src/batch.js'
import { sha256Hex, toBytes } from '../../freenet-client/src/packet.js'
import { ChatError } from './message.js'

export const WORLD_ROOM = 'world'
export const WORLD_STATES = Object.freeze(['idle', 'connecting', 'connected', 'offline'])

const chatId = (packet) => {
  if (!packet || typeof packet.m !== 'string' || typeof packet.s !== 'string') {
    throw new ChatError('BAD_BODY')
  }
  return sha256Hex(toBytes(packet.m))
}

export class WorldChatTransport {
  constructor({
    open,
    key,
    timeoutMs = 15000,
    backoff = new JitterBackoff(),
    setTimeoutFn = (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeoutFn = (id) => globalThis.clearTimeout(id),
    ClientCtor = DurableTransportClient,
  }) {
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

  canPublish() {
    return this.status === 'connected'
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onStatus(listener) {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  _set(status, error = null) {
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
  async start() {
    if (this.closed || this.starting || this.client) return
    this.starting = true
    this._set('connecting')
    const client = new this.ClientCtor({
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

  _lost(error) {
    const old = this.client
    this.client = null
    try {
      old?.close()
    } catch {}
    if (this.closed) return
    this._set('offline', error?.code || error?.message || 'offline')
    this.clearTimeoutFn(this.timer)
    this.timer = this.setTimeoutFn(() => {
      this.timer = null
      this.start()
    }, this.backoff.delayMs(this.attempt++))
    this.timer?.unref?.()
  }

  async publish(packet) {
    const client = this.client
    if (!client || this.status !== 'connected') throw new ChatError('OFFLINE')
    await client.send([{ m: packet.m, s: packet.s }])
  }

  close() {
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

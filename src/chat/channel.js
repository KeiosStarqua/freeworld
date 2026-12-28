import {
  ChatError,
  normalizeChatName,
  normalizeChatText,
  signChat,
  verifyChat,
} from './message.js'
import { ChatHistory, InboundLimiter, SendThrottle } from './limits.js'
import { LocalChatTransport } from './transport.js'

// Chat channel: sign -> publish for own messages, verify -> filter -> bound
// -> history for incoming ones. Local-only preferences are consulted but never
// written; history lives in memory only.
export class ChatChannel {
  constructor({
    context,
    identity,
    transport = new LocalChatTransport(),
    prefs = null,
    now = () => Date.now(),
    history = new ChatHistory(),
    throttle = new SendThrottle({ now }),
    inbound = new InboundLimiter({ now }),
  }) {
    this.context = context
    this.identity = identity
    this.transport = transport
    this.prefs = prefs
    this.now = now
    this.history = history
    this.throttle = throttle
    this.inbound = inbound
    this.ownSeq = 0
    this.queue = Promise.resolve()
    this.lastSeq = new Map()
    this.listeners = new Set()
    this.stats = { sent: 0, received: 0, rejected: 0, dropped: 0 }
    this.unsubscribe = transport.subscribe?.((packet, meta) => {
      this.receive(packet, meta).catch(() => {})
    })
  }

  get kind() {
    return this.transport?.kind ?? 'none'
  }

  // 'ready' for transports without a connection lifecycle.
  get status() {
    return this.transport?.status ?? 'ready'
  }

  onStatus(listener) {
    return this.transport?.onStatus?.(listener) ?? (() => {})
  }

  onMessage(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setPreferences(prefs) {
    this.prefs = prefs
  }

  async send(text, { name } = {}) {
    const clean = normalizeChatText(text)
    if (this.transport.canPublish && !this.transport.canPublish()) throw new ChatError('OFFLINE')
    const cleanName = normalizeChatName(name, this.identity.pk)
    const gate = this.throttle.check()
    if (!gate.ok) throw new ChatError('THROTTLED', { retryAfterMs: gate.retryAfterMs })
    this.ownSeq = Math.max(this.ownSeq + 1, this.now())
    const packet = await signChat(this.identity, this.context, {
      seq: this.ownSeq,
      name: cleanName,
      text: clean,
    })
    const sample = await verifyChat(packet, this.context)
    this.throttle.record()
    try {
      await this.transport.publish(packet)
    } catch (error) {
      this.throttle.forget()
      throw new ChatError('SEND_FAILED', { cause: error })
    }
    // The echo from a shared room may already have added this line.
    const entry = this._entry(sample, true)
    if (this.history.add(entry)) {
      this.stats.sent++
      this._emit(entry)
    }
    return { entry, delivered: true }
  }

  // `meta.history` marks initial/bootstrap room contents: they skip the
  // inbound flood guard (they are old, not a burst) and never count as unread.
  // Serialised so concurrent signature checks cannot reorder a batch (which
  // would trip the per-author stale-seq guard on room history).
  receive(packet, meta = {}) {
    const run = this.queue.then(() => this._receive(packet, meta))
    this.queue = run.catch(() => {})
    return run
  }

  async _receive(packet, meta) {
    let sample
    try {
      sample = await verifyChat(packet, this.context)
    } catch (error) {
      this.stats.rejected++
      return { accepted: false, reason: error?.code || 'BAD_CHAT' }
    }
    if (this.history.has(sample.id)) return { accepted: false, reason: 'duplicate' }
    if (sample.author === this.identity.pk) {
      // Own lines seen first via a shared room (echo or history) still count.
      this.ownSeq = Math.max(this.ownSeq, sample.seqNum)
      const own = this._entry(sample, true)
      own.history = meta?.history === true
      this.history.add(own)
      this._emit(own)
      return { accepted: true, entry: own }
    }
    if (this.prefs?.isBlocked?.(sample.author)) {
      this.stats.dropped++
      return { accepted: false, reason: 'blocked' }
    }
    const last = this.lastSeq.get(sample.author) ?? 0
    if (sample.seqNum <= last) {
      this.stats.dropped++
      return { accepted: false, reason: 'stale' }
    }
    if (meta?.history !== true && !this.inbound.allow(sample.author)) {
      this.stats.dropped++
      return { accepted: false, reason: 'rate_limited' }
    }
    this.lastSeq.set(sample.author, sample.seqNum)
    const entry = this._entry(sample, false)
    entry.history = meta?.history === true
    this.history.add(entry)
    this.stats.received++
    this._emit(entry)
    return { accepted: true, entry }
  }

  messages() {
    return this.history.view(this.prefs)
  }

  _entry(sample, own) {
    return {
      id: sample.id,
      author: sample.author,
      name: sample.name,
      text: sample.text,
      seq: sample.seqNum,
      at: this.now(),
      own,
    }
  }

  _emit(entry) {
    for (const listener of [...this.listeners]) {
      try {
        listener(entry)
      } catch {}
    }
  }

  close() {
    this.unsubscribe?.()
    this.listeners.clear()
    this.history.clear()
    try {
      this.transport.close?.()
    } catch {}
  }
}

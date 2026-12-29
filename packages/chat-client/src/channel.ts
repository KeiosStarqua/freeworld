import {
  ChatError,
  normalizeChatName,
  normalizeChatText,
  signChat,
  verifyChat,
} from './message.ts'
import {
  ChatHistory,
  InboundLimiter,
  SendThrottle,
} from './limits.ts'
import type { ChatPreferences } from './limits.ts'
import { LocalChatTransport } from './transport.ts'
import type {
  ChatStatusListener,
  ChatTransport,
  ChatTransportMeta,
} from './transport.ts'
import type {
  ChatMessage,
  SigningIdentity,
  VerifiedChat,
} from '../../protocol-types/src/index.ts'

const errorCode = (error: unknown): string | undefined =>
  (error as { code?: string } | null | undefined)?.code

// The world-chat contract rejects a delta whose seq is more than 5 minutes
// past the room's newest seq (contracts/world-chat/src/room.rs). Keep a margin
// so a quiet room can still be posted to without changing the contract.
const SEQ_HEADROOM_MS = 240_000

export interface ChatChannelStats {
  sent: number
  received: number
  rejected: number
  dropped: number
}

export type ChatReceiveResult =
  | { accepted: false; reason: string }
  | { accepted: true; entry: ChatMessage }

export interface ChatSendResult {
  entry: ChatMessage
  delivered: true
}

export interface ChatChannelOptions {
  context: string
  identity: SigningIdentity
  transport?: ChatTransport
  prefs?: ChatPreferences | null
  now?: () => number
  history?: ChatHistory
  throttle?: SendThrottle
  inbound?: InboundLimiter
}

// Chat channel: sign -> publish for own messages, verify -> filter -> bound
// -> history for incoming ones. Local-only preferences are consulted but never
// written; history lives in memory only.
export class ChatChannel {
  context: string
  identity: SigningIdentity
  transport: ChatTransport
  prefs: ChatPreferences | null
  now: () => number
  history: ChatHistory
  throttle: SendThrottle
  inbound: InboundLimiter
  ownSeq: number
  maxSeq: number
  lastSendAt: number | null
  queue: Promise<unknown>
  lastSeq: Map<string, number>
  listeners: Set<(entry: ChatMessage) => void>
  stats: ChatChannelStats
  unsubscribe: (() => unknown) | undefined

  constructor({
    context,
    identity,
    transport = new LocalChatTransport(),
    prefs = null,
    now = () => Date.now(),
    history = new ChatHistory(),
    throttle = new SendThrottle({ now }),
    inbound = new InboundLimiter({ now }),
  }: ChatChannelOptions) {
    this.context = context
    this.identity = identity
    this.transport = transport
    this.prefs = prefs
    this.now = now
    this.history = history
    this.throttle = throttle
    this.inbound = inbound
    this.ownSeq = 0
    this.maxSeq = 0
    this.lastSendAt = null
    this.queue = Promise.resolve()
    this.lastSeq = new Map()
    this.listeners = new Set()
    this.stats = { sent: 0, received: 0, rejected: 0, dropped: 0 }
    this.unsubscribe = transport.subscribe?.((packet, meta) => {
      this.receive(packet, meta).catch(() => {})
    })
  }

  get kind(): string {
    return this.transport?.kind ?? 'none'
  }

  // 'ready' for transports without a connection lifecycle.
  get status(): string {
    return this.transport?.status ?? 'ready'
  }

  onStatus(listener: ChatStatusListener): () => unknown {
    return this.transport?.onStatus?.(listener) ?? (() => {})
  }

  onMessage(listener: (entry: ChatMessage) => void): () => boolean {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setPreferences(prefs: ChatPreferences | null): void {
    this.prefs = prefs
  }

  async send(text: unknown, { name }: { name?: string | null } = {}): Promise<ChatSendResult> {
    const clean = normalizeChatText(text)
    if (this.transport.canPublish && !this.transport.canPublish()) throw new ChatError('OFFLINE')
    const cleanName = normalizeChatName(name, this.identity.pk)
    // Let room history verification land first so maxSeq knows the room head.
    await this.queue
    const gate = this.throttle.check()
    if (!gate.ok) throw new ChatError('THROTTLED', { retryAfterMs: gate.retryAfterMs })
    const nowMs = this.now()
    const elapsed = this.lastSendAt === null ? 0 : Math.max(0, nowMs - this.lastSendAt)
    const desired = this.lastSendAt === null ? nowMs : this.ownSeq + Math.max(1, elapsed)
    const head = this.maxSeq
    const limit = head > 0 ? head + SEQ_HEADROOM_MS : Number.MAX_SAFE_INTEGER
    const seq = Math.max(this.ownSeq + 1, head + 1, Math.min(desired, limit))
    this.ownSeq = seq
    this.lastSendAt = nowMs
    const packet = await signChat(this.identity, this.context, {
      seq,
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
    if (seq > this.maxSeq) this.maxSeq = seq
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
  receive(packet: unknown, meta: ChatTransportMeta = {}): Promise<ChatReceiveResult> {
    const run = this.queue.then(() => this._receive(packet, meta))
    this.queue = run.catch(() => {})
    return run
  }

  async _receive(packet: unknown, meta: ChatTransportMeta): Promise<ChatReceiveResult> {
    let sample: VerifiedChat
    try {
      sample = await verifyChat(packet, this.context)
    } catch (error) {
      this.stats.rejected++
      return { accepted: false, reason: errorCode(error) || 'BAD_CHAT' }
    }
    if (sample.seqNum > this.maxSeq) this.maxSeq = sample.seqNum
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

  messages(): ChatMessage[] {
    return this.history.view(this.prefs)
  }

  _entry(sample: VerifiedChat, own: boolean): ChatMessage {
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

  _emit(entry: ChatMessage): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(entry)
      } catch {}
    }
  }

  close(): void {
    this.unsubscribe?.()
    this.listeners.clear()
    this.history.clear()
    try {
      this.transport.close?.()
    } catch {}
  }
}

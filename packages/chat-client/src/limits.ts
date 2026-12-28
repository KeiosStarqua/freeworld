// Client-side rate limiting and bounded in-memory history. Pure; time is
// injected so tests are deterministic.
import type { ChatMessage } from '../../protocol-types/src/index.ts'

export const SEND_MIN_GAP_MS = 1000
export const SEND_BURST = 5
export const SEND_WINDOW_MS = 10000
export const INBOUND_MAX = 8
export const INBOUND_WINDOW_MS = 10000
export const HISTORY_LIMIT = 100
const MAX_TRACKED_KEYS = 500

export interface ChatPreferences {
  isBlocked?(author: string): boolean
  filterReason?(input: { author?: unknown; category?: unknown }): unknown
}

export interface SendThrottleOptions {
  minGapMs?: number
  burst?: number
  windowMs?: number
  now?: () => number
}

export interface ThrottleCheck {
  ok: boolean
  retryAfterMs: number
}

// Sliding-window throttle with a minimum gap and a burst cap.
export class SendThrottle {
  minGapMs: number
  burst: number
  windowMs: number
  now: () => number
  times: number[]

  constructor({
    minGapMs = SEND_MIN_GAP_MS,
    burst = SEND_BURST,
    windowMs = SEND_WINDOW_MS,
    now = () => Date.now(),
  }: SendThrottleOptions = {}) {
    this.minGapMs = minGapMs
    this.burst = burst
    this.windowMs = windowMs
    this.now = now
    this.times = []
  }
  check(at: number = this.now()): ThrottleCheck {
    this.times = this.times.filter((t) => at - t < this.windowMs)
    const last = this.times[this.times.length - 1]
    let wait = 0
    if (last !== undefined && at - last < this.minGapMs) wait = this.minGapMs - (at - last)
    if (this.times.length >= this.burst) {
      wait = Math.max(wait, this.windowMs - (at - this.times[0]))
    }
    return wait > 0 ? { ok: false, retryAfterMs: wait } : { ok: true, retryAfterMs: 0 }
  }
  record(at: number = this.now()): void {
    this.times.push(at)
  }
  // Undo the latest record() when a send did not go out.
  forget(): void {
    this.times.pop()
  }
  reset(): void {
    this.times = []
  }
}

export interface InboundLimiterOptions {
  max?: number
  windowMs?: number
  now?: () => number
}

// Per-author inbound flood guard (no min gap; receipt clocks jitter).
export class InboundLimiter {
  max: number
  windowMs: number
  now: () => number
  hits: Map<string, number[]>

  constructor({ max = INBOUND_MAX, windowMs = INBOUND_WINDOW_MS, now = () => Date.now() }: InboundLimiterOptions = {}) {
    this.max = max
    this.windowMs = windowMs
    this.now = now
    this.hits = new Map()
  }
  allow(key: string, at: number = this.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => at - t < this.windowMs)
    if (recent.length >= this.max) {
      this.hits.set(key, recent)
      return false
    }
    recent.push(at)
    this.hits.delete(key)
    this.hits.set(key, recent)
    while (this.hits.size > MAX_TRACKED_KEYS) this.hits.delete(this.hits.keys().next().value!)
    return true
  }
}

export interface ChatHistoryOptions {
  limit?: number
}

// Last-N in-memory history. Never serialised into saves, exports or roots.
export class ChatHistory {
  limit: number
  items: ChatMessage[]
  ids: Set<string>

  constructor({ limit = HISTORY_LIMIT }: ChatHistoryOptions = {}) {
    this.limit = limit
    this.items = []
    this.ids = new Set()
  }
  has(id: string): boolean {
    return this.ids.has(id)
  }
  add(entry: ChatMessage): boolean {
    if (this.ids.has(entry.id)) return false
    this.items.push(entry)
    this.ids.add(entry.id)
    while (this.items.length > this.limit) this.ids.delete(this.items.shift()!.id)
    return true
  }
  // Mute/block are applied at read time so unmuting restores earlier lines.
  view(prefs: ChatPreferences | null = null): ChatMessage[] {
    return this.items.filter(
      (e) => e.own || !prefs?.filterReason?.({ author: e.author }),
    )
  }
  clear(): void {
    this.items = []
    this.ids.clear()
  }
  get size(): number {
    return this.items.length
  }
}

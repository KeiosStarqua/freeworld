// Client-side rate limiting and bounded in-memory history. Pure; time is
// injected so tests are deterministic.
export const SEND_MIN_GAP_MS = 1000
export const SEND_BURST = 5
export const SEND_WINDOW_MS = 10000
export const INBOUND_MAX = 8
export const INBOUND_WINDOW_MS = 10000
export const HISTORY_LIMIT = 100
const MAX_TRACKED_KEYS = 500

// Sliding-window throttle with a minimum gap and a burst cap.
export class SendThrottle {
  constructor({
    minGapMs = SEND_MIN_GAP_MS,
    burst = SEND_BURST,
    windowMs = SEND_WINDOW_MS,
    now = () => Date.now(),
  } = {}) {
    this.minGapMs = minGapMs
    this.burst = burst
    this.windowMs = windowMs
    this.now = now
    this.times = []
  }
  check(at = this.now()) {
    this.times = this.times.filter((t) => at - t < this.windowMs)
    const last = this.times[this.times.length - 1]
    let wait = 0
    if (last !== undefined && at - last < this.minGapMs) wait = this.minGapMs - (at - last)
    if (this.times.length >= this.burst) {
      wait = Math.max(wait, this.windowMs - (at - this.times[0]))
    }
    return wait > 0 ? { ok: false, retryAfterMs: wait } : { ok: true, retryAfterMs: 0 }
  }
  record(at = this.now()) {
    this.times.push(at)
  }
  // Undo the latest record() when a send did not go out.
  forget() {
    this.times.pop()
  }
  reset() {
    this.times = []
  }
}

// Per-author inbound flood guard (no min gap; receipt clocks jitter).
export class InboundLimiter {
  constructor({ max = INBOUND_MAX, windowMs = INBOUND_WINDOW_MS, now = () => Date.now() } = {}) {
    this.max = max
    this.windowMs = windowMs
    this.now = now
    this.hits = new Map()
  }
  allow(key, at = this.now()) {
    const recent = (this.hits.get(key) ?? []).filter((t) => at - t < this.windowMs)
    if (recent.length >= this.max) {
      this.hits.set(key, recent)
      return false
    }
    recent.push(at)
    this.hits.delete(key)
    this.hits.set(key, recent)
    while (this.hits.size > MAX_TRACKED_KEYS) this.hits.delete(this.hits.keys().next().value)
    return true
  }
}

// Last-N in-memory history. Never serialised into saves, exports or roots.
export class ChatHistory {
  constructor({ limit = HISTORY_LIMIT } = {}) {
    this.limit = limit
    this.items = []
    this.ids = new Set()
  }
  has(id) {
    return this.ids.has(id)
  }
  add(entry) {
    if (this.ids.has(entry.id)) return false
    this.items.push(entry)
    this.ids.add(entry.id)
    while (this.items.length > this.limit) this.ids.delete(this.items.shift().id)
    return true
  }
  // Mute/block are applied at read time so unmuting restores earlier lines.
  view(prefs = null) {
    return this.items.filter(
      (e) => e.own || !prefs?.filterReason?.({ author: e.author }),
    )
  }
  clear() {
    this.items = []
    this.ids.clear()
  }
  get size() {
    return this.items.length
  }
}

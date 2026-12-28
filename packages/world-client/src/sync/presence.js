// Presence is a separate channel with its own signing context and does not
// enter durable state, replay indexes or game roots. It is never read by
// economic logic. Public pilots stay disabled until an actor capacity policy
// exists (decision 0005); a local-only fallback is provided.
import { bytesToHex, comparePacketIds, sha256Hex, toBytes } from '../../../freenet-client/src/packet.js'

export const PRESENCE_VERSION = 1
export const STALE_AFTER_MS = 15000
export const SWEEP_INTERVAL_MS = 1000
export const MAX_POSITION_HUNDREDTHS = 7200
export const MAX_SEQ = 4294967295
export const MAX_PRESENCE_BODY_BYTES = 512
export const FACING_STEP = 5

export class PresenceError extends Error {
  constructor(code) {
    super(code)
    this.name = 'PresenceError'
    this.code = code
  }
}

export function quantizePosition(x, z) {
  const qx = Math.round(Number(x) * 100)
  const qz = Math.round(Number(z) * 100)
  if (
    !Number.isInteger(qx) ||
    !Number.isInteger(qz) ||
    Math.abs(qx) > MAX_POSITION_HUNDREDTHS ||
    Math.abs(qz) > MAX_POSITION_HUNDREDTHS
  ) {
    throw new PresenceError('BAD_POSITION')
  }
  return [qx, qz]
}

export function quantizeFacing(degrees) {
  const n = Number(degrees)
  if (!Number.isFinite(n)) throw new PresenceError('BAD_FACING')
  const quantized = ((Math.round(n / FACING_STEP) * FACING_STEP) % 360 + 360) % 360
  return quantized
}

export function isValidRealm(realm) {
  return typeof realm === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(realm)
}

export function isCanonicalSeq(seq) {
  return (
    typeof seq === 'string' &&
    /^[1-9][0-9]*$/.test(seq) &&
    Number(seq) <= MAX_SEQ
  )
}

export function presenceBody(context, author, seq, realm, x, z, facing, visible) {
  return JSON.stringify([
    PRESENCE_VERSION,
    context,
    author,
    String(seq),
    realm,
    x,
    z,
    facing,
    visible,
  ])
}

export function validatePresenceBody(m, expectedContext, expectedAuthor) {
  if (typeof m !== 'string' || toBytes(m).length > MAX_PRESENCE_BODY_BYTES) {
    throw new PresenceError('TOO_LARGE')
  }
  let body
  try {
    body = JSON.parse(m)
  } catch {
    throw new PresenceError('BAD_BODY')
  }
  if (!Array.isArray(body) || body.length !== 9) throw new PresenceError('BAD_BODY')
  const [version, context, author, seq, realm, x, z, facing, visible] = body
  if (version !== PRESENCE_VERSION) throw new PresenceError('BAD_VERSION')
  if (typeof context !== 'string' || context !== expectedContext) {
    throw new PresenceError('BAD_CONTEXT')
  }
  if (typeof author !== 'string' || !/^[0-9a-f]{64}$/.test(author)) {
    throw new PresenceError('BAD_AUTHOR')
  }
  if (expectedAuthor && author !== expectedAuthor) throw new PresenceError('BAD_AUTHOR')
  if (!isCanonicalSeq(seq)) throw new PresenceError('BAD_SEQ')
  if (!isValidRealm(realm)) throw new PresenceError('BAD_REALM')
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(z) ||
    Math.abs(x) > MAX_POSITION_HUNDREDTHS ||
    Math.abs(z) > MAX_POSITION_HUNDREDTHS
  ) {
    throw new PresenceError('BAD_POSITION')
  }
  if (
    !Number.isInteger(facing) ||
    facing < 0 ||
    facing >= 360 ||
    facing % FACING_STEP !== 0
  ) {
    throw new PresenceError('BAD_FACING')
  }
  if (typeof visible !== 'boolean') throw new PresenceError('BAD_VISIBLE')
  if (
    JSON.stringify([
      PRESENCE_VERSION,
      context,
      author,
      seq,
      realm,
      x,
      z,
      facing,
      visible,
    ]) !== m
  ) {
    throw new PresenceError('NON_CANONICAL')
  }
  return { version, context, author, seq, realm, x, z, facing, visible }
}

export async function signPresence(identity, context, fields) {
  if (!isValidRealm(fields.realm)) throw new PresenceError('BAD_REALM')
  const seq = Number(fields.seq)
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_SEQ) {
    throw new PresenceError('BAD_SEQ')
  }
  const [qx, qz] = quantizePosition(fields.x, fields.z)
  const facing = quantizeFacing(fields.facing ?? 0)
  const visible = fields.visible !== false
  const m = presenceBody(
    context,
    identity.pk,
    seq,
    fields.realm,
    qx,
    qz,
    facing,
    visible,
  )
  const signature = await crypto.subtle.sign(
    'Ed25519',
    identity.key,
    toBytes(m),
  )
  return { m, s: bytesToHex(new Uint8Array(signature)) }
}

export async function verifyPresence(packet, context) {
  if (!packet || typeof packet.m !== 'string' || typeof packet.s !== 'string') {
    throw new PresenceError('BAD_BODY')
  }
  if (!/^[0-9a-f]{128}$/.test(packet.s)) throw new PresenceError('BAD_SIGNATURE')
  const sample = validatePresenceBody(packet.m, context)
  if (sample.author && packet.m.length && !packet.m.includes(sample.author)) {
    throw new PresenceError('BAD_AUTHOR')
  }
  const raw = Uint8Array.from(
    sample.author.match(/.{2}/g).map((h) => parseInt(h, 16)),
  )
  let key
  try {
    key = await crypto.subtle.importKey(
      'raw',
      raw,
      { name: 'Ed25519' },
      false,
      ['verify'],
    )
  } catch {
    throw new PresenceError('BAD_AUTHOR')
  }
  const sig = Uint8Array.from(
    packet.s.match(/.{2}/g).map((h) => parseInt(h, 16)),
  )
  let ok = false
  try {
    ok = await crypto.subtle.verify('Ed25519', key, sig, toBytes(packet.m))
  } catch {
    ok = false
  }
  if (!ok) throw new PresenceError('BAD_SIGNATURE')
  const id = await sha256Hex(toBytes(packet.m))
  return { ...sample, seqNum: Number(sample.seq), id }
}

// Canonical ordering: integer sequence ascending, then packet ID byte order
// (lowercase hex string comparison matches byte order).
export function compareSeqId(aSeq, aId, bSeq, bId) {
  const as = Number(aSeq)
  const bs = Number(bSeq)
  if (as !== bs) return as < bs ? -1 : 1
  return comparePacketIds(aId, bId)
}

export class PresenceBook {
  constructor({ staleAfterMs = STALE_AFTER_MS, now = () => Date.now() } = {}) {
    this.staleAfterMs = staleAfterMs
    this.now = now
    this.entries = new Map()
    this.stats = { accepted: 0, staleSamples: 0, sweeps: 0, expired: 0 }
  }

  applySample(sample, { fresh = false, now = this.now() } = {}) {
    const existing = this.entries.get(sample.author)
    if (existing) {
      const order = compareSeqId(
        sample.seqNum ?? sample.seq,
        sample.id,
        existing.seqNum ?? existing.seq,
        existing.id,
      )
      if (order <= 0) {
        this.stats.staleSamples++
        return { accepted: false, reason: order === 0 ? 'duplicate' : 'stale' }
      }
    }
    // A GET/snapshot sample is never treated as fresh activity.
    const lastFreshAt = fresh ? now : null
    const next = {
      author: sample.author,
      seq: String(sample.seq),
      seqNum: sample.seqNum ?? Number(sample.seq),
      id: sample.id,
      realm: sample.realm,
      x: sample.x,
      z: sample.z,
      facing: sample.facing,
      visible: sample.visible,
      lastFreshAt,
    }
    this.entries.set(sample.author, next)
    this.stats.accepted++
    return { accepted: true, sample: next }
  }

  async ingest(packet, context, { fresh = true, now = this.now() } = {}) {
    const sample = await verifyPresence(packet, context)
    return this.applySample(sample, { fresh, now })
  }

  sweep(now = this.now()) {
    this.stats.sweeps++
    const removed = []
    for (const [author, entry] of [...this.entries]) {
      const stale =
        entry.lastFreshAt === null ||
        now - entry.lastFreshAt > this.staleAfterMs
      if (stale) {
        this.entries.delete(author)
        removed.push(author)
      }
    }
    this.stats.expired += removed.length
    return removed
  }

  maxFor(author) {
    const entry = this.entries.get(author)
    if (!entry) return null
    return { seq: entry.seqNum, id: entry.id }
  }

  nextSequence(author) {
    const max = this.maxFor(author)
    return max ? Math.min(MAX_SEQ, max.seq + 1) : 1
  }

  view({ includeHidden = false } = {}) {
    const out = {}
    for (const [author, entry] of this.entries) {
      if (!includeHidden && !entry.visible) continue
      out[author] = [
        `${entry.seq}:${entry.id.slice(0, 8)}`,
        entry.realm,
        entry.x,
        entry.z,
        entry.facing,
      ]
    }
    return out
  }
}

export class LocalPresenceTransport {
  constructor() {
    this.packets = new Map()
    this.listeners = new Set()
  }
  async publish(packet) {
    const id = await sha256Hex(toBytes(packet.m))
    this.packets.set(id, packet)
    for (const listener of this.listeners) {
      try {
        listener(packet)
      } catch {}
    }
    return { id }
  }
  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  async readSnapshot() {
    return [...this.packets.values()]
  }
  async readAuthorMax(context, author) {
    let best = null
    for (const packet of this.packets.values()) {
      try {
        const sample = await verifyPresence(packet, context)
        if (sample.author !== author) continue
        if (!best || compareSeqId(sample.seqNum, sample.id, best.seq, best.id) > 0) {
          best = { seq: sample.seqNum, id: sample.id }
        }
      } catch {}
    }
    return best
  }
}

export class PresenceChannel {
  constructor(options) {
    this.context = options.context
    this.identity = options.identity
    this.transport = options.transport ?? new LocalPresenceTransport()
    this.book = options.book ?? new PresenceBook({ now: options.now })
    this.now = options.now ?? (() => Date.now())
    this.publicPilot = options.publicPilot === true
    this.actorCapacityPolicy = options.actorCapacityPolicy === true
    this.policyDisabled = options.enabled === false
    this.optedOut = options.optedOut === true
    this.resumed = false
    this.ownSeq = 0
    this.lastPublished = null
    this.sweepTimer = null
    this.setIntervalFn = options.setIntervalFn ?? setInterval
    this.clearIntervalFn = options.clearIntervalFn ?? clearInterval
    this.sweepIntervalMs = options.sweepIntervalMs ?? SWEEP_INTERVAL_MS
    this.stats = { published: 0, rejected: 0, reconnectReads: 0, sweepTicks: 0 }
  }

  get enabled() {
    if (this.policyDisabled || this.optedOut) return false
    if (this.publicPilot && !this.actorCapacityPolicy) return false
    return true
  }

  get publishReason() {
    if (this.policyDisabled) return 'policy_disabled'
    if (this.optedOut) return 'opted_out'
    if (this.publicPilot && !this.actorCapacityPolicy) return 'public_pilot_disabled'
    if (!this.resumed) return 'not_resumed'
    return null
  }

  get disclosure() {
    return (
      'Presence is a separate signed channel. Your last published sample may ' +
      'remain visible in that channel until it is overwritten or expires; ' +
      'presence is not stored in the durable game log.'
    )
  }

  async resume() {
    const max = await this.transport.readAuthorMax(this.context, this.identity.pk)
    this.stats.reconnectReads++
    if (max) this.ownSeq = Math.max(this.ownSeq, max.seq)
    // Also fold any snapshot into the local book, without treating it as
    // fresh activity.
    if (typeof this.transport.readSnapshot === 'function') {
      const snapshot = await this.transport.readSnapshot()
      for (const packet of snapshot) {
        try {
          const sample = await verifyPresence(packet, this.context)
          this.book.applySample(sample, { fresh: false, now: this.now() })
        } catch {}
      }
    }
    this.resumed = true
    return this.ownSeq
  }

  async publish({ realm, x, z, yaw, visible = true }) {
    const reason = this.publishReason
    if (reason) return { skipped: reason }
    if (this.ownSeq >= MAX_SEQ) return { skipped: 'seq_exhausted' }
    this.ownSeq++
    const packet = await signPresence(this.identity, this.context, {
      seq: this.ownSeq,
      realm,
      x,
      z,
      facing: yaw,
      visible,
    })
    const sample = await verifyPresence(packet, this.context)
    await this.transport.publish(packet)
    this.book.applySample(sample, { fresh: true, now: this.now() })
    this.stats.published++
    this.lastPublished = {
      seq: this.ownSeq,
      id: sample.id,
      persistedDisclosure: this.disclosure,
    }
    return { seq: this.ownSeq, id: sample.id, packet }
  }

  async receive(packet, { fresh = true, now = this.now() } = {}) {
    try {
      const result = await this.book.ingest(packet, this.context, {
        fresh,
        now,
      })
      if (!result.accepted) this.stats.rejected++
      return result
    } catch (error) {
      this.stats.rejected++
      return { accepted: false, reason: error?.code || 'BAD_PRESENCE' }
    }
  }

  sweep(now = this.now()) {
    this.stats.sweepTicks++
    return this.book.sweep(now)
  }

  startSweep() {
    if (this.sweepTimer) return
    this.sweepTimer = this.setIntervalFn(() => this.sweep(this.now()), this.sweepIntervalMs)
  }

  stopSweep() {
    if (!this.sweepTimer) return
    this.clearIntervalFn(this.sweepTimer)
    this.sweepTimer = null
  }

  optOut() {
    this.optedOut = true
    this.book.entries.delete(this.identity.pk)
    return this.disclosure
  }

  optIn() {
    this.optedOut = false
  }

  view() {
    return this.book.view()
  }

  close() {
    this.stopSweep()
  }
}

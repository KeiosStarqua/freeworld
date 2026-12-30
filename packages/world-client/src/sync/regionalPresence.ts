// Regional presence is a UI-only, bounded interest channel. It shares the v1
// signed `Here` wire shape but never enters durable state, replay indexes or
// economic authority. Expiry uses receiver-local time as a display hint only.
import { toBytes } from '../../../freenet-client/src/packet.ts'
import { sign } from '../../../wasm-bindings/src/core.ts'
import type {
  Identity,
  PresenceApplyResult,
  PresenceBookLike,
  PresenceSample,
  SignedPacket,
} from '../types.ts'
import {
  MAX_POSITION_HUNDREDTHS,
  isValidRealm,
  quantizePosition,
} from './presence.ts'
import { verifyPacket } from './verify.ts'

export const REGION_TILES = 1024
export const MAX_CANONICAL_TILES = 1_048_576
export const MAX_REGIONAL_SEQ = 9_999_999_999_999
export const MAX_REGIONAL_PACKET_BYTES = 512
export const DEFAULT_VIEW_RADIUS = 1
export const DEFAULT_MAX_REGIONS = 9
export const DEFAULT_MAX_PER_REGION = 64
export const DEFAULT_STALE_AFTER_MS = 15_000
export const DEFAULT_MOVING_INTERVAL_MS = 500
export const DEFAULT_IDLE_HEARTBEAT_MS = 6_000
export const DEFAULT_UNSUB_DEBOUNCE_MS = 1_000
export const DEFAULT_MAX_INFLIGHT = 2
export const DEFAULT_MAX_QUEUED_OPS = 16
export const DEFAULT_RETRY_BASE_MS = 250
export const DEFAULT_RETRY_MAX_MS = 4_000

export class RegionalPresenceError extends Error {
  code: string
  constructor(code: string) {
    super(code)
    this.name = 'RegionalPresenceError'
    this.code = code
  }
}

export interface RegionLocation {
  key: string
  worldId: string
  epoch: number
  realm: string
  rx: number
  rz: number
  x: number
  z: number
  tileX: number
  tileZ: number
  regionTiles: number
}

function validateWorldId(worldId: unknown): string {
  if (typeof worldId !== 'string' || !worldId || toBytes(worldId).length > 256) {
    throw new RegionalPresenceError('BAD_WORLD')
  }
  return worldId
}

function validateEpoch(epoch: unknown): number {
  if (!Number.isSafeInteger(epoch) || (epoch as number) < 0 || (epoch as number) > 4_294_967_295) {
    throw new RegionalPresenceError('BAD_EPOCH')
  }
  return epoch as number
}

function validateRealm(realm: unknown): string {
  if (!isValidRealm(realm) || toBytes(realm as string).length > 32) {
    throw new RegionalPresenceError('BAD_REALM')
  }
  return realm as string
}

function validateRegionTiles(regionTiles: unknown): number {
  if (!Number.isSafeInteger(regionTiles) || (regionTiles as number) <= 0) {
    throw new RegionalPresenceError('BAD_REGION_TILES')
  }
  return regionTiles as number
}

/** Deterministic key for one region: world, epoch, realm and region coords. */
export function regionKeyFor(
  worldId: string,
  epoch: number,
  realm: string,
  rx: number,
  rz: number,
): string {
  const world = validateWorldId(worldId)
  const e = validateEpoch(epoch)
  const r = validateRealm(realm)
  if (
    !Number.isSafeInteger(rx) ||
    !Number.isSafeInteger(rz) ||
    Math.abs(rx) > MAX_CANONICAL_TILES ||
    Math.abs(rz) > MAX_CANONICAL_TILES
  ) {
    throw new RegionalPresenceError('BAD_REGION')
  }
  return `freeworld/v1/region/${encodeURIComponent(world)}/e${e}/${r}/${rx},${rz}`
}

export function regionalV1Domain(worldId: string, epoch: number): string {
  const world = validateWorldId(worldId)
  const e = validateEpoch(epoch)
  if (!/^[0-9a-fA-F]{16,}$/.test(world)) {
    throw new RegionalPresenceError('BAD_WORLD')
  }
  return `freeworld/v1/ws1-${world.slice(0, 16).toLowerCase()}-e${e}`
}

function quantizeRegionalPosition(x: unknown, z: unknown): [number, number] {
  try {
    return quantizePosition(x, z)
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code)
        : 'BAD_POSITION'
    throw new RegionalPresenceError(code)
  }
}

export function quantizeRegionalYaw(yaw: unknown): number {
  if (typeof yaw !== 'number' || !Number.isFinite(yaw)) {
    throw new RegionalPresenceError('BAD_YAW')
  }
  const rounded = Math.round(yaw)
  if (Math.abs(rounded) > 360) throw new RegionalPresenceError('BAD_YAW')
  return ((rounded % 360) + 360) % 360
}

export function normalizeRegionalSeq(seq: unknown): string {
  let n: number
  if (typeof seq === 'string' && /^[0-9]{1,13}$/.test(seq)) n = Number(seq)
  else if (typeof seq === 'number') n = seq
  else throw new RegionalPresenceError('BAD_SEQ')
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_REGIONAL_SEQ) {
    throw new RegionalPresenceError('BAD_SEQ')
  }
  return String(n).padStart(13, '0')
}

function locationFromQuantized(
  worldId: string,
  epoch: number,
  realm: string,
  x100: unknown,
  z100: unknown,
  regionTiles: number,
): RegionLocation {
  const tiles = validateRegionTiles(regionTiles)
  if (
    typeof x100 !== 'number' ||
    typeof z100 !== 'number' ||
    !Number.isInteger(x100) ||
    !Number.isInteger(z100) ||
    Math.abs(x100) > MAX_POSITION_HUNDREDTHS ||
    Math.abs(z100) > MAX_POSITION_HUNDREDTHS
  ) {
    throw new RegionalPresenceError('BAD_POSITION')
  }
  const tileX = Math.floor(x100 / 100)
  const tileZ = Math.floor(z100 / 100)
  if (Math.abs(tileX) > MAX_CANONICAL_TILES || Math.abs(tileZ) > MAX_CANONICAL_TILES) {
    throw new RegionalPresenceError('BAD_POSITION')
  }
  const rx = Math.floor(tileX / tiles)
  const rz = Math.floor(tileZ / tiles)
  return {
    key: regionKeyFor(worldId, epoch, realm, rx, rz),
    worldId,
    epoch,
    realm,
    rx,
    rz,
    x: x100,
    z: z100,
    tileX,
    tileZ,
    regionTiles: tiles,
  }
}

/** Map canonical tile positions to a quantized region location. */
export function regionForPosition(
  worldId: string,
  epoch: number,
  realm: string,
  x: number,
  z: number,
  regionTiles = REGION_TILES,
): RegionLocation {
  validateWorldId(worldId)
  validateEpoch(epoch)
  validateRealm(realm)
  validateRegionTiles(regionTiles)
  const [qx, qz] = quantizeRegionalPosition(x, z)
  return locationFromQuantized(worldId, epoch, realm, qx, qz, regionTiles)
}

/** Map already-quantized hundredths coordinates (wire units) to a region. */
export function regionForQuantized(
  worldId: string,
  epoch: number,
  realm: string,
  x100: number,
  z100: number,
  regionTiles = REGION_TILES,
): RegionLocation {
  validateWorldId(worldId)
  validateEpoch(epoch)
  validateRealm(realm)
  return locationFromQuantized(worldId, epoch, realm, x100, z100, regionTiles)
}

export interface RegionalHereFields {
  domain: string
  realm: string
  seq: number | string
  x: number
  z: number
  yaw: number
}

export interface SignedRegionalHere {
  packet: SignedPacket
  seq: string
  x: number
  z: number
  yaw: number
}

function validateV1Domain(domain: unknown): string {
  if (
    typeof domain !== 'string' ||
    !domain.startsWith('freeworld/v1/ws1-') ||
    toBytes(domain).length > 64
  ) {
    throw new RegionalPresenceError('BAD_DOMAIN')
  }
  return domain
}

async function signQuantizedHere(
  identity: Identity,
  domain: string,
  realm: string,
  seq: string,
  qx: number,
  qz: number,
  yaw: number,
): Promise<SignedPacket> {
  if (!identity || typeof identity.pk !== 'string' || !identity.key) {
    throw new RegionalPresenceError('BAD_IDENTITY')
  }
  return sign(identity, domain, realm, seq, { Here: [qx, qz, yaw] })
}

export async function signRegionalHereSample(
  identity: Identity,
  fields: RegionalHereFields,
): Promise<SignedRegionalHere> {
  const domain = validateV1Domain(fields.domain)
  const realm = validateRealm(fields.realm)
  const seq = normalizeRegionalSeq(fields.seq)
  const [qx, qz] = quantizeRegionalPosition(fields.x, fields.z)
  const yaw = quantizeRegionalYaw(fields.yaw)
  const packet = await signQuantizedHere(identity, domain, realm, seq, qx, qz, yaw)
  return { packet, seq, x: qx, z: qz, yaw }
}

export interface RegionalPresenceSample {
  author: string
  seq: string
  seqNum: number
  id: string
  realm: string
  x: number
  z: number
  yaw: number
  regionKey: string
  /** Receiver-local arrival time; display/expiry hint only. */
  receivedAt: number
}

export type RegionalApplyResult =
  | { accepted: true; sample: RegionalPresenceSample }
  | { accepted: false; reason: string }

export type RegionalUnsubscribe = () => unknown | PromiseLike<unknown> | void

export interface RegionalPresenceTransport {
  publish(regionKey: string, packet: SignedPacket): unknown | PromiseLike<unknown>
  subscribe(
    regionKey: string,
    handler: (packet: unknown) => void,
  ): RegionalUnsubscribe | PromiseLike<RegionalUnsubscribe>
}

export interface RegionalPresenceStats {
  published: number
  publishFailures: number
  subscribed: number
  unsubscribed: number
  interestFailures: number
  retries: number
  droppedJobs: number
  accepted: number
  rejected: number
  duplicate: number
  stale: number
  selfIgnored: number
  wrongRegion: number
  overflowRejected: number
  evicted: number
  handoffs: number
  expired: number
}

export interface RegionalPresenceManagerOptions {
  identity: Identity
  worldId: string
  epoch: number
  realm: string
  domain?: string
  transport: RegionalPresenceTransport
  regionTiles?: number
  viewRadius?: number
  maxRegions?: number
  maxPerRegion?: number
  staleAfterMs?: number
  movingIntervalMs?: number
  idleHeartbeatMs?: number
  unsubscribeDebounceMs?: number
  maxInflight?: number
  maxQueuedOps?: number
  retryBaseMs?: number
  retryMaxMs?: number
  now?: () => number
  /** Optional UI presentation hook fired for each accepted remote sample. */
  onSample?: (sample: RegionalPresenceSample, regionKey: string) => void
}

export interface RegionalPlayerPosition {
  x: number
  z: number
  yaw?: number
}

export interface RegionalUpdateResult {
  regionKey: string
  packet: SignedPacket | null
  activeRegions: string[]
  queuedOps: number
  inflightOps: number
  retryAt: number | null
}

export interface RegionalVisibleOptions {
  now?: number
  includeStale?: boolean
}

interface MaintainedRegion {
  rx: number
  rz: number
  droppedAt: number | null
}

interface InterestJob {
  kind: 'subscribe' | 'unsubscribe'
  regionKey: string
  rx: number
  rz: number
  priority: number
  attempts: number
  nextAt: number
  seq: number
}

interface PublishRetry {
  regionKey: string
  packet: SignedPacket
  position: { x: number; z: number; yaw: number }
  attempts: number
  nextAt: number
}

interface PlayerState {
  x: number
  z: number
  yaw: number
  rx: number
  rz: number
  regionKey: string
}

interface RegionMeta {
  rx: number
  rz: number
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    !!value &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

function errorCode(error: unknown, fallback: string): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string' && code) return code
  }
  return fallback
}

function positiveInt(value: number | undefined, fallback: number, name: string): number {
  const resolved = value ?? fallback
  if (!Number.isSafeInteger(resolved) || resolved <= 0) {
    throw new RegionalPresenceError(`BAD_${name.toUpperCase()}`)
  }
  return resolved
}

export class RegionalPresenceManager {
  identity: Identity
  worldId: string
  epoch: number
  realm: string
  domain: string
  transport: RegionalPresenceTransport
  regionTiles: number
  viewRadius: number
  maxRegions: number
  maxPerRegion: number
  staleAfterMs: number
  movingIntervalMs: number
  idleHeartbeatMs: number
  unsubscribeDebounceMs: number
  maxInflight: number
  maxQueuedOps: number
  retryBaseMs: number
  retryMaxMs: number
  now: () => number
  onSample: ((sample: RegionalPresenceSample, regionKey: string) => void) | null

  stats: RegionalPresenceStats
  player: PlayerState | null
  maintained: Map<string, MaintainedRegion>
  activeSubs: Map<string, RegionalUnsubscribe>
  regionMeta: Map<string, RegionMeta>
  pendingOps: Map<string, InterestJob>
  inflightJobs: Map<number, InterestJob>
  inflightRegions: Map<string, InterestJob>
  interestInflight: number
  pumping: boolean
  jobSeq: number
  closed: boolean

  publishPending: boolean
  publishRetry: PublishRetry | null
  lastPublishedAt: number | null
  lastPublishedPosition: { x: number; z: number; yaw: number } | null
  lastSeq: number

  regions: Map<string, Map<string, RegionalPresenceSample>>
  latestByAuthor: Map<string, { seqNum: number; regionKey: string }>

  constructor(options: RegionalPresenceManagerOptions) {
    this.identity = options.identity
    if (!this.identity || typeof this.identity.pk !== 'string') {
      throw new RegionalPresenceError('BAD_IDENTITY')
    }
    this.worldId = validateWorldId(options.worldId)
    this.epoch = validateEpoch(options.epoch)
    this.realm = validateRealm(options.realm)
    this.domain = validateV1Domain(
      options.domain ?? regionalV1Domain(this.worldId, this.epoch),
    )
    this.transport = options.transport
    if (
      !this.transport ||
      typeof this.transport.publish !== 'function' ||
      typeof this.transport.subscribe !== 'function'
    ) {
      throw new RegionalPresenceError('BAD_TRANSPORT')
    }
    this.regionTiles = validateRegionTiles(options.regionTiles ?? REGION_TILES)
    const viewRadius = options.viewRadius ?? DEFAULT_VIEW_RADIUS
    if (!Number.isSafeInteger(viewRadius) || viewRadius < 0 || viewRadius > 16) {
      throw new RegionalPresenceError('BAD_VIEW_RADIUS')
    }
    this.viewRadius = viewRadius
    this.maxRegions = positiveInt(options.maxRegions, DEFAULT_MAX_REGIONS, 'max_regions')
    this.maxPerRegion = positiveInt(options.maxPerRegion, DEFAULT_MAX_PER_REGION, 'max_per_region')
    this.staleAfterMs = positiveInt(options.staleAfterMs, DEFAULT_STALE_AFTER_MS, 'stale_after_ms')
    this.movingIntervalMs = positiveInt(
      options.movingIntervalMs,
      DEFAULT_MOVING_INTERVAL_MS,
      'moving_interval_ms',
    )
    if (this.movingIntervalMs < 500) {
      throw new RegionalPresenceError('BAD_MOVING_INTERVAL')
    }
    this.idleHeartbeatMs = positiveInt(
      options.idleHeartbeatMs,
      DEFAULT_IDLE_HEARTBEAT_MS,
      'idle_heartbeat_ms',
    )
    if (this.idleHeartbeatMs < 5000 || this.idleHeartbeatMs > 8000) {
      throw new RegionalPresenceError('BAD_IDLE_HEARTBEAT')
    }
    const debounce = options.unsubscribeDebounceMs ?? DEFAULT_UNSUB_DEBOUNCE_MS
    if (!Number.isFinite(debounce) || debounce < 0) {
      throw new RegionalPresenceError('BAD_UNSUB_DEBOUNCE')
    }
    this.unsubscribeDebounceMs = debounce
    this.maxInflight = positiveInt(options.maxInflight, DEFAULT_MAX_INFLIGHT, 'max_inflight')
    this.maxQueuedOps = positiveInt(options.maxQueuedOps, DEFAULT_MAX_QUEUED_OPS, 'max_queued_ops')
    this.retryBaseMs = positiveInt(options.retryBaseMs, DEFAULT_RETRY_BASE_MS, 'retry_base_ms')
    this.retryMaxMs = positiveInt(options.retryMaxMs, DEFAULT_RETRY_MAX_MS, 'retry_max_ms')
    if (this.retryMaxMs < this.retryBaseMs) {
      throw new RegionalPresenceError('BAD_RETRY_MAX')
    }
    this.now = options.now ?? (() => Date.now())
    this.onSample = options.onSample ?? null

    this.stats = {
      published: 0,
      publishFailures: 0,
      subscribed: 0,
      unsubscribed: 0,
      interestFailures: 0,
      retries: 0,
      droppedJobs: 0,
      accepted: 0,
      rejected: 0,
      duplicate: 0,
      stale: 0,
      selfIgnored: 0,
      wrongRegion: 0,
      overflowRejected: 0,
      evicted: 0,
      handoffs: 0,
      expired: 0,
    }
    this.player = null
    this.maintained = new Map()
    this.activeSubs = new Map()
    this.regionMeta = new Map()
    this.pendingOps = new Map()
    this.inflightJobs = new Map()
    this.inflightRegions = new Map()
    this.interestInflight = 0
    this.pumping = false
    this.jobSeq = 0
    this.closed = false

    this.publishPending = false
    this.publishRetry = null
    this.lastPublishedAt = null
    this.lastPublishedPosition = null
    this.lastSeq = 0

    this.regions = new Map()
    this.latestByAuthor = new Map()
  }

  activeRegions(): string[] {
    return [...this.activeSubs.keys()].sort()
  }

  queuedOps(): string[] {
    return [...this.pendingOps.values()]
      .sort((a, b) => a.priority - b.priority || a.seq - b.seq)
      .map((job) => `${job.kind}:${job.regionKey}`)
  }

  playerPriority(rx: number, rz: number, regionKey: string, kind: InterestJob['kind']): number {
    const p = this.player
    if (!p) return kind === 'subscribe' ? 10 : 1000
    const dx = Math.abs(rx - p.rx)
    const dz = Math.abs(rz - p.rz)
    const distance = Math.max(dx, dz) * 10 + dx + dz
    if (kind === 'subscribe') return regionKey === p.regionKey ? 1 : 10 + distance
    return 1000 + distance
  }

  targetRegions(p: PlayerState): Array<{ key: string; rx: number; rz: number; priority: number }> {
    const out: Array<{ key: string; rx: number; rz: number; priority: number }> = []
    const r = this.viewRadius
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const rx = p.rx + dx
        const rz = p.rz + dz
        if (Math.abs(rx) > MAX_CANONICAL_TILES || Math.abs(rz) > MAX_CANONICAL_TILES) {
          continue
        }
        let key: string
        try {
          key = regionKeyFor(this.worldId, this.epoch, this.realm, rx, rz)
        } catch {
          continue
        }
        out.push({
          key,
          rx,
          rz,
          priority: dx === 0 && dz === 0 ? 0 : 1 + dx * dx + dz * dz,
        })
      }
    }
    out.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority
      const adx = Math.abs(a.rx - p.rx)
      const adz = Math.abs(a.rz - p.rz)
      const bdx = Math.abs(b.rx - p.rx)
      const bdz = Math.abs(b.rz - p.rz)
      if (adx + adz !== bdx + bdz) return adx + adz - (bdx + bdz)
      if (a.rx !== b.rx) return a.rx - b.rx
      return a.rz - b.rz
    })
    return out.slice(0, this.maxRegions)
  }

  applyInterest(now: number): void {
    const p = this.player
    if (!p) return
    const target = this.targetRegions(p)
    const targetKeys = new Set(target.map((entry) => entry.key))
    for (const entry of target) {
      const existing = this.maintained.get(entry.key)
      if (existing) {
        existing.rx = entry.rx
        existing.rz = entry.rz
        existing.droppedAt = null
      } else {
        this.maintained.set(entry.key, { rx: entry.rx, rz: entry.rz, droppedAt: null })
      }
      this.regionMeta.set(entry.key, { rx: entry.rx, rz: entry.rz })
    }
    for (const [key, entry] of [...this.maintained]) {
      if (targetKeys.has(key)) continue
      if (entry.droppedAt === null) entry.droppedAt = now
      if (now - entry.droppedAt >= this.unsubscribeDebounceMs) {
        this.removeMaintained(key, entry, now)
      }
    }
    while (this.maintained.size > this.maxRegions) {
      let victimKey: string | null = null
      let victimEntry: MaintainedRegion | null = null
      let bestDistance = -1
      for (const [key, entry] of this.maintained) {
        if (targetKeys.has(key)) continue
        const distance = Math.max(Math.abs(entry.rx - p.rx), Math.abs(entry.rz - p.rz))
        if (
          distance > bestDistance ||
          (distance === bestDistance && victimKey !== null && key > victimKey)
        ) {
          victimKey = key
          victimEntry = entry
          bestDistance = distance
        }
      }
      if (victimKey === null || victimEntry === null) break
      this.removeMaintained(victimKey, victimEntry, now)
    }

    for (const [key, job] of [...this.pendingOps]) {
      if (!this.maintained.has(key) && job.kind === 'subscribe') {
        this.pendingOps.delete(key)
      }
    }
    for (const [key, entry] of this.maintained) {
      const meta = { rx: entry.rx, rz: entry.rz }
      this.regionMeta.set(key, meta)
      if (this.activeSubs.has(key)) {
        const pending = this.pendingOps.get(key)
        if (pending && pending.kind === 'unsubscribe') this.pendingOps.delete(key)
        continue
      }
      const pending = this.pendingOps.get(key)
      if (pending && pending.kind === 'subscribe') {
        pending.priority = this.playerPriority(entry.rx, entry.rz, key, 'subscribe')
        continue
      }
      if (pending && pending.kind === 'unsubscribe') this.pendingOps.delete(key)
      const inflight = this.inflightRegions.get(key)
      if (inflight && inflight.kind === 'subscribe') continue
      this.enqueueInterest('subscribe', key, meta, now)
    }
    for (const key of [...this.activeSubs.keys()]) {
      if (this.maintained.has(key)) continue
      const pending = this.pendingOps.get(key)
      if (pending && pending.kind === 'unsubscribe') {
        const meta = this.regionMeta.get(key)
        if (meta) pending.priority = this.playerPriority(meta.rx, meta.rz, key, 'unsubscribe')
        continue
      }
      if (pending && pending.kind === 'subscribe') this.pendingOps.delete(key)
      const inflight = this.inflightRegions.get(key)
      if (inflight && inflight.kind === 'unsubscribe') continue
      const meta = this.regionMeta.get(key) ?? { rx: p.rx, rz: p.rz }
      this.enqueueInterest('unsubscribe', key, meta, now)
    }
  }

  removeMaintained(key: string, entry: MaintainedRegion, now: number): void {
    this.maintained.delete(key)
    const pending = this.pendingOps.get(key)
    if (pending && pending.kind === 'subscribe') this.pendingOps.delete(key)
    if (this.activeSubs.has(key)) {
      const meta = this.regionMeta.get(key) ?? { rx: entry.rx, rz: entry.rz }
      this.enqueueInterest('unsubscribe', key, meta, now)
    }
  }

  enqueueInterest(
    kind: InterestJob['kind'],
    regionKey: string,
    meta: RegionMeta,
    now: number,
  ): void {
    this.regionMeta.set(regionKey, meta)
    const active = this.activeSubs.has(regionKey)
    const existing = this.pendingOps.get(regionKey)
    if (kind === 'subscribe') {
      if (active) {
        if (existing && existing.kind === 'unsubscribe') this.pendingOps.delete(regionKey)
        return
      }
      if (existing) {
        if (existing.kind === 'subscribe') {
          existing.priority = this.playerPriority(meta.rx, meta.rz, regionKey, 'subscribe')
          return
        }
        this.pendingOps.delete(regionKey)
      }
      const inflight = this.inflightRegions.get(regionKey)
      if (inflight && inflight.kind === 'subscribe') return
    } else {
      if (!active) {
        if (existing && existing.kind === 'subscribe') this.pendingOps.delete(regionKey)
        return
      }
      if (existing) {
        if (existing.kind === 'unsubscribe') {
          existing.priority = this.playerPriority(meta.rx, meta.rz, regionKey, 'unsubscribe')
          return
        }
        this.pendingOps.delete(regionKey)
      }
      const inflight = this.inflightRegions.get(regionKey)
      if (inflight && inflight.kind === 'unsubscribe') return
    }
    const job: InterestJob = {
      kind,
      regionKey,
      rx: meta.rx,
      rz: meta.rz,
      priority: this.playerPriority(meta.rx, meta.rz, regionKey, kind),
      attempts: 0,
      nextAt: now,
      seq: ++this.jobSeq,
    }
    if (this.pendingOps.size >= this.maxQueuedOps) {
      let worstKey: string | null = null
      let worst: InterestJob | null = null
      for (const [key, pending] of this.pendingOps) {
        if (
          !worst ||
          pending.priority > worst.priority ||
          (pending.priority === worst.priority && pending.seq > worst.seq)
        ) {
          worst = pending
          worstKey = key
        }
      }
      if (
        worstKey !== null &&
        worst !== null &&
        (worst.priority > job.priority ||
          (worst.priority === job.priority && worst.seq > job.seq))
      ) {
        this.pendingOps.delete(worstKey)
        this.stats.droppedJobs++
      } else {
        this.stats.droppedJobs++
        return
      }
    }
    this.pendingOps.set(regionKey, job)
  }

  pumpInterest(now: number): void {
    if (this.closed || this.pumping) return
    this.pumping = true
    try {
      while (this.interestInflight < this.maxInflight) {
        let best: InterestJob | null = null
        for (const job of this.pendingOps.values()) {
          if (job.nextAt > now) continue
          if (
            !best ||
            job.priority < best.priority ||
            (job.priority === best.priority && job.seq < best.seq)
          ) {
            best = job
          }
        }
        if (!best) break
        this.pendingOps.delete(best.regionKey)
        if (best.kind === 'subscribe' && this.activeSubs.has(best.regionKey)) continue
        if (best.kind === 'unsubscribe' && !this.activeSubs.has(best.regionKey)) continue
        this.startInterestJob(best, now)
      }
    } finally {
      this.pumping = false
    }
  }

  startInterestJob(job: InterestJob, now: number): void {
    this.interestInflight++
    this.inflightJobs.set(job.seq, job)
    this.inflightRegions.set(job.regionKey, job)
    if (job.kind === 'subscribe') {
      let result: unknown
      try {
        result = this.transport.subscribe(job.regionKey, (packet: unknown) => {
          void this.receiveFromRegion(job.regionKey, packet)
        })
      } catch (error) {
        this.failInterestJob(job, error, now)
        return
      }
      if (isPromiseLike(result)) {
        Promise.resolve(result).then(
          (unsub) => this.completeSubscribe(job, unsub),
          (error) => this.failInterestJob(job, error, this.now()),
        )
      } else {
        this.completeSubscribe(job, result)
      }
      return
    }
    const unsub = this.activeSubs.get(job.regionKey)
    if (!unsub) {
      this.finishJobSlot(job)
      this.pumpInterest(now)
      return
    }
    let result: unknown
    try {
      result = unsub()
    } catch (error) {
      this.failInterestJob(job, error, now)
      return
    }
    if (isPromiseLike(result)) {
      Promise.resolve(result).then(
        () => this.completeUnsubscribe(job),
        (error) => this.failInterestJob(job, error, this.now()),
      )
    } else {
      this.completeUnsubscribe(job)
    }
  }

  finishJobSlot(job: InterestJob): void {
    if (this.inflightJobs.delete(job.seq)) {
      this.interestInflight = Math.max(0, this.interestInflight - 1)
    }
    const current = this.inflightRegions.get(job.regionKey)
    if (current && current.seq === job.seq) this.inflightRegions.delete(job.regionKey)
  }

  completeSubscribe(job: InterestJob, unsub: unknown): void {
    this.finishJobSlot(job)
    if (typeof unsub !== 'function') {
      this.failInterestJob(job, new Error('BAD_UNSUBSCRIBE'), this.now(), true)
      return
    }
    this.activeSubs.set(job.regionKey, unsub as RegionalUnsubscribe)
    this.stats.subscribed++
    if (!this.maintained.has(job.regionKey)) {
      const meta = this.regionMeta.get(job.regionKey) ?? { rx: job.rx, rz: job.rz }
      this.enqueueInterest('unsubscribe', job.regionKey, meta, this.now())
    }
    this.pumpInterest(this.now())
  }

  completeUnsubscribe(job: InterestJob): void {
    this.finishJobSlot(job)
    this.activeSubs.delete(job.regionKey)
    this.stats.unsubscribed++
    if (this.maintained.has(job.regionKey)) {
      const meta = this.regionMeta.get(job.regionKey) ?? { rx: job.rx, rz: job.rz }
      this.enqueueInterest('subscribe', job.regionKey, meta, this.now())
    } else {
      this.regionMeta.delete(job.regionKey)
    }
    this.pumpInterest(this.now())
  }

  failInterestJob(
    job: InterestJob,
    error: unknown,
    now: number,
    slotAlreadyReleased = false,
  ): void {
    if (!slotAlreadyReleased) this.finishJobSlot(job)
    this.stats.interestFailures++
    const stillNeeded =
      job.kind === 'subscribe'
        ? this.maintained.has(job.regionKey) && !this.activeSubs.has(job.regionKey)
        : this.activeSubs.has(job.regionKey) && !this.maintained.has(job.regionKey)
    if (stillNeeded) {
      job.attempts++
      const delay = Math.min(
        this.retryMaxMs,
        this.retryBaseMs * 2 ** Math.max(0, job.attempts - 1),
      )
      job.nextAt = now + delay
      this.stats.retries++
      const existing = this.pendingOps.get(job.regionKey)
      if (!existing || existing.kind === job.kind) {
        this.pendingOps.set(job.regionKey, job)
      }
    }
    void error
    this.pumpInterest(now)
  }

  nextSeq(now: number): string {
    const base = Number.isFinite(now) ? Math.max(0, Math.floor(now)) : 0
    const next = Math.max(1, base, this.lastSeq + 1)
    if (next > MAX_REGIONAL_SEQ) throw new RegionalPresenceError('SEQ_EXHAUSTED')
    this.lastSeq = next
    return normalizeRegionalSeq(next)
  }

  publishSucceeded(regionKey: string, position: { x: number; z: number; yaw: number }): void {
    this.publishPending = false
    this.publishRetry = null
    this.lastPublishedAt = this.now()
    this.lastPublishedPosition = { ...position }
    this.stats.published++
    void regionKey
  }

  publishFailed(
    regionKey: string,
    packet: SignedPacket,
    position: { x: number; z: number; yaw: number },
    attempt: number,
  ): void {
    this.publishPending = false
    const attempts = attempt + 1
    const delay = Math.min(
      this.retryMaxMs,
      this.retryBaseMs * 2 ** Math.max(0, attempts - 1),
    )
    this.publishRetry = {
      regionKey,
      packet,
      position,
      attempts,
      nextAt: this.now() + delay,
    }
    this.stats.publishFailures++
  }

  launchPublish(
    regionKey: string,
    packet: SignedPacket,
    position: { x: number; z: number; yaw: number },
    attempt: number,
  ): void {
    if (this.closed) {
      this.publishPending = false
      return
    }
    let result: unknown
    try {
      result = this.transport.publish(regionKey, packet)
    } catch {
      this.publishFailed(regionKey, packet, position, attempt)
      return
    }
    if (isPromiseLike(result)) {
      Promise.resolve(result).then(
        () => this.publishSucceeded(regionKey, position),
        () => this.publishFailed(regionKey, packet, position, attempt),
      )
    } else {
      this.publishSucceeded(regionKey, position)
    }
  }

  async maybePublish(now: number): Promise<SignedPacket | null> {
    if (this.closed || !this.player || this.publishPending || this.publishRetry) return null
    const p = this.player
    const position = { x: p.x, z: p.z, yaw: p.yaw }
    const lastPos = this.lastPublishedPosition
    const moving =
      !lastPos ||
      lastPos.x !== position.x ||
      lastPos.z !== position.z ||
      lastPos.yaw !== position.yaw
    if (this.lastPublishedAt !== null) {
      const elapsed = now - this.lastPublishedAt
      if (moving) {
        if (elapsed < this.movingIntervalMs) return null
      } else if (elapsed < this.idleHeartbeatMs) {
        return null
      }
    }
    const seq = this.nextSeq(now)
    this.publishPending = true
    let packet: SignedPacket
    try {
      packet = await signQuantizedHere(
        this.identity,
        this.domain,
        this.realm,
        seq,
        p.x,
        p.z,
        p.yaw,
      )
    } catch (error) {
      this.publishPending = false
      throw error
    }
    if (this.closed) {
      this.publishPending = false
      return null
    }
    this.launchPublish(p.regionKey, packet, position, 0)
    return packet
  }

  retryPublish(now: number): SignedPacket | null {
    const retry = this.publishRetry
    if (!retry || this.publishPending || this.closed) return null
    if (now < retry.nextAt) return null
    this.publishPending = true
    this.launchPublish(retry.regionKey, retry.packet, retry.position, retry.attempts)
    return retry.packet
  }

  async process(now: number): Promise<SignedPacket | null> {
    if (this.closed) return null
    if (this.player) this.applyInterest(now)
    this.pumpInterest(now)
    if (!this.player) return null
    if (this.publishRetry) {
      if (this.publishPending || now < this.publishRetry.nextAt) return null
      return this.retryPublish(now)
    }
    return this.maybePublish(now)
  }

  async update(position: RegionalPlayerPosition): Promise<RegionalUpdateResult> {
    if (this.closed) throw new RegionalPresenceError('CLOSED')
    const now = this.now()
    const loc = regionForPosition(
      this.worldId,
      this.epoch,
      this.realm,
      position.x,
      position.z,
      this.regionTiles,
    )
    const yaw =
      position.yaw === undefined
        ? (this.player?.yaw ?? 0)
        : quantizeRegionalYaw(position.yaw)
    this.player = {
      x: loc.x,
      z: loc.z,
      yaw,
      rx: loc.rx,
      rz: loc.rz,
      regionKey: loc.key,
    }
    const packet = await this.process(now)
    return {
      regionKey: loc.key,
      packet,
      activeRegions: this.activeRegions(),
      queuedOps: this.pendingOps.size,
      inflightOps: this.interestInflight,
      retryAt: this.publishRetry ? this.publishRetry.nextAt : null,
    }
  }

  async tick(now = this.now()): Promise<RegionalUpdateResult | null> {
    if (this.closed) return null
    if (!this.player) {
      this.pumpInterest(now)
      return null
    }
    const packet = await this.process(now)
    return {
      regionKey: this.player.regionKey,
      packet,
      activeRegions: this.activeRegions(),
      queuedOps: this.pendingOps.size,
      inflightOps: this.interestInflight,
      retryAt: this.publishRetry ? this.publishRetry.nextAt : null,
    }
  }

  async receiveFromRegion(regionKey: string, packet: unknown): Promise<RegionalApplyResult> {
    return this.receive(regionKey, packet)
  }

  async receive(
    regionKey: string,
    packet: unknown,
    now = this.now(),
  ): Promise<RegionalApplyResult> {
    const reject = (reason: string): RegionalApplyResult => {
      this.stats.rejected++
      return { accepted: false, reason }
    }
    if (this.closed) return reject('CLOSED')
    if (
      !this.maintained.has(regionKey)
    ) {
      return reject('NOT_SUBSCRIBED')
    }
    if (!packet || typeof packet !== 'object') return reject('INVALID_ENVELOPE')
    const m = (packet as { m?: unknown }).m
    const s = (packet as { s?: unknown }).s
    if (typeof m !== 'string' || typeof s !== 'string') return reject('INVALID_ENVELOPE')
    if (toBytes(m).length > MAX_REGIONAL_PACKET_BYTES) return reject('TOO_LARGE')
    let info
    try {
      info = await verifyPacket(packet as SignedPacket, { domain: this.domain })
    } catch (error) {
      return reject(errorCode(error, 'INVALID_PACKET'))
    }
    if (info.version !== 1 || !info.presence) return reject('NOT_PRESENCE')
    if (info.realm !== this.realm) return reject('WRONG_REALM')
    if (info.author === this.identity.pk) {
      this.stats.selfIgnored++
      return { accepted: false, reason: 'SELF' }
    }
    let here: unknown
    try {
      const action = info.body[4]
      if (!action || typeof action !== 'object' || !('Here' in action)) {
        return reject('BAD_ACTION')
      }
      here = (action as { Here: unknown }).Here
    } catch {
      return reject('BAD_ACTION')
    }
    if (!Array.isArray(here) || here.length !== 3) return reject('BAD_ACTION')
    const [x, z, yaw] = here as unknown[]
    if (
      typeof x !== 'number' ||
      typeof z !== 'number' ||
      typeof yaw !== 'number' ||
      !Number.isInteger(x) ||
      !Number.isInteger(z) ||
      !Number.isInteger(yaw) ||
      Math.abs(x) > MAX_POSITION_HUNDREDTHS ||
      Math.abs(z) > MAX_POSITION_HUNDREDTHS ||
      yaw < -360 ||
      yaw > 360
    ) {
      return reject('BAD_POSITION')
    }
    let loc: RegionLocation
    try {
      loc = regionForQuantized(
        this.worldId,
        this.epoch,
        this.realm,
        x,
        z,
        this.regionTiles,
      )
    } catch {
      return reject('BAD_POSITION')
    }
    if (loc.key !== regionKey) {
      this.stats.wrongRegion++
      return reject('WRONG_REGION')
    }
    const seqRaw = info.body[3]
    if (typeof seqRaw !== 'string' || !/^[0-9]{13}$/.test(seqRaw)) {
      return reject('BAD_SEQ')
    }
    const seqNum = Number(seqRaw)
    if (!Number.isSafeInteger(seqNum)) return reject('BAD_SEQ')
    const author = info.author
    const previous = this.latestByAuthor.get(author)
    if (previous) {
      if (seqNum < previous.seqNum) {
        this.stats.stale++
        return { accepted: false, reason: 'STALE' }
      }
      if (seqNum === previous.seqNum) {
        this.stats.duplicate++
        return { accepted: false, reason: 'DUPLICATE' }
      }
    }
    let table = this.regions.get(regionKey)
    if (!table) {
      table = new Map()
      this.regions.set(regionKey, table)
    }
    if (!table.has(author) && table.size >= this.maxPerRegion) {
      let maxAuthor = ''
      for (const key of table.keys()) if (key > maxAuthor) maxAuthor = key
      if (author >= maxAuthor) {
        this.stats.rejected++
        this.stats.overflowRejected++
        return { accepted: false, reason: 'REGION_FULL' }
      }
      table.delete(maxAuthor)
      const evictedLatest = this.latestByAuthor.get(maxAuthor)
      if (evictedLatest && evictedLatest.regionKey === regionKey) {
        this.latestByAuthor.delete(maxAuthor)
      }
      this.stats.evicted++
    }
    if (previous && previous.regionKey !== regionKey) {
      const oldTable = this.regions.get(previous.regionKey)
      if (oldTable?.delete(author)) {
        this.stats.handoffs++
        if (oldTable.size === 0) this.regions.delete(previous.regionKey)
      }
    }
    const sample: RegionalPresenceSample = {
      author,
      seq: seqRaw,
      seqNum,
      id: info.id,
      realm: this.realm,
      x,
      z,
      yaw,
      regionKey,
      receivedAt: now,
    }
    table.set(author, sample)
    this.latestByAuthor.set(author, { seqNum, regionKey })
    this.stats.accepted++
    const copy = { ...sample }
    if (this.onSample) {
      try {
        this.onSample({ ...copy }, regionKey)
      } catch {}
    }
    return { accepted: true, sample: copy }
  }

  visibleSamples({
    now = this.now(),
    includeStale = false,
  }: RegionalVisibleOptions = {}): RegionalPresenceSample[] {
    const out: RegionalPresenceSample[] = []
    for (const regionKey of [...this.regions.keys()].sort()) {
      const table = this.regions.get(regionKey)
      if (!table) continue
      for (const author of [...table.keys()].sort()) {
        const sample = table.get(author)
        if (!sample) continue
        if (!includeStale && now - sample.receivedAt > this.staleAfterMs) continue
        out.push({ ...sample })
      }
    }
    return out
  }

  pruneExpired(now = this.now()): number {
    let removed = 0
    for (const [regionKey, table] of [...this.regions]) {
      for (const [author, sample] of [...table]) {
        if (now - sample.receivedAt <= this.staleAfterMs) continue
        table.delete(author)
        const latest = this.latestByAuthor.get(author)
        if (latest && latest.regionKey === regionKey && latest.seqNum === sample.seqNum) {
          this.latestByAuthor.delete(author)
        }
        removed++
      }
      if (table.size === 0) this.regions.delete(regionKey)
    }
    this.stats.expired += removed
    return removed
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.pendingOps.clear()
    this.publishRetry = null
    this.publishPending = false
    for (const unsub of this.activeSubs.values()) {
      try {
        const result = unsub()
        if (isPromiseLike(result)) void Promise.resolve(result).catch(() => {})
      } catch {}
    }
    this.activeSubs.clear()
    this.maintained.clear()
    this.inflightRegions.clear()
  }
}

/** Convert a regional UI sample to the existing local PresenceBook sample shape. */
export function regionalSampleToBookSample(sample: RegionalPresenceSample): PresenceSample {
  return {
    author: sample.author,
    seq: sample.seq,
    seqNum: sample.seqNum,
    id: sample.id,
    realm: sample.realm,
    x: sample.x,
    z: sample.z,
    facing: sample.yaw,
    visible: true,
  }
}

/** Explicit opt-in bridge; regional presence never writes into PresenceBook by itself. */
export function applyRegionalSampleToBook(
  book: PresenceBookLike,
  sample: RegionalPresenceSample,
  options: { fresh?: boolean; now?: number } = {},
): PresenceApplyResult {
  return book.applySample(regionalSampleToBookSample(sample), {
    fresh: options.fresh ?? true,
    now: options.now ?? sample.receivedAt,
  })
}

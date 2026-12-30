// Bounded per-region presence contract transport (World Storage node client).
// One contract instance per (worldPrefix8, epoch, realm, rx, rz); state is the
// latest signed `Here` sample per author (<=64 authors). Presence is live-only:
// subscriptions establish a baseline without replaying persisted state and only
// deliver packets that appear after subscribing (bounded seen set per region).
import { contractKeyBase58, codeHash } from './ids.ts'
import type { WorldStorageNodeLike } from './node.ts'

export const PRESENCE_PARAMS_MAGIC = [0x46, 0x57, 0x50, 0x52, 0x31] as const // "FWPR1"
export const PRESENCE_MAX_TILES = 1_048_576
export const PRESENCE_MAX_POSITION_HUNDREDTHS = 104_857_600
export const PRESENCE_MAX_REALM_BYTES = 32
export const PRESENCE_MAX_REGIONS = 12
export const PRESENCE_MAX_SEEN_PER_REGION = 128
export const PRESENCE_MAX_STATE_BYTES = 65_536

export interface PresencePacket {
  m: string
  s: string
}

export interface PresenceRegionParams {
  worldIdPrefix16: string
  epoch: number
  realm: string
  rx: number
  rz: number
}

export interface PresenceContractTransportOptions {
  node: WorldStorageNodeLike
  wasm: Uint8Array
  /** 16-hex world-id prefix used by the WSv1 shared manager. */
  worldId: string
  epoch: number
  maxRegions?: number
  maxSeenPerRegion?: number
  retryDelayMs?: number
}

export interface PresenceTransportStats {
  published: number
  publishFailures: number
  subscribed: number
  unsubscribed: number
  notifications: number
  delivered: number
  refreshFailures: number
}

export class PresenceTransportError extends Error {
  code: string
  constructor(code: string) {
    super(code)
    this.name = 'PresenceTransportError'
    this.code = code
  }
}

const HEX16 = /^[0-9a-fA-F]{16}$/
const HEX16_PLUS = /^[0-9a-fA-F]{16,}$/
const REALM = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/
const NOT_FOUND = /not found|missing contract|does not exist|no such contract/i
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function isValidPresenceRealm(realm: unknown): realm is string {
  return (
    typeof realm === 'string' &&
    REALM.test(realm) &&
    encoder.encode(realm).length <= PRESENCE_MAX_REALM_BYTES
  )
}

function checkEpoch(epoch: unknown): number {
  if (!Number.isSafeInteger(epoch) || (epoch as number) < 0 || (epoch as number) > 4_294_967_295) {
    throw new PresenceTransportError('BAD_EPOCH')
  }
  return epoch as number
}

function checkTiles(rx: unknown, rz: unknown): [number, number] {
  if (
    !Number.isSafeInteger(rx) ||
    !Number.isSafeInteger(rz) ||
    Math.abs(rx as number) > PRESENCE_MAX_TILES ||
    Math.abs(rz as number) > PRESENCE_MAX_TILES
  ) {
    throw new PresenceTransportError('BAD_REGION')
  }
  return [rx as number, rz as number]
}

export function presenceDomain(worldIdPrefix16: string, epoch: number): string {
  if (typeof worldIdPrefix16 !== 'string' || !HEX16.test(worldIdPrefix16)) {
    throw new PresenceTransportError('BAD_WORLD')
  }
  const e = checkEpoch(epoch)
  return `freeworld/v1/ws1-${worldIdPrefix16.toLowerCase()}-e${e}`
}

/** Fixed params bytes: FWPR1 + 8-byte world prefix + epoch/rx/rz BE + realm. */
export function encodePresenceParams(params: PresenceRegionParams): Uint8Array {
  if (!params || typeof params.worldIdPrefix16 !== 'string' || !HEX16.test(params.worldIdPrefix16)) {
    throw new PresenceTransportError('BAD_WORLD')
  }
  const epoch = checkEpoch(params.epoch)
  if (!isValidPresenceRealm(params.realm)) throw new PresenceTransportError('BAD_REALM')
  const [rx, rz] = checkTiles(params.rx, params.rz)
  const realmBytes = encoder.encode(params.realm)
  const out = new Uint8Array(26 + realmBytes.length)
  out.set(PRESENCE_PARAMS_MAGIC, 0)
  for (let i = 0; i < 8; i++) {
    out[5 + i] = parseInt(params.worldIdPrefix16.slice(i * 2, i * 2 + 2), 16)
  }
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
  view.setUint32(13, epoch, false)
  view.setInt32(17, rx, false)
  view.setInt32(21, rz, false)
  out[25] = realmBytes.length
  out.set(realmBytes, 26)
  return out
}

export function presenceContractKey(wasm: Uint8Array, params: Uint8Array): string {
  return contractKeyBase58(codeHash(wasm), params)
}

/** Parse `freeworld/v1/region/<world>/e<epoch>/<realm>/<rx>,<rz>`. */
export function parsePresenceRegionKey(regionKey: string): PresenceRegionParams {
  if (typeof regionKey !== 'string') throw new PresenceTransportError('BAD_REGION_KEY')
  const match =
    /^freeworld\/v1\/region\/([^/]+)\/e([0-9]+)\/([^/]+)\/(-?[0-9]+),(-?[0-9]+)$/.exec(regionKey)
  if (!match) throw new PresenceTransportError('BAD_REGION_KEY')
  let worldRaw: string
  let realm: string
  try {
    worldRaw = decodeURIComponent(match[1]!)
    realm = decodeURIComponent(match[3]!)
  } catch {
    throw new PresenceTransportError('BAD_REGION_KEY')
  }
  if (!HEX16_PLUS.test(worldRaw)) throw new PresenceTransportError('BAD_REGION_KEY')
  const epoch = Number(match[2])
  if (!Number.isSafeInteger(epoch) || epoch < 0 || epoch > 4_294_967_295) {
    throw new PresenceTransportError('BAD_REGION_KEY')
  }
  if (!isValidPresenceRealm(realm)) throw new PresenceTransportError('BAD_REGION_KEY')
  if (match[4] === '-0' || match[5] === '-0') throw new PresenceTransportError('BAD_REGION_KEY')
  const rx = Number(match[4])
  const rz = Number(match[5])
  const [x, z] = checkTiles(rx, rz)
  return { worldIdPrefix16: worldRaw.slice(0, 16).toLowerCase(), epoch, realm, rx: x, rz: z }
}

function isNotFound(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return NOT_FOUND.test(message)
}

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function encodeInitialState(packet: PresencePacket): Uint8Array {
  return encoder.encode(JSON.stringify({ events: [{ m: packet.m, s: packet.s }] }))
}

function encodeDelta(packet: PresencePacket): Uint8Array {
  return encoder.encode(JSON.stringify([{ m: packet.m, s: packet.s }]))
}

function decodeEvents(bytes: Uint8Array | null): PresencePacket[] {
  if (!bytes || bytes.length === 0 || bytes.length > PRESENCE_MAX_STATE_BYTES) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(decoder.decode(bytes))
  } catch {
    return []
  }
  const events = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { events?: unknown }).events)
      ? ((parsed as { events: unknown[] }).events)
      : []
  const out: PresencePacket[] = []
  for (const event of events) {
    if (!event || typeof event !== 'object') continue
    const m = (event as { m?: unknown }).m
    const s = (event as { s?: unknown }).s
    if (typeof m !== 'string' || typeof s !== 'string') continue
    out.push({ m, s })
  }
  return out
}

interface RegionEntry {
  key: string
  params: Uint8Array
  handler: (packet: unknown) => void
  seen: Map<string, true>
  nodeUnsub: (() => void | Promise<void>) | null
  stopped: boolean
  ready: boolean
  pending: boolean
  refreshing: boolean
}

export class PresenceContractTransport {
  readonly node: WorldStorageNodeLike
  readonly wasm: Uint8Array
  readonly worldId: string
  readonly epoch: number
  readonly maxRegions: number
  readonly maxSeenPerRegion: number
  readonly retryDelayMs: number
  readonly stats: PresenceTransportStats
  private readonly regions = new Map<string, RegionEntry>()
  private closed = false

  constructor(options: PresenceContractTransportOptions) {
    if (!options || typeof options !== 'object') throw new PresenceTransportError('BAD_OPTIONS')
    const { node, wasm } = options
    if (
      !node ||
      typeof node.get !== 'function' ||
      typeof node.put !== 'function' ||
      typeof node.update !== 'function'
    ) {
      throw new PresenceTransportError('BAD_NODE')
    }
    if (!(wasm instanceof Uint8Array) || wasm.length === 0) {
      throw new PresenceTransportError('BAD_WASM')
    }
    if (typeof options.worldId !== 'string' || !HEX16.test(options.worldId)) {
      throw new PresenceTransportError('BAD_WORLD')
    }
    this.node = node
    this.wasm = wasm
    this.worldId = options.worldId.toLowerCase()
    this.epoch = checkEpoch(options.epoch)
    const maxRegions = options.maxRegions ?? PRESENCE_MAX_REGIONS
    this.maxRegions = Number.isSafeInteger(maxRegions) && maxRegions > 0 ? maxRegions : PRESENCE_MAX_REGIONS
    const maxSeen = options.maxSeenPerRegion ?? PRESENCE_MAX_SEEN_PER_REGION
    this.maxSeenPerRegion =
      Number.isSafeInteger(maxSeen) && maxSeen > 0
        ? Math.min(PRESENCE_MAX_SEEN_PER_REGION, maxSeen)
        : PRESENCE_MAX_SEEN_PER_REGION
    this.retryDelayMs =
      typeof options.retryDelayMs === 'number' && options.retryDelayMs >= 0
        ? Math.min(1000, Math.floor(options.retryDelayMs))
        : 25
    this.stats = {
      published: 0,
      publishFailures: 0,
      subscribed: 0,
      unsubscribed: 0,
      notifications: 0,
      delivered: 0,
      refreshFailures: 0,
    }
  }

  activeRegions(): string[] {
    return [...this.regions.keys()].sort()
  }

  seenSize(regionKey: string): number {
    return this.regions.get(regionKey)?.seen.size ?? 0
  }

  private regionParams(regionKey: string): Uint8Array {
    const parsed = parsePresenceRegionKey(regionKey)
    if (parsed.worldIdPrefix16 !== this.worldId || parsed.epoch !== this.epoch) {
      throw new PresenceTransportError('REGION_MISMATCH')
    }
    return encodePresenceParams(parsed)
  }

  async publish(regionKey: string, packet: unknown): Promise<void> {
    if (this.closed) throw new PresenceTransportError('CLOSED')
    const params = this.regionParams(regionKey)
    if (
      !packet ||
      typeof packet !== 'object' ||
      typeof (packet as { m?: unknown }).m !== 'string' ||
      typeof (packet as { s?: unknown }).s !== 'string'
    ) {
      throw new PresenceTransportError('BAD_PACKET')
    }
    const signed: PresencePacket = {
      m: (packet as { m: string }).m,
      s: (packet as { s: string }).s,
    }
    const initialState = encodeInitialState(signed)
    const delta = encodeDelta(signed)
    let lastError: unknown = null
    for (let attempt = 0; attempt < 2; attempt++) {
      let retryable = false
      try {
        let current: Uint8Array | null
        try {
          current = await this.node.get(this.wasm, params)
        } catch (error) {
          if (!isNotFound(error)) throw error
          current = null
        }
        if (current === null) {
          try {
            await this.node.put(this.wasm, params, initialState)
            this.stats.published++
            return
          } catch (putError) {
            lastError = putError
            let raced: Uint8Array | null = null
            try {
              raced = await this.node.get(this.wasm, params)
            } catch {}
            if (raced !== null) {
              await this.node.update(this.wasm, params, delta)
              this.stats.published++
              return
            }
            retryable = true
          }
        } else {
          await this.node.update(this.wasm, params, delta)
          this.stats.published++
          return
        }
      } catch (error) {
        lastError = error
        retryable = isNotFound(error)
      }
      if (!retryable || attempt === 1) break
      await delay(this.retryDelayMs)
    }
    this.stats.publishFailures++
    throw lastError ?? new PresenceTransportError('PUBLISH_FAILED')
  }

  async subscribe(
    regionKey: string,
    handler: (packet: unknown) => void,
  ): Promise<() => boolean> {
    if (this.closed) throw new PresenceTransportError('CLOSED')
    if (typeof handler !== 'function') throw new PresenceTransportError('BAD_HANDLER')
    const params = this.regionParams(regionKey)
    if (this.regions.has(regionKey)) throw new PresenceTransportError('ALREADY_SUBSCRIBED')
    if (this.regions.size >= this.maxRegions) throw new PresenceTransportError('TOO_MANY_REGIONS')
    if (typeof this.node.subscribe !== 'function') {
      throw new PresenceTransportError('SUBSCRIBE_UNAVAILABLE')
    }
    const entry: RegionEntry = {
      key: regionKey,
      params,
      handler,
      seen: new Map(),
      nodeUnsub: null,
      stopped: false,
      ready: false,
      pending: false,
      refreshing: false,
    }
    this.regions.set(regionKey, entry)
    try {
      // Baseline GET first: it caches the contract/WASM locally (subscribe
      // rejects uncached contracts) and marks persisted samples seen without
      // delivering them (presence is live-only and must not resurrect stale
      // samples).
      let baseline: Uint8Array | null
      try {
        baseline = await this.node.get(this.wasm, params)
      } catch (error) {
        if (!isNotFound(error)) throw error
        baseline = null
      }
      if (entry.stopped) return () => false
      for (const packet of decodeEvents(baseline)) this.markSeen(entry, packet)
      const nodeUnsub = await this.node.subscribe(this.wasm, params, () => {
        this.stats.notifications++
        if (entry.stopped) return
        if (!entry.ready) {
          entry.pending = true
          return
        }
        void this.refresh(regionKey)
      })
      if (typeof nodeUnsub !== 'function') {
        throw new PresenceTransportError('SUBSCRIBE_UNAVAILABLE')
      }
      entry.nodeUnsub = nodeUnsub
      if (entry.stopped) {
        await Promise.resolve(nodeUnsub()).catch(() => {})
        return () => false
      }
      entry.ready = true
      this.stats.subscribed++
      if (entry.pending && !entry.stopped) {
        entry.pending = false
        void this.refresh(regionKey)
      }
    } catch (error) {
      entry.stopped = true
      entry.seen.clear()
      if (this.regions.get(regionKey) === entry) this.regions.delete(regionKey)
      const nodeUnsub = entry.nodeUnsub
      entry.nodeUnsub = null
      if (nodeUnsub) {
        try {
          await Promise.resolve(nodeUnsub()).catch(() => {})
        } catch {}
      }
      throw error
    }
    return () => {
      if (entry.stopped) return false
      const pending = this.stopEntry(entry)
      if (pending) void pending.catch(() => {})
      return true
    }
  }

  private markSeen(entry: RegionEntry, packet: PresencePacket): void {
    const id = packet.m + '\n' + packet.s
    if (entry.seen.has(id)) return
    while (entry.seen.size >= this.maxSeenPerRegion) {
      const first = entry.seen.keys().next().value
      if (first === undefined) break
      entry.seen.delete(first)
    }
    entry.seen.set(id, true)
  }

  private async refresh(regionKey: string): Promise<void> {
    const entry = this.regions.get(regionKey)
    if (!entry || entry.stopped) return
    if (!entry.ready) {
      entry.pending = true
      return
    }
    if (entry.refreshing) {
      entry.pending = true
      return
    }
    entry.refreshing = true
    try {
      do {
        entry.pending = false
        let bytes: Uint8Array | null
        try {
          bytes = await this.node.get(this.wasm, entry.params)
        } catch (error) {
          if (!isNotFound(error)) throw error
          bytes = null
        }
        if (entry.stopped) break
        const fresh: PresencePacket[] = []
        for (const packet of decodeEvents(bytes)) {
          const id = packet.m + '\n' + packet.s
          if (entry.seen.has(id)) continue
          this.markSeen(entry, packet)
          fresh.push(packet)
        }
        for (const packet of fresh) {
          if (entry.stopped) break
          this.stats.delivered++
          try {
            entry.handler({ m: packet.m, s: packet.s })
          } catch {}
        }
      } while (entry.pending && !entry.stopped)
    } catch {
      this.stats.refreshFailures++
    } finally {
      entry.refreshing = false
    }
  }

  private stopEntry(entry: RegionEntry): Promise<void> | null {
    if (entry.stopped) return null
    entry.stopped = true
    entry.ready = false
    entry.pending = false
    entry.seen.clear()
    if (this.regions.get(entry.key) === entry) this.regions.delete(entry.key)
    this.stats.unsubscribed++
    const nodeUnsub = entry.nodeUnsub
    entry.nodeUnsub = null
    if (!nodeUnsub) return null
    try {
      return Promise.resolve(nodeUnsub()).then(
        () => {},
        () => {},
      )
    } catch {
      return null
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    const entries = [...this.regions.values()]
    const pending: Promise<void>[] = []
    for (const entry of entries) {
      const p = this.stopEntry(entry)
      if (p) pending.push(p)
    }
    await Promise.all(pending)
  }
}

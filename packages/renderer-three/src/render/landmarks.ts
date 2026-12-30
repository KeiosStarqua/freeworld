// Pure canonical site/wildlife planning and bounded queries. No Three.js/DOM imports.
// Descriptors are visual anchors only; gameplay authority stays in the rules engine.

export type LandmarkQuery = (
  op: string,
  args?: Record<string, unknown>,
) => unknown

export interface SiteDescriptorLike {
  id: string
  template: number
  template_id: string
  x: number
  y: number
  z: number
  name?: string
  anchor_ax?: number
  anchor_az?: number
  biome?: string
  min_distance?: number
  footprint_width?: number
  footprint_depth?: number
  footprint_radius?: number
  discovery_radius?: number
  safe_zone?: boolean
  service_npc_templates?: string[]
  resource_spawns?: unknown[]
  encounter_template_id?: string | null
}

export interface WildlifeDescriptorLike {
  id: string
  template: number
  wildlife_id: string
  species: string
  behavior: string
  x: number
  y: number
  z: number
  chunk_x?: number
  chunk_z?: number
  hp?: number
  damage_min?: number
  damage_max?: number
  encounter_template_id?: string | null
}

export const LANDMARK_CHUNK_SIZE = 32
export const MAX_SITE_QUERY_RADIUS = 1024
export const MIN_WORLD_COORD = -1_048_576
export const MAX_WORLD_COORD = 1_048_575
export const MIN_LANDMARK_CHUNK = Math.floor(MIN_WORLD_COORD / LANDMARK_CHUNK_SIZE)
export const MAX_LANDMARK_CHUNK = Math.floor(MAX_WORLD_COORD / LANDMARK_CHUNK_SIZE)
export const MAX_SITE_RESULTS = 64
export const MAX_SITE_MARKERS = 24
export const MAX_WILDLIFE_PER_CHUNK = 8
export const MAX_WILDLIFE_TOTAL = 64
export const SITE_RENDER_RADIUS = 96

export type SiteTemplateId =
  | 'village'
  | 'abandoned_camp'
  | 'ore_deposit'
  | 'ruins'
  | 'scenic_viewpoint'
  | 'forest_grove'

export interface SiteVisual {
  id: SiteTemplateId | 'unknown'
  label: string
  /** Strata pooled procedural variant name. */
  strataModel: string
  color: number
  accent: number
  scale: number
}

const SITE_VISUALS: Record<SiteTemplateId | 'unknown', SiteVisual> = {
  village: {
    id: 'village',
    label: 'Village',
    strataModel: 'hall',
    color: 0xe5d7bb,
    accent: 0xb76c54,
    scale: 0.9,
  },
  abandoned_camp: {
    id: 'abandoned_camp',
    label: 'Abandoned Camp',
    strataModel: 'tent',
    color: 0xb76c54,
    accent: 0x9a6c49,
    scale: 1,
  },
  ore_deposit: {
    id: 'ore_deposit',
    label: 'Ore Deposit',
    strataModel: 'ore',
    color: 0x8f9694,
    accent: 0x55c0ad,
    scale: 1,
  },
  ruins: {
    id: 'ruins',
    label: 'Ruins',
    strataModel: 'cairn',
    color: 0x8f9694,
    accent: 0xe9ad50,
    scale: 1,
  },
  scenic_viewpoint: {
    id: 'scenic_viewpoint',
    label: 'Scenic Viewpoint',
    strataModel: 'beacon',
    color: 0xe9ad50,
    accent: 0xfff0b8,
    scale: 1,
  },
  forest_grove: {
    id: 'forest_grove',
    label: 'Forest Grove',
    strataModel: 'grove',
    color: 0x527e4f,
    accent: 0x2f6559,
    scale: 1,
  },
  unknown: {
    id: 'unknown',
    label: 'Landmark',
    strataModel: 'cairn',
    color: 0x9a9f9d,
    accent: 0xe9ad50,
    scale: 0.9,
  },
}

const SITE_BY_TEMPLATE: Record<number, SiteTemplateId> = {
  1: 'village',
  2: 'abandoned_camp',
  3: 'ore_deposit',
  4: 'ruins',
  5: 'scenic_viewpoint',
  6: 'forest_grove',
}

export function isSiteTemplateId(value: string): value is SiteTemplateId {
  return Object.hasOwn(SITE_VISUALS, value) && value !== 'unknown'
}

/** Stable visual mapping; template_id wins over the numeric template field. */
export function siteVisual(templateId: string, template?: number): SiteVisual {
  if (isSiteTemplateId(templateId)) return SITE_VISUALS[templateId]
  const mapped =
    typeof template === 'number' ? SITE_BY_TEMPLATE[template] : undefined
  return SITE_VISUALS[mapped ?? 'unknown']
}

export type WildlifeKind = 'rabbit' | 'deer' | 'boar' | 'guardian'

export interface WildlifeVisual {
  kind: WildlifeKind
  label: string
  color: number
  accent: number
  scale: number
  hostile: boolean
}

const WILDLIFE_VISUALS: Record<WildlifeKind, WildlifeVisual> = {
  rabbit: {
    kind: 'rabbit',
    label: 'Rabbit',
    color: 0xc9b38c,
    accent: 0xf4e4c8,
    scale: 0.55,
    hostile: false,
  },
  deer: {
    kind: 'deer',
    label: 'Deer',
    color: 0x9a6b43,
    accent: 0xe6d3b3,
    scale: 1,
    hostile: false,
  },
  boar: {
    kind: 'boar',
    label: 'Boar',
    color: 0x5b4137,
    accent: 0xe8ddc8,
    scale: 0.85,
    hostile: false,
  },
  guardian: {
    kind: 'guardian',
    label: 'Stone Guardian',
    color: 0x7f8a8a,
    accent: 0x55c0ad,
    scale: 1.25,
    hostile: true,
  },
}

export interface WildlifeIdentity {
  wildlife_id?: string
  species?: string
  behavior?: string
}

/** Stable silhouette mapping from canonical wildlife id/species/behavior. */
export function wildlifeVisual(identity: WildlifeIdentity | string): WildlifeVisual {
  const info: WildlifeIdentity =
    typeof identity === 'string' ? { wildlife_id: identity } : identity
  const names = `${info.wildlife_id ?? ''} ${info.species ?? ''}`.toLowerCase()
  if (names.includes('guardian') || names.includes('golem') || names.includes('stone'))
    return WILDLIFE_VISUALS.guardian
  if (names.includes('boar') || names.includes('pig')) return WILDLIFE_VISUALS.boar
  if (names.includes('deer') || names.includes('elk')) return WILDLIFE_VISUALS.deer
  if (names.includes('rabbit') || names.includes('hare')) return WILDLIFE_VISUALS.rabbit
  const behavior = (info.behavior ?? '').toLowerCase()
  if (behavior === 'hostile') return WILDLIFE_VISUALS.guardian
  if (behavior === 'territorial') return WILDLIFE_VISUALS.boar
  return WILDLIFE_VISUALS.rabbit
}

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v)

export function isSiteDescriptor(v: unknown): v is SiteDescriptorLike {
  if (!v || typeof v !== 'object') return false
  const s = v as Record<string, unknown>
  return (
    typeof s.id === 'string' &&
    s.id.length > 0 &&
    typeof s.template === 'number' &&
    typeof s.template_id === 'string' &&
    s.template_id.length > 0 &&
    isFiniteNumber(s.x) &&
    isFiniteNumber(s.y) &&
    isFiniteNumber(s.z)
  )
}

export function isWildlifeDescriptor(v: unknown): v is WildlifeDescriptorLike {
  if (!v || typeof v !== 'object') return false
  const w = v as Record<string, unknown>
  return (
    typeof w.id === 'string' &&
    w.id.length > 0 &&
    typeof w.template === 'number' &&
    typeof w.wildlife_id === 'string' &&
    typeof w.species === 'string' &&
    typeof w.behavior === 'string' &&
    isFiniteNumber(w.x) &&
    isFiniteNumber(w.y) &&
    isFiniteNumber(w.z)
  )
}

/** Dedupe by stable ID, sort nearest-first and cap the marker count. */
export function planSites(
  raw: readonly unknown[],
  centerX: number,
  centerZ: number,
  max = MAX_SITE_MARKERS,
): SiteDescriptorLike[] {
  const cx = isFiniteNumber(centerX) ? centerX : 0
  const cz = isFiniteNumber(centerZ) ? centerZ : 0
  const limit = Math.max(0, Math.floor(max))
  const byId = new Map<string, { site: SiteDescriptorLike; d2: number }>()
  for (const item of raw) {
    if (!isSiteDescriptor(item) || byId.has(item.id)) continue
    const dx = item.x - cx
    const dz = item.z - cz
    byId.set(item.id, { site: item, d2: dx * dx + dz * dz })
  }
  return [...byId.values()]
    .sort((a, b) => a.d2 - b.d2 || a.site.id.localeCompare(b.site.id))
    .slice(0, limit)
    .map((entry) => entry.site)
}

/** Dedupe/cap wildlife owned by one chunk; descriptors never cross chunks. */
export function planWildlife(
  raw: readonly unknown[],
  cx: number,
  cz: number,
  max = MAX_WILDLIFE_PER_CHUNK,
): WildlifeDescriptorLike[] {
  const limit = Math.max(0, Math.floor(max))
  const byId = new Map<string, WildlifeDescriptorLike>()
  for (const item of raw) {
    if (!isWildlifeDescriptor(item) || byId.has(item.id)) continue
    const ownerCx = isFiniteNumber(item.chunk_x)
      ? item.chunk_x
      : Math.floor(item.x / LANDMARK_CHUNK_SIZE)
    const ownerCz = isFiniteNumber(item.chunk_z)
      ? item.chunk_z
      : Math.floor(item.z / LANDMARK_CHUNK_SIZE)
    if (ownerCx !== cx || ownerCz !== cz) continue
    byId.set(item.id, item)
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)).slice(0, limit)
}

/** Merge per-chunk wildlife lists, deduping stable IDs across adjacent chunks. */
export function mergeWildlife(
  lists: readonly (readonly WildlifeDescriptorLike[])[],
  max = MAX_WILDLIFE_TOTAL,
): WildlifeDescriptorLike[] {
  const limit = Math.max(0, Math.floor(max))
  const byId = new Map<string, WildlifeDescriptorLike>()
  for (const list of lists) {
    for (const item of list) {
      if (isWildlifeDescriptor(item) && !byId.has(item.id)) byId.set(item.id, item)
    }
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)).slice(0, limit)
}

const TAU = Math.PI * 2

function stringHash(value: string): number {
  let h = 2166136261
  for (let i = 0; i < value.length; i++) {
    h = Math.imul(h ^ value.charCodeAt(i), 16777619)
  }
  return (h ^ (h >>> 16)) >>> 0
}

/** Deterministic yaw in radians from a stable descriptor ID. */
export function anchorYaw(id: string): number {
  return ((stringHash(id) % 360) / 180) * Math.PI
}

export interface CosmeticPose {
  /** Tile offsets in [-0.3, 0.3]; purely visual, never authoritative. */
  x: number
  z: number
  bob: number
  yaw: number
}

/** Deterministic decorative idle/wander around the canonical anchor tile. */
export function wildlifePose(
  id: string,
  time: number,
  reducedMotion = false,
): CosmeticPose {
  if (reducedMotion || !isFiniteNumber(time)) return { x: 0, z: 0, bob: 0, yaw: 0 }
  const h = stringHash(id)
  const phase = ((h % 1024) / 1024) * TAU
  const tempo = 0.28 + (((h >>> 10) % 100) / 100) * 0.22
  const radiusX = 0.14 + (((h >>> 17) % 100) / 100) * 0.14
  const radiusZ = 0.1 + (((h >>> 23) % 100) / 100) * 0.12
  return {
    x: Math.sin(time * tempo + phase) * radiusX,
    z: Math.cos(time * tempo * 0.8 + phase * 1.3) * radiusZ,
    bob: Math.max(0, Math.sin(time * tempo * 2 + phase)) * 0.025,
    yaw: Math.sin(time * tempo + phase) * 0.32,
  }
}

interface SiteCacheEntry {
  x: number
  z: number
  r: number
  list: SiteDescriptorLike[]
}

function requireInteger(value: number, min: number, max: number, label: string): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${label} out of range`)
  }
  return value
}

/**
 * Bounded engine-backed landmark queries with small LRU caches. Renderer and
 * runtime callers share the same canonical descriptors; no state is written.
 */
export class LandmarkQueries {
  private readonly query: LandmarkQuery
  private readonly siteLimit: number
  private readonly wildlifeLimit: number
  private readonly siteCache = new Map<string, SiteCacheEntry>()
  private readonly wildlifeCache = new Map<string, WildlifeDescriptorLike[]>()
  readonly stats = {
    siteQueries: 0,
    siteCacheHits: 0,
    wildlifeQueries: 0,
    wildlifeCacheHits: 0,
  }

  constructor(query: LandmarkQuery, siteLimit = 16, wildlifeLimit = 64) {
    this.query = query
    this.siteLimit = Math.max(1, Math.floor(siteLimit))
    this.wildlifeLimit = Math.max(1, Math.floor(wildlifeLimit))
  }

  get siteCacheSize(): number {
    return this.siteCache.size
  }

  get wildlifeCacheSize(): number {
    return this.wildlifeCache.size
  }

  sitesNear(x: number, z: number, r = 64): SiteDescriptorLike[] {
    requireInteger(x, MIN_WORLD_COORD, MAX_WORLD_COORD, 'Site x')
    requireInteger(z, MIN_WORLD_COORD, MAX_WORLD_COORD, 'Site z')
    if (!isFiniteNumber(r)) throw new RangeError('Site radius must be finite')
    const radius = Math.max(0, Math.min(MAX_SITE_QUERY_RADIUS, Math.trunc(r)))
    const key = `${x},${z},${radius}`
    const hit = this.siteCache.get(key)
    if (hit) {
      this.siteCache.delete(key)
      this.siteCache.set(key, hit)
      this.stats.siteCacheHits++
      return hit.list.slice()
    }
    this.stats.siteQueries++
    let raw: unknown[] = []
    try {
      const response = this.query('sites', { x, z, r: radius }) as { sites?: unknown } | null
      if (response && Array.isArray(response.sites)) raw = response.sites
    } catch {
      return []
    }
    const list = planSites(raw, x, z, MAX_SITE_RESULTS)
    this.siteCache.set(key, { x, z, r: radius, list })
    while (this.siteCache.size > this.siteLimit) {
      const oldest = this.siteCache.keys().next().value
      if (oldest === undefined) break
      this.siteCache.delete(oldest)
    }
    return list.slice()
  }

  wildlifeInChunk(cx: number, cz: number): WildlifeDescriptorLike[] {
    requireInteger(cx, MIN_LANDMARK_CHUNK, MAX_LANDMARK_CHUNK, 'Wildlife chunk x')
    requireInteger(cz, MIN_LANDMARK_CHUNK, MAX_LANDMARK_CHUNK, 'Wildlife chunk z')
    const key = `${cx},${cz}`
    const hit = this.wildlifeCache.get(key)
    if (hit) {
      this.wildlifeCache.delete(key)
      this.wildlifeCache.set(key, hit)
      this.stats.wildlifeCacheHits++
      return hit.slice()
    }
    this.stats.wildlifeQueries++
    let raw: unknown[] = []
    try {
      const response = this.query('wildlife', { cx, cz }) as { wildlife?: unknown } | null
      if (response && Array.isArray(response.wildlife)) raw = response.wildlife
    } catch {
      return []
    }
    const list = planWildlife(raw, cx, cz, MAX_WILDLIFE_PER_CHUNK)
    this.wildlifeCache.set(key, list)
    while (this.wildlifeCache.size > this.wildlifeLimit) {
      const oldest = this.wildlifeCache.keys().next().value
      if (oldest === undefined) break
      this.wildlifeCache.delete(oldest)
    }
    return list.slice()
  }

  wildlifeNear(x: number, z: number): WildlifeDescriptorLike[] {
    requireInteger(x, MIN_WORLD_COORD, MAX_WORLD_COORD, 'Wildlife x')
    requireInteger(z, MIN_WORLD_COORD, MAX_WORLD_COORD, 'Wildlife z')
    return this.wildlifeInChunk(
      Math.floor(x / LANDMARK_CHUNK_SIZE),
      Math.floor(z / LANDMARK_CHUNK_SIZE),
    )
  }

  dropChunk(cx: number, cz: number): void {
    this.wildlifeCache.delete(`${cx},${cz}`)
    for (const [key, entry] of this.siteCache) {
      if (
        Math.floor(entry.x / LANDMARK_CHUNK_SIZE) === cx &&
        Math.floor(entry.z / LANDMARK_CHUNK_SIZE) === cz
      )
        this.siteCache.delete(key)
    }
  }

  clear(): void {
    this.siteCache.clear()
    this.wildlifeCache.clear()
  }
}

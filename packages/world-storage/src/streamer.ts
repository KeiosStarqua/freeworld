import { bytesEqual, toHex } from './codec.ts'
import type { WorldCache } from './cache.ts'
import {
  CHUNK_SIZE,
  MAX_ENTITY_PAGE_SLOTS,
  MAX_TERRAIN_CELLS,
  MAX_TEMPLATE_ID,
  TERRAIN_LAYERS,
} from './constants.ts'
import type { WorldGenerator } from './generator.ts'
import { entityRankCompare, terrainRankCompare } from './state.ts'
import type { EntityRecord, TerrainRecord } from './protocol.ts'
import type { BaseChunk, EntityDescriptor, WorldConfig } from './types.ts'
import {
  type PatchReadResult,
  PatchReadError,
  type PatchReader,
  clampEntityPages,
  classifyPatchError,
} from './patches.ts'

export type { PatchReader, PatchReadResult, PatchReadStatus } from './patches.ts'

export type ChunkSyncStatus = 'generated' | 'pending' | 'synced' | 'offline' | 'error'
export type PatchLoadStatus = 'not-loaded' | 'verified' | 'not-found' | 'offline' | 'error'

export interface ResolvedChunk {
  cx: number
  cz: number
  size: number
  halo: number
  entities: BaseChunk['entities']
  entityRecords: EntityRecord[]
  removedEntities: string[]
  base: BaseChunk
  records: TerrainRecord[]
  /** Effective height overrides (cell index 0..1023 -> eighth units). */
  heightOverrides: Map<number, number>
  materialOverrides: Map<number, number>
  waterOverrides: Map<number, number>
  /** Effective arrays with overrides applied. */
  heights: Int32Array
  biomes: Uint8Array
  materials: Uint8Array
  water: Int32Array
  status: ChunkSyncStatus
  patchStatus: PatchLoadStatus
  entityPatchStatus: PatchLoadStatus
}

export interface StreamedChunk {
  key: string
  cx: number
  cz: number
  base: BaseChunk
  records: TerrainRecord[]
  entityRecords?: EntityRecord[]
  status: ChunkSyncStatus
  patchStatus?: PatchLoadStatus
  entityPatchStatus?: PatchLoadStatus
  patchError?: string
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`
}

export function cellGlobalIndex(record: Pick<TerrainRecord, 'page' | 'cell'>): number {
  return record.page * MAX_TERRAIN_CELLS + record.cell
}

/** Map a 32x32 chunk cell (lx,lz) to its page/cell shard coordinates (8 rows per page). */
export function cellToPageCell(lx: number, lz: number): { page: number; cell: number } {
  const idx = lz * CHUNK_SIZE + lx
  return { page: Math.floor(idx / MAX_TERRAIN_CELLS), cell: idx % MAX_TERRAIN_CELLS }
}

function terrainChunkRecordKey(record: Pick<TerrainRecord, 'page' | 'layer' | 'cell'>): string {
  return `${record.page}:${record.layer}:${record.cell}`
}

function entityChunkRecordKey(record: Pick<EntityRecord, 'page' | 'slot'>): string {
  return `${record.page}:${record.slot}`
}

/** Chunk-wide terrain merge across all 16 shards (rank per page/layer/cell). */
export function mergeChunkTerrain(
  current: TerrainRecord[],
  incoming: TerrainRecord[],
): TerrainRecord[] {
  const map = new Map<string, TerrainRecord>()
  for (const r of [...current, ...incoming]) {
    const k = terrainChunkRecordKey(r)
    const old = map.get(k)
    if (!old || terrainRankCompare(r, old) > 0) map.set(k, r)
  }
  return [...map.values()].sort(
    (a, b) => a.page - b.page || a.layer - b.layer || a.cell - b.cell,
  )
}

/** Chunk-wide entity merge across bounded pages (rank per page/slot). */
export function mergeChunkEntities(
  current: EntityRecord[],
  incoming: EntityRecord[],
): EntityRecord[] {
  const map = new Map<string, EntityRecord>()
  for (const r of [...current, ...incoming]) {
    const k = entityChunkRecordKey(r)
    const old = map.get(k)
    if (!old || entityRankCompare(r, old) > 0) map.set(k, r)
  }
  return [...map.values()].sort((a, b) => a.page - b.page || a.slot - b.slot)
}

export interface ResolvedEntitySet {
  entities: EntityDescriptor[]
  removedEntities: string[]
}

export function entityRecordDescriptor(record: EntityRecord): EntityDescriptor {
  return {
    id: toHex(record.entityId),
    template: record.template,
    x: record.x,
    y: record.y,
    z: record.z,
    rot: record.rot,
    scale: record.scale,
  }
}

/**
 * Resolve verified entity records over the generated base: highest-ranked record per
 * stable entity ID wins; placed records override/add, removed records hide the entity.
 * Base entities are never minted or deleted by malformed records (already validated).
 */
export function resolveEntities(
  base: EntityDescriptor[],
  records: EntityRecord[],
): ResolvedEntitySet {
  const winners = new Map<string, EntityRecord>()
  for (const record of records) {
    const id = toHex(record.entityId)
    const old = winners.get(id)
    if (!old || entityRankCompare(record, old) > 0) winners.set(id, record)
  }
  const map = new Map<string, EntityDescriptor>()
  for (const entity of base) map.set(entity.id, { ...entity })
  const removed = new Set<string>()
  for (const [id, record] of winners) {
    if (record.state === 0) {
      removed.add(id)
      map.delete(id)
    } else if (record.state === 1) {
      map.set(id, entityRecordDescriptor(record))
    }
  }
  return {
    entities: [...map.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    removedEntities: [...removed].sort(),
  }
}

/**
 * Resolve effective overrides: for each cell and layer the highest-ranked record wins,
 * and a reset marker suppresses records with lower rank (join by rank).
 */
export function resolveOverrides(records: TerrainRecord[]): {
  height: Map<number, number>
  material: Map<number, number>
  water: Map<number, number>
} {
  const layers = new Map<number, Map<number, TerrainRecord>>()
  const resets = new Map<number, TerrainRecord>()
  for (const r of records) {
    const cellIdx = cellGlobalIndex(r)
    if (r.layer === TERRAIN_LAYERS.reset) {
      const old = resets.get(cellIdx)
      if (!old || terrainRankCompare(r, old) > 0) resets.set(cellIdx, r)
      continue
    }
    let m = layers.get(cellIdx)
    if (!m) {
      m = new Map()
      layers.set(cellIdx, m)
    }
    const old = m.get(r.layer)
    if (!old || terrainRankCompare(r, old) > 0) m.set(r.layer, r)
  }
  const height = new Map<number, number>()
  const material = new Map<number, number>()
  const water = new Map<number, number>()
  for (const [cellIdx, m] of layers) {
    const reset = resets.get(cellIdx)
    const h = m.get(TERRAIN_LAYERS.height)
    if (h && (!reset || terrainRankCompare(h, reset) > 0)) height.set(cellIdx, h.value)
    const mat = m.get(TERRAIN_LAYERS.material)
    if (mat && (!reset || terrainRankCompare(mat, reset) > 0)) material.set(cellIdx, mat.value)
    const w = m.get(TERRAIN_LAYERS.water)
    if (w && (!reset || terrainRankCompare(w, reset) > 0)) water.set(cellIdx, w.value)
  }
  return { height, material, water }
}

export function resolveChunk(chunk: StreamedChunk): ResolvedChunk {
  const overrides = resolveOverrides(chunk.records)
  const entityRecords = chunk.entityRecords ?? []
  const resolvedEntities = resolveEntities(chunk.base.entities, entityRecords)
  const heights = Int32Array.from(chunk.base.heights)
  const biomes = Uint8Array.from(chunk.base.biomes)
  const materials = Uint8Array.from(chunk.base.materials)
  const water = Int32Array.from(chunk.base.water)
  for (const [cellIdx, value] of overrides.height) {
    const lx = cellIdx % CHUNK_SIZE
    const lz = Math.floor(cellIdx / CHUNK_SIZE)
    if (lz < CHUNK_SIZE) heights[lz * (CHUNK_SIZE + 1) + lx] = value
  }
  for (const [cellIdx, value] of overrides.material) {
    const lx = cellIdx % CHUNK_SIZE
    const lz = Math.floor(cellIdx / CHUNK_SIZE)
    if (lz < CHUNK_SIZE) materials[lz * CHUNK_SIZE + lx] = value
  }
  for (const [cellIdx, value] of overrides.water) {
    const lx = cellIdx % CHUNK_SIZE
    const lz = Math.floor(cellIdx / CHUNK_SIZE)
    if (lz < CHUNK_SIZE) water[lz * CHUNK_SIZE + lx] = value
  }
  return {
    cx: chunk.cx,
    cz: chunk.cz,
    size: chunk.base.size,
    halo: chunk.base.halo,
    entities: resolvedEntities.entities,
    entityRecords,
    removedEntities: resolvedEntities.removedEntities,
    base: chunk.base,
    records: chunk.records,
    heightOverrides: overrides.height,
    materialOverrides: overrides.material,
    waterOverrides: overrides.water,
    heights,
    biomes,
    materials,
    water,
    status: chunk.status,
    patchStatus: chunk.patchStatus ?? 'not-loaded',
    entityPatchStatus: chunk.entityPatchStatus ?? 'not-loaded',
  }
}

function checkTerrainBinding(
  record: TerrainRecord,
  world: WorldConfig,
  cx: number,
  cz: number,
  page: number,
  layer: number,
): void {
  if (
    !bytesEqual(record.worldId, world.worldId) ||
    record.epoch !== world.epoch ||
    record.cx !== cx ||
    record.cz !== cz ||
    record.page !== page ||
    record.layer !== layer ||
    !Number.isInteger(record.cell) ||
    record.cell < 0 ||
    record.cell >= MAX_TERRAIN_CELLS ||
    page < 0 ||
    page > 3 ||
    layer < 0 ||
    layer > 3
  )
    throw new PatchReadError('invalid', 'Terrain patch shard binding mismatch')
}

function checkEntityBinding(
  record: EntityRecord,
  world: WorldConfig,
  cx: number,
  cz: number,
  page: number,
): void {
  if (
    !bytesEqual(record.worldId, world.worldId) ||
    record.epoch !== world.epoch ||
    record.cx !== cx ||
    record.cz !== cz ||
    record.page !== page ||
    !Number.isInteger(record.slot) ||
    record.slot < 0 ||
    record.slot >= MAX_ENTITY_PAGE_SLOTS ||
    !Number.isInteger(record.template) ||
    record.template < 1 ||
    record.template > MAX_TEMPLATE_ID ||
    (record.state !== 0 && record.state !== 1) ||
    !Number.isInteger(record.scale) ||
    record.scale < 1 ||
    record.scale > 8192
  )
    throw new PatchReadError('invalid', 'Entity patch shard binding mismatch')
}

export interface WorldStreamerOptions {
  generate?: (world: WorldConfig, cx: number, cz: number) => Promise<BaseChunk | undefined>
  generator: WorldGenerator
  world: WorldConfig
  cache?: WorldCache
  patches?: PatchReader
  /** Bounded entity pages probed per chunk (1..16, default reader/4). */
  maxEntityPages?: number
}

export class WorldStreamer {
  readonly chunks = new Map<string, StreamedChunk>()
  private readonly generate: WorldStreamerOptions['generate']
  private readonly generator: WorldGenerator
  private readonly world: WorldConfig
  private readonly cache?: WorldCache
  private readonly patches?: PatchReader
  private readonly maxEntityPages: number | undefined
  private readonly pendingTerrain = new Map<string, Set<string>>()
  private readonly pendingEntity = new Map<string, Set<string>>()

  constructor(options: WorldStreamerOptions) {
    this.generate = options.generate
    this.generator = options.generator
    this.world = options.world
    this.cache = options.cache ?? undefined
    this.patches = options.patches
    this.maxEntityPages = options.maxEntityPages
  }

  private readonly listeners = new Set<(chunk: ResolvedChunk) => void>()
  subscribe(receive: (chunk: ResolvedChunk) => void) {
    this.listeners.add(receive)
    return () => {
      this.listeners.delete(receive)
    }
  }
  private notify(chunk: StreamedChunk) {
    if (!this.listeners.size) return
    const snapshot = resolveChunk(chunk)
    for (const fn of this.listeners) fn(snapshot)
  }

  private wid(): Uint8Array {
    return this.world.worldId
  }

  private pendingSet(kind: 'terrain' | 'entity', key: string): Set<string> {
    const map = kind === 'terrain' ? this.pendingTerrain : this.pendingEntity
    let set = map.get(key)
    if (!set) {
      set = new Set()
      map.set(key, set)
    }
    return set
  }

  private trackPending(kind: 'terrain' | 'entity', key: string, sig: Uint8Array): void {
    this.pendingSet(kind, key).add(toHex(sig))
  }

  private settlePending(
    kind: 'terrain' | 'entity',
    key: string,
    incoming: { sig: Uint8Array }[],
  ): void {
    const map = kind === 'terrain' ? this.pendingTerrain : this.pendingEntity
    const set = map.get(key)
    if (set) {
      for (const record of incoming) {
        const id = toHex(record.sig)
        set.delete(id)
        if (this.cache?.available) void this.cache.deletePending(id).catch(() => {})
      }
      if (!set.size) map.delete(key)
    }
  }

  private hasPending(key: string): boolean {
    return (this.pendingTerrain.get(key)?.size ?? 0) + (this.pendingEntity.get(key)?.size ?? 0) > 0
  }

  private async readTerrainShard(
    cx: number,
    cz: number,
    page: number,
    layer: number,
  ): Promise<PatchReadResult<TerrainRecord>> {
    const reader = this.patches!
    if (reader.readTerrain) return reader.readTerrain(cx, cz, page, layer)
    const records = await reader.read(cx, cz, page, layer)
    return { status: records.length ? 'verified' : 'not-found', records }
  }

  private async fetchPatches(cx: number, cz: number): Promise<{
    terrain: TerrainRecord[]
    entities: EntityRecord[]
    terrainVerified: boolean
    entityVerified: boolean
    entityAttempted: boolean
  }> {
    const reader = this.patches!
    const terrain: TerrainRecord[] = []
    let terrainVerified = false
    for (let page = 0; page < 4; page++) {
      for (let layer = 0; layer < 4; layer++) {
        const result = await this.readTerrainShard(cx, cz, page, layer)
        if (result.status === 'verified') terrainVerified = true
        for (const record of result.records) {
          checkTerrainBinding(record, this.world, cx, cz, page, layer)
          terrain.push(record)
        }
      }
    }
    const entities: EntityRecord[] = []
    let entityVerified = false
    let entityAttempted = false
    if (reader.readEntity) {
      entityAttempted = true
      const maxPages = clampEntityPages(this.maxEntityPages ?? reader.maxEntityPages)
      for (let page = 0; page < maxPages; page++) {
        const result = await reader.readEntity(cx, cz, page)
        if (result.status === 'verified') entityVerified = true
        for (const record of result.records) {
          checkEntityBinding(record, this.world, cx, cz, page)
          entities.push(record)
        }
      }
    }
    return { terrain, entities, terrainVerified, entityVerified, entityAttempted }
  }

  private async refreshPatches(chunk: StreamedChunk, notify: boolean): Promise<void> {
    let fetched: Awaited<ReturnType<WorldStreamer['fetchPatches']>>
    try {
      fetched = await this.fetchPatches(chunk.cx, chunk.cz)
    } catch (error) {
      const classified = classifyPatchError(error)
      const status: PatchLoadStatus =
        classified.kind === 'invalid' || classified.kind === 'unavailable' ? 'error' : 'offline'
      chunk.patchStatus = status
      if (this.patches?.readEntity) chunk.entityPatchStatus = status
      chunk.patchError = classified.message
      if (!this.hasPending(chunk.key)) chunk.status = status === 'error' ? 'error' : 'offline'
      if (notify) this.notify(chunk)
      return
    }
    // Apply only after every shard read and binding check succeeded (no partial apply).
    this.settlePending('terrain', chunk.key, fetched.terrain)
    chunk.records = mergeChunkTerrain(chunk.records, fetched.terrain)
    if (fetched.entityAttempted) this.settlePending('entity', chunk.key, fetched.entities)
    chunk.entityRecords = mergeChunkEntities(chunk.entityRecords ?? [], fetched.entities)
    chunk.patchStatus = fetched.terrainVerified ? 'verified' : 'not-found'
    chunk.entityPatchStatus = fetched.entityAttempted
      ? fetched.entityVerified
        ? 'verified'
        : 'not-found'
      : 'not-loaded'
    chunk.patchError = undefined
    if (this.hasPending(chunk.key)) chunk.status = 'pending'
    else if (fetched.terrainVerified || fetched.entityVerified) chunk.status = 'synced'
    else if (!chunk.records.length && !(chunk.entityRecords?.length ?? 0))
      chunk.status = 'generated'
    if (notify) this.notify(chunk)
  }

  async loadChunk(
    cx: number,
    cz: number,
    options: { withPatches?: boolean } = {},
  ): Promise<StreamedChunk> {
    const key = chunkKey(cx, cz)
    const existing = this.chunks.get(key)
    const withPatches = options.withPatches ?? this.patches !== undefined
    if (existing) {
      const explicitRefresh = options.withPatches === true
      if (
        withPatches &&
        this.patches &&
        (explicitRefresh ||
          existing.patchStatus === undefined ||
          existing.patchStatus === 'not-loaded')
      )
        await this.refreshPatches(existing, true)
      return existing
    }
    let base: BaseChunk | null = null
    if (this.cache?.available) {
      const cached = await this.cache.getBase(this.wid(), this.world.epoch, cx, cz)
      if (cached) base = cached.chunk
    }
    if (!base) {
      base = (await this.generate?.(this.world, cx, cz)) ?? this.generator.chunk(this.world, cx, cz)
      if (this.cache?.available)
        await this.cache.putBase(this.wid(), this.world.epoch, cx, cz, base)
    }
    const chunk: StreamedChunk = {
      key,
      cx,
      cz,
      base,
      records: [],
      entityRecords: [],
      status: 'generated',
      patchStatus: 'not-loaded',
      entityPatchStatus: 'not-loaded',
    }
    if (withPatches && this.patches) await this.refreshPatches(chunk, false)
    // Only pristine, regenerable base data can be evicted here.
    if (this.chunks.size >= 96)
      for (const [old, candidate] of this.chunks) {
        if (
          candidate.status === 'generated' &&
          !candidate.records.length &&
          !(candidate.entityRecords?.length ?? 0)
        ) {
          this.chunks.delete(old)
          break
        }
      }
    this.chunks.set(key, chunk)
    return chunk
  }

  async applyTerrainEdit(record: TerrainRecord): Promise<StreamedChunk> {
    const cx = record.cx
    const cz = record.cz
    checkTerrainBinding(
      record,
      this.world,
      cx,
      cz,
      record.page,
      record.layer,
    )
    const key = chunkKey(cx, cz)
    const chunk = this.chunks.get(key) ?? (await this.loadChunk(cx, cz))
    chunk.records = mergeChunkTerrain(chunk.records, [record])
    this.trackPending('terrain', key, record.sig)
    chunk.status = 'pending'
    this.notify(chunk)
    if (this.cache?.available) {
      await this.cache.putPending({
        id: toHex(record.sig),
        kind: 'terrain',
        worldId: toHex(record.worldId),
        epoch: record.epoch,
        cx,
        cz,
        paramsKey: `${record.page}:${record.layer}`,
        bytes: new Uint8Array(),
        createdAt: Date.now(),
      })
    }
    return chunk
  }

  async applyEntityEdit(record: EntityRecord): Promise<StreamedChunk> {
    const cx = record.cx
    const cz = record.cz
    checkEntityBinding(record, this.world, cx, cz, record.page)
    const key = chunkKey(cx, cz)
    const chunk = this.chunks.get(key) ?? (await this.loadChunk(cx, cz))
    chunk.entityRecords = mergeChunkEntities(chunk.entityRecords ?? [], [record])
    this.trackPending('entity', key, record.sig)
    chunk.status = 'pending'
    this.notify(chunk)
    if (this.cache?.available) {
      await this.cache.putPending({
        id: toHex(record.sig),
        kind: 'entity',
        worldId: toHex(record.worldId),
        epoch: record.epoch,
        cx,
        cz,
        paramsKey: `${record.page}`,
        bytes: new Uint8Array(),
        createdAt: Date.now(),
      })
    }
    return chunk
  }

  applyRemoteRecords(
    cx: number,
    cz: number,
    incoming: TerrainRecord[],
    options: { verified?: boolean } = {},
  ): StreamedChunk | null {
    const key = chunkKey(cx, cz)
    const chunk = this.chunks.get(key)
    if (!chunk) return null
    for (const record of incoming)
      checkTerrainBinding(record, this.world, cx, cz, record.page, record.layer)
    this.settlePending('terrain', key, incoming)
    chunk.records = mergeChunkTerrain(chunk.records, incoming)
    if (options.verified) chunk.patchStatus = 'verified'
    chunk.status = this.hasPending(key) ? 'pending' : 'synced'
    this.notify(chunk)
    return chunk
  }

  applyRemoteEntityRecords(
    cx: number,
    cz: number,
    incoming: EntityRecord[],
    options: { verified?: boolean } = {},
  ): StreamedChunk | null {
    const key = chunkKey(cx, cz)
    const chunk = this.chunks.get(key)
    if (!chunk) return null
    for (const record of incoming)
      checkEntityBinding(record, this.world, cx, cz, record.page)
    this.settlePending('entity', key, incoming)
    chunk.entityRecords = mergeChunkEntities(chunk.entityRecords ?? [], incoming)
    if (options.verified) chunk.entityPatchStatus = 'verified'
    chunk.status = this.hasPending(key) ? 'pending' : 'synced'
    this.notify(chunk)
    return chunk
  }

  markSynced(cx: number, cz: number): void {
    const key = chunkKey(cx, cz)
    const chunk = this.chunks.get(key)
    if (chunk) {
      this.pendingTerrain.delete(key)
      this.pendingEntity.delete(key)
      chunk.status = 'synced'
      this.notify(chunk)
    }
  }

  resolved(cx: number, cz: number): ResolvedChunk | null {
    const chunk = this.chunks.get(chunkKey(cx, cz))
    return chunk ? resolveChunk(chunk) : null
  }

  /** Raw loaded chunk record set (undefined when the chunk is not loaded). */
  chunk(cx: number, cz: number): StreamedChunk | undefined {
    return this.chunks.get(chunkKey(cx, cz))
  }

  /** Local edits still awaiting a verified write, used by the edit controller for retry. */
  pendingRecords(cx: number, cz: number): { terrain: TerrainRecord[]; entities: EntityRecord[] } {
    const key = chunkKey(cx, cz)
    const chunk = this.chunks.get(key)
    if (!chunk) return { terrain: [], entities: [] }
    const terrainPending = this.pendingTerrain.get(key)
    const entityPending = this.pendingEntity.get(key)
    return {
      terrain: terrainPending
        ? chunk.records.filter((r) => terrainPending.has(toHex(r.sig)))
        : [],
      entities: entityPending
        ? (chunk.entityRecords ?? []).filter((r) => entityPending.has(toHex(r.sig)))
        : [],
    }
  }
}

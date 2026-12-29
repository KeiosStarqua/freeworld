import { toHex } from './codec.ts'
import type { WorldCache } from './cache.ts'
import { CHUNK_SIZE, MAX_TERRAIN_CELLS, NO_WATER, SEA_LEVEL, TERRAIN_LAYERS } from './constants.ts'
import type { WorldGenerator } from './generator.ts'
import { decodeTerrainState, mergeTerrain, terrainRankCompare } from './state.ts'
import type { TerrainRecord } from './protocol.ts'
import type { BaseChunk, WorldConfig } from './types.ts'

export type ChunkSyncStatus = 'generated' | 'pending' | 'synced' | 'offline'

export interface ResolvedChunk {
  cx: number
  cz: number
  size: number
  halo: number
  entities: BaseChunk['entities']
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
}

export interface StreamedChunk {
  key: string
  cx: number
  cz: number
  base: BaseChunk
  records: TerrainRecord[]
  status: ChunkSyncStatus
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
    entities: chunk.base.entities,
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
  }
}

export interface PatchReader {
  /** Return terrain records for one shard (page 0..3, layer 0..3), or [] when missing. */
  read(cx: number, cz: number, page: number, layer: number): Promise<TerrainRecord[]>
}

export interface WorldStreamerOptions {
  generate?:(world:WorldConfig,cx:number,cz:number)=>Promise<BaseChunk|undefined>
  generator: WorldGenerator
  world: WorldConfig
  cache?: WorldCache
  patches?: PatchReader
}

export class WorldStreamer {
  readonly chunks = new Map<string, StreamedChunk>()
  private readonly generate:WorldStreamerOptions['generate']
  private readonly generator: WorldGenerator
  private readonly world: WorldConfig
  private readonly cache?: WorldCache
  private readonly patches?: PatchReader

  constructor(options: WorldStreamerOptions) {
    this.generate=options.generate
    this.generator = options.generator
    this.world = options.world
    this.cache = options.cache ?? undefined
    this.patches = options.patches
  }

  private readonly listeners=new Set<(chunk:ResolvedChunk)=>void>()
  subscribe(receive:(chunk:ResolvedChunk)=>void){
    this.listeners.add(receive)
    return ()=>{this.listeners.delete(receive)}
  }
  private notify(chunk:StreamedChunk){
    if(!this.listeners.size)return
    const snapshot=resolveChunk(chunk)
    for(const fn of this.listeners)fn(snapshot)
  }

  private wid(): Uint8Array {
    return this.world.worldId
  }

  async loadChunk(
    cx: number,
    cz: number,
    options: { withPatches?: boolean } = {},
  ): Promise<StreamedChunk> {
    const key = chunkKey(cx, cz)
    const existing = this.chunks.get(key)
    if (existing) return existing
    let base: BaseChunk | null = null
    if (this.cache?.available) {
      const cached = await this.cache.getBase(this.wid(), this.world.epoch, cx, cz)
      if (cached) base = cached.chunk
    }
    if (!base) {
      base = await this.generate?.(this.world,cx,cz) ?? this.generator.chunk(this.world, cx, cz)
      if (this.cache?.available)
        await this.cache.putBase(this.wid(), this.world.epoch, cx, cz, base)
    }
    const records: TerrainRecord[] = []
    if (options.withPatches && this.patches) {
      for (let page = 0; page < 4; page++) {
        for (let layer = 0; layer < 4; layer++) {
          const incoming = await this.patches.read(cx, cz, page, layer)
          if (incoming.length)
            for (const r of mergeTerrain(records, incoming)) {
              const idx = records.findIndex(
                (x) => x.cell === r.cell && x.page === r.page && x.layer === r.layer,
              )
              if (idx >= 0) records[idx] = r
              else records.push(r)
            }
        }
      }
    }
    const chunk: StreamedChunk = {
      key,
      cx,
      cz,
      base,
      records: mergeTerrain([], records),
      status: this.cache?.available ? 'generated' : 'generated',
    }
    // Only pristine, regenerable base data can be evicted here.
    if(this.chunks.size>=96)for(const [old,candidate] of this.chunks){
      if(candidate.status==='generated'&&!candidate.records.length){this.chunks.delete(old);break}
    }
    this.chunks.set(key, chunk)
    return chunk
  }

  async applyTerrainEdit(record: TerrainRecord): Promise<StreamedChunk> {
    const cx = record.cx
    const cz = record.cz
    const chunk = this.chunks.get(chunkKey(cx, cz)) ?? (await this.loadChunk(cx, cz))
    chunk.records = mergeTerrain(chunk.records, [record])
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

  applyRemoteRecords(cx: number, cz: number, incoming: TerrainRecord[]): StreamedChunk | null {
    const chunk = this.chunks.get(chunkKey(cx, cz))
    if (!chunk) return null
    chunk.records = mergeTerrain(chunk.records, incoming)
    chunk.status = 'synced'
    this.notify(chunk)
    return chunk
  }

  markSynced(cx: number, cz: number): void {
    const chunk = this.chunks.get(chunkKey(cx, cz))
    if (chunk){chunk.status = 'synced';this.notify(chunk)}
  }

  resolved(cx: number, cz: number): ResolvedChunk | null {
    const chunk = this.chunks.get(chunkKey(cx, cz))
    return chunk ? resolveChunk(chunk) : null
  }
}

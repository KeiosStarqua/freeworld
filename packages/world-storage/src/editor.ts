// Signed bounded terrain/entity edit controller: validates local edits, derives the
// next deterministic revision from streamer + verified remote shards, signs records,
// applies them optimistically to the streamer, and ships them through WorldPatchWriter.
import {
  CHUNK_SIZE,
  MAX_COORD,
  MAX_ENTITY_PAGE_SLOTS,
  MAX_HEIGHT,
  MAX_TEMPLATE_ID,
  MAX_UPDATE_RECORDS,
  MIN_COORD,
  MIN_HEIGHT,
  NO_WATER,
  TERRAIN_LAYERS,
} from './constants.ts'
import { bytesEqual, fromHex } from './codec.ts'
import type { SigningIdentity } from './crypto.ts'
import type { PatchReader } from './patches.ts'
import {
  type EntityRecord,
  type TerrainRecord,
  signEntityRecord,
  signTerrainRecord,
} from './protocol.ts'
import {
  type ChunkSyncStatus,
  type WorldStreamer,
  cellToPageCell,
} from './streamer.ts'
import { type EntitySyncResult, type SyncResult, normalizeWriters } from './sync.ts'
import type { WorldConfig } from './types.ts'
import type { WorldPatchWriter } from './writer.ts'

export class WorldEditError extends Error {
  readonly code: string
  readonly cause?: unknown

  constructor(code: string, message: string, cause?: unknown) {
    super(message)
    this.name = 'WorldEditError'
    this.code = code
    this.cause = cause
  }
}

/** True when the hex/bytes public key is present in the 32-byte writers allowlist. */
export function canWrite(
  writers: Uint8Array[],
  identityPk: Uint8Array | string,
): boolean {
  let pk: Uint8Array
  try {
    pk = typeof identityPk === 'string' ? fromHex(identityPk) : identityPk
  } catch {
    return false
  }
  if (!(pk instanceof Uint8Array) || pk.length !== 32) return false
  if (!Array.isArray(writers)) return false
  return writers.some(
    (key) => key instanceof Uint8Array && key.length === 32 && bytesEqual(key, pk),
  )
}

export interface WorldEditStorage {
  /**
   * Verified patch reader used to fold remote revisions into the next record revision.
   * When omitted (test-only partial fakes), only streamer chunk records are consulted.
   */
  reader?: PatchReader
  writer: Pick<WorldPatchWriter, 'writeTerrain' | 'writeEntity'>
}

export interface WorldEditControllerOptions {
  storage: WorldEditStorage
  streamer: WorldStreamer
  world: Pick<WorldConfig, 'worldId' | 'epoch'> & { seed?: Uint8Array }
  writers: Uint8Array[]
  signer: SigningIdentity
  /** Optional world owner public key; validated as 32 bytes when supplied. */
  owner?: Uint8Array
  /** Max local records per shard accepted by retryPending (default MAX_UPDATE_RECORDS=64). */
  maxRecords?: number
}

export interface TerrainEditOutcome {
  record: TerrainRecord
  result: SyncResult
}

export interface EntityEditInput {
  cx: number
  cz: number
  /** Entity page shard (u16, default 0); slots are 0..63 within each page. */
  page?: number
  slot: number
  template: number
  entityId: Uint8Array
  x: number
  y: number
  z: number
  rot?: number
  scale?: number
  state: 0 | 1
  assetHash?: Uint8Array
}

export interface EntityEditOutcome {
  record: EntityRecord
  result: EntitySyncResult
}

export interface WorldEditPendingStatus {
  cx: number
  cz: number
  loaded: boolean
  status: ChunkSyncStatus | 'unloaded'
  pendingTerrain: number
  pendingEntities: number
}

export interface RetryPendingResult {
  terrain: SyncResult[]
  entities: EntitySyncResult[]
}

export const CHUNK_MIN_COORD = Math.floor(MIN_COORD / CHUNK_SIZE)
export const CHUNK_MAX_COORD = Math.floor(MAX_COORD / CHUNK_SIZE)
const ENTITY_COORD_LIMIT = (MAX_COORD + 2) * 8
const INT32_MIN = -2147483648
const INT32_MAX = 2147483647
const U64_MAX = 0xffffffffffffffffn

function fail(code: string, message: string, cause?: unknown): never {
  throw new WorldEditError(code, message, cause)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

function assertChunkCoords(cx: number, cz: number): void {
  if (
    !isInt(cx) ||
    !isInt(cz) ||
    cx < CHUNK_MIN_COORD ||
    cx > CHUNK_MAX_COORD ||
    cz < CHUNK_MIN_COORD ||
    cz > CHUNK_MAX_COORD
  )
    fail('OUT_OF_RANGE', `Chunk coordinates out of range: ${cx},${cz}`)
}

function normalizeLocalCell(cell: number | { lx: number; lz: number }): {
  lx: number
  lz: number
} {
  if (typeof cell === 'number') {
    if (!isInt(cell) || cell < 0 || cell >= CHUNK_SIZE * CHUNK_SIZE)
      fail('OUT_OF_RANGE', `Chunk cell index out of range: ${cell}`)
    return { lx: cell % CHUNK_SIZE, lz: Math.floor(cell / CHUNK_SIZE) }
  }
  if (
    cell &&
    typeof cell === 'object' &&
    isInt(cell.lx) &&
    isInt(cell.lz) &&
    cell.lx >= 0 &&
    cell.lx < CHUNK_SIZE &&
    cell.lz >= 0 &&
    cell.lz < CHUNK_SIZE
  )
    return { lx: cell.lx, lz: cell.lz }
  fail('OUT_OF_RANGE', 'Chunk cell local coordinates must be in 0..31')
}

function checkTerrainValue(layer: number, value: number): void {
  if (!isInt(layer) || layer < TERRAIN_LAYERS.height || layer > TERRAIN_LAYERS.reset)
    fail('OUT_OF_RANGE', `Terrain layer out of range: ${layer}`)
  if (!isInt(value) || value < INT32_MIN || value > INT32_MAX)
    fail('OUT_OF_RANGE', 'Terrain value must be an int32')
  if (layer === TERRAIN_LAYERS.height) {
    if (value < MIN_HEIGHT || value > MAX_HEIGHT)
      fail('OUT_OF_RANGE', `Height out of range ${MIN_HEIGHT}..${MAX_HEIGHT}: ${value}`)
  } else if (layer === TERRAIN_LAYERS.material) {
    if (value < 0 || value > 6) fail('OUT_OF_RANGE', `Material out of range 0..6: ${value}`)
  } else if (layer === TERRAIN_LAYERS.water) {
    if (value !== NO_WATER && (value < MIN_HEIGHT || value > MAX_HEIGHT))
      fail('OUT_OF_RANGE', `Water out of range: ${value}`)
  } else if (value !== 0) {
    fail('OUT_OF_RANGE', 'Reset marker value must be 0')
  }
}

function normalizeEntityInput(input: EntityEditInput): {
  cx: number
  cz: number
  page: number
  slot: number
  template: number
  entityId: Uint8Array
  x: number
  y: number
  z: number
  rot: number
  scale: number
  state: 0 | 1
  assetHash: Uint8Array
} {
  if (!input || typeof input !== 'object') fail('OUT_OF_RANGE', 'Entity edit input required')
  assertChunkCoords(input.cx, input.cz)
  const page = input.page ?? 0
  if (!isInt(page) || page < 0 || page > 0xffff)
    fail('OUT_OF_RANGE', `Entity page out of range: ${page}`)
  if (!isInt(input.slot) || input.slot < 0 || input.slot >= MAX_ENTITY_PAGE_SLOTS)
    fail('OUT_OF_RANGE', `Entity slot out of range 0..${MAX_ENTITY_PAGE_SLOTS - 1}`)
  if (!isInt(input.template) || input.template < 1 || input.template > MAX_TEMPLATE_ID)
    fail('OUT_OF_RANGE', `Entity template out of range 1..${MAX_TEMPLATE_ID}`)
  if (!(input.entityId instanceof Uint8Array) || input.entityId.length !== 16)
    fail('OUT_OF_RANGE', 'Entity ID must be a 16-byte key')
  if (input.state !== 0 && input.state !== 1)
    fail('OUT_OF_RANGE', `Entity state must be 0 or 1: ${String(input.state)}`)
  for (const [name, value] of [
    ['x', input.x],
    ['y', input.y],
    ['z', input.z],
  ] as const) {
    if (!isInt(value) || Math.abs(value) > ENTITY_COORD_LIMIT)
      fail('OUT_OF_RANGE', `Entity ${name} coordinate out of range: ${value}`)
  }
  const rot = input.rot ?? 0
  if (!isInt(rot) || rot < 0 || rot > 0xffff)
    fail('OUT_OF_RANGE', `Entity rotation out of range: ${rot}`)
  const scale = input.scale ?? 1024
  if (!isInt(scale) || scale < 1 || scale > 8192)
    fail('OUT_OF_RANGE', `Entity scale out of range 1..8192: ${scale}`)
  const assetHash = input.assetHash ?? new Uint8Array(32)
  if (!(assetHash instanceof Uint8Array) || assetHash.length !== 32)
    fail('OUT_OF_RANGE', 'Entity asset hash must be 32 bytes')
  return {
    cx: input.cx,
    cz: input.cz,
    page,
    slot: input.slot,
    template: input.template,
    entityId: Uint8Array.from(input.entityId),
    x: input.x,
    y: input.y,
    z: input.z,
    rot,
    scale,
    state: input.state,
    assetHash: Uint8Array.from(assetHash),
  }
}

function assertShardRecordCap(
  records: { page: number; layer?: number }[],
  kind: 'terrain' | 'entity',
  maxRecords: number,
): void {
  const counts = new Map<string, number>()
  for (const record of records) {
    const key = kind === 'terrain' ? `${record.page}:${record.layer}` : `${record.page}`
    const count = (counts.get(key) ?? 0) + 1
    counts.set(key, count)
    if (count > maxRecords)
      fail(
        'TOO_MANY_RECORDS',
        `${kind === 'terrain' ? 'Terrain' : 'Entity'} shard write exceeds record cap (${count} > ${maxRecords})`,
      )
  }
}

export class WorldEditController {
  readonly storage: WorldEditStorage
  readonly streamer: WorldStreamer
  readonly world: { worldId: Uint8Array; epoch: number }
  readonly writers: Uint8Array[]
  readonly signer: SigningIdentity
  readonly owner?: Uint8Array
  readonly authorized: boolean
  readonly maxRecords: number
  private readonly locks = new Map<string, Promise<void>>()

  constructor(options: WorldEditControllerOptions) {
    if (!options || typeof options !== 'object')
      fail('INVALID_ARGUMENTS', 'WorldEditController options required')
    const writer = options.storage?.writer
    if (
      !writer ||
      typeof writer.writeTerrain !== 'function' ||
      typeof writer.writeEntity !== 'function'
    )
      fail('INVALID_STORAGE', 'WorldEditController storage writer required')
    if (
      !options.streamer ||
      typeof options.streamer.applyTerrainEdit !== 'function' ||
      typeof options.streamer.applyEntityEdit !== 'function'
    )
      fail('INVALID_STREAMER', 'WorldEditController streamer required')
    const world = options.world
    if (
      !world ||
      !(world.worldId instanceof Uint8Array) ||
      world.worldId.length !== 32 ||
      !isInt(world.epoch) ||
      world.epoch < 1 ||
      world.epoch > 0xffffffff
    )
      fail('INVALID_WORLD', 'WorldEditController requires 32-byte worldId and positive u32 epoch')
    if (options.owner !== undefined) {
      if (!(options.owner instanceof Uint8Array) || options.owner.length !== 32)
        fail('INVALID_OWNER', 'WorldEditController owner must be a 32-byte public key')
      this.owner = Uint8Array.from(options.owner)
    }
    let writers: Uint8Array[]
    try {
      writers = normalizeWriters(options.writers)
    } catch (error) {
      fail('INVALID_WRITERS', errorMessage(error), error)
    }
    if (writers.length > 16) fail('INVALID_WRITERS', 'At most 16 writers are allowed')
    for (let i = 1; i < writers.length; i++)
      if (bytesEqual(writers[i - 1]!, writers[i]!))
        fail('INVALID_WRITERS', 'Duplicate writer key in allowlist')
    const signer = options.signer
    let identityPk: Uint8Array
    try {
      if (!signer || typeof signer.pk !== 'string' || !signer.key)
        throw Error('signing identity requires pk and key')
      identityPk = fromHex(signer.pk)
      if (identityPk.length !== 32) throw Error('signing identity pk must be 32 bytes')
    } catch (error) {
      fail('INVALID_SIGNER', errorMessage(error), error)
    }
    const maxRecords = options.maxRecords ?? MAX_UPDATE_RECORDS
    if (!Number.isFinite(maxRecords))
      fail('INVALID_ARGUMENTS', 'maxRecords must be a finite integer')
    this.storage = options.storage
    this.streamer = options.streamer
    this.world = { worldId: Uint8Array.from(world.worldId), epoch: world.epoch }
    this.writers = writers
    this.signer = signer
    this.authorized = canWrite(writers, identityPk)
    this.maxRecords = Math.max(1, Math.min(MAX_UPDATE_RECORDS, Math.floor(maxRecords)))
  }

  private requireAuthorized(): void {
    if (!this.authorized)
      fail('NOT_A_WRITER', 'Signing identity is not in the writers allowlist')
  }

  private async withChunkLock<T>(cx: number, cz: number, fn: () => Promise<T>): Promise<T> {
    const key = `${cx},${cz}`
    const previous = this.locks.get(key) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.catch(() => {}).then(() => gate)
    this.locks.set(key, tail)
    try {
      await previous
      return await fn()
    } finally {
      release()
      if (this.locks.get(key) === tail) this.locks.delete(key)
    }
  }

  private async remoteTerrainRecords(
    cx: number,
    cz: number,
    page: number,
    layer: number,
  ): Promise<TerrainRecord[]> {
    const reader = this.storage.reader
    if (!reader) return []
    try {
      if (reader.readTerrain) {
        const result = await reader.readTerrain(cx, cz, page, layer)
        return result.status === 'verified' ? result.records : []
      }
      return await reader.read(cx, cz, page, layer)
    } catch (error) {
      fail('REMOTE_READ_FAILED', `Terrain shard read failed: ${errorMessage(error)}`, error)
    }
  }

  private async remoteEntityRecords(
    cx: number,
    cz: number,
    page: number,
  ): Promise<EntityRecord[]> {
    const reader = this.storage.reader
    if (!reader?.readEntity) return []
    try {
      const result = await reader.readEntity(cx, cz, page)
      return result.status === 'verified' ? result.records : []
    } catch (error) {
      fail('REMOTE_READ_FAILED', `Entity shard read failed: ${errorMessage(error)}`, error)
    }
  }

  private async currentTerrainRevision(
    cx: number,
    cz: number,
    page: number,
    layer: number,
  ): Promise<bigint> {
    let max = 0n
    // Chunk-wide local max keeps revisions monotonic across terrain layers/pages,
    // so a reset marker outranks earlier height/material/water records on its cell.
    const chunk = this.streamer.chunk(cx, cz)
    if (chunk) {
      for (const record of chunk.records) {
        if (record.cx === cx && record.cz === cz && record.revision > max)
          max = record.revision
      }
    }
    for (const record of await this.remoteTerrainRecords(cx, cz, page, layer)) {
      if (
        record.cx === cx &&
        record.cz === cz &&
        record.page === page &&
        record.layer === layer &&
        record.revision > max
      )
        max = record.revision
    }
    return max
  }

  private async currentEntityRevision(
    cx: number,
    cz: number,
    page: number,
  ): Promise<bigint> {
    let max = 0n
    // Chunk-wide local max keeps revisions monotonic across entity pages.
    const chunk = this.streamer.chunk(cx, cz)
    if (chunk) {
      for (const record of chunk.entityRecords ?? []) {
        if (record.cx === cx && record.cz === cz && record.revision > max)
          max = record.revision
      }
    }
    for (const record of await this.remoteEntityRecords(cx, cz, page)) {
      if (
        record.cx === cx &&
        record.cz === cz &&
        record.page === page &&
        record.revision > max
      )
        max = record.revision
    }
    return max
  }

  /**
   * Sign, optimistically apply, and write one terrain override. `cell` may be a
   * 0..1023 chunk cell index or local tile `{ lx, lz }`; page/cell are derived via
   * cellToPageCell. On write failure the pending record stays visible for retryPending.
   */
  async editable(
    cx: number,
    cz: number,
    layer: number,
    cell: number | { lx: number; lz: number },
    value: number,
  ): Promise<TerrainEditOutcome> {
    this.requireAuthorized()
    assertChunkCoords(cx, cz)
    checkTerrainValue(layer, value)
    const local = normalizeLocalCell(cell)
    const { page, cell: pageCell } = cellToPageCell(local.lx, local.lz)
    return this.withChunkLock(cx, cz, async () => {
      const revision = (await this.currentTerrainRevision(cx, cz, page, layer)) + 1n
      if (revision > U64_MAX) fail('OUT_OF_RANGE', 'Terrain revision overflow')
      const record = await signTerrainRecord(
        {
          worldId: this.world.worldId,
          epoch: this.world.epoch,
          cx,
          cz,
          page,
          layer,
          cell: pageCell,
          value,
          revision,
        },
        this.signer,
      )
      await this.streamer.applyTerrainEdit(record)
      let results: SyncResult[]
      try {
        results = await this.storage.writer.writeTerrain([record])
      } catch (error) {
        fail('WRITE_FAILED', `Terrain write failed: ${errorMessage(error)}`, error)
      }
      const result = results[0]
      if (!result) fail('WRITE_FAILED', 'Terrain write returned no shard result')
      // Include the local record so a losing concurrent conflict still settles pending.
      this.streamer.applyRemoteRecords(cx, cz, [...result.records, record])
      return { record, result }
    })
  }

  /**
   * Sign, optimistically apply, and write one entity placed/removed record.
   * Page defaults to 0; slot is 0..63 within that page.
   */
  async editEntity(input: EntityEditInput): Promise<EntityEditOutcome> {
    this.requireAuthorized()
    const normalized = normalizeEntityInput(input)
    const { cx, cz, page } = normalized
    return this.withChunkLock(cx, cz, async () => {
      const revision = (await this.currentEntityRevision(cx, cz, page)) + 1n
      if (revision > U64_MAX) fail('OUT_OF_RANGE', 'Entity revision overflow')
      const record = await signEntityRecord(
        {
          worldId: this.world.worldId,
          epoch: this.world.epoch,
          cx,
          cz,
          page,
          slot: normalized.slot,
          template: normalized.template,
          entityId: normalized.entityId,
          x: normalized.x,
          y: normalized.y,
          z: normalized.z,
          rot: normalized.rot,
          scale: normalized.scale,
          state: normalized.state,
          assetHash: normalized.assetHash,
          revision,
        },
        this.signer,
      )
      await this.streamer.applyEntityEdit(record)
      let results: EntitySyncResult[]
      try {
        results = await this.storage.writer.writeEntity([record])
      } catch (error) {
        fail('WRITE_FAILED', `Entity write failed: ${errorMessage(error)}`, error)
      }
      const result = results[0]
      if (!result) fail('WRITE_FAILED', 'Entity write returned no shard result')
      this.streamer.applyRemoteEntityRecords(cx, cz, [...result.records, record])
      return { record, result }
    })
  }

  /** Pending counts and streamer sync status for one chunk. */
  pendingStatus(cx: number, cz: number): WorldEditPendingStatus {
    assertChunkCoords(cx, cz)
    const chunk = this.streamer.chunk(cx, cz)
    const pending = this.streamer.pendingRecords(cx, cz)
    return {
      cx,
      cz,
      loaded: chunk !== undefined,
      status: chunk ? chunk.status : 'unloaded',
      pendingTerrain: pending.terrain.length,
      pendingEntities: pending.entities.length,
    }
  }

  /** Re-submit pending records after a failed write; records stay pending until verified. */
  async retryPending(cx: number, cz: number): Promise<RetryPendingResult> {
    this.requireAuthorized()
    assertChunkCoords(cx, cz)
    return this.withChunkLock(cx, cz, async () => {
      const pending = this.streamer.pendingRecords(cx, cz)
      if (!pending.terrain.length && !pending.entities.length)
        return { terrain: [], entities: [] }
      assertShardRecordCap(pending.terrain, 'terrain', this.maxRecords)
      assertShardRecordCap(pending.entities, 'entity', this.maxRecords)
      const terrain: SyncResult[] = []
      if (pending.terrain.length) {
        let results: SyncResult[]
        try {
          results = await this.storage.writer.writeTerrain(pending.terrain)
        } catch (error) {
          fail('WRITE_FAILED', `Terrain write failed: ${errorMessage(error)}`, error)
        }
        terrain.push(...results)
        for (const result of results) {
          const first = result.records[0]
          if (!first) continue
          const group = pending.terrain.filter(
            (r) => r.page === first.page && r.layer === first.layer,
          )
          this.streamer.applyRemoteRecords(cx, cz, [...result.records, ...group])
        }
      }
      const entities: EntitySyncResult[] = []
      if (pending.entities.length) {
        let results: EntitySyncResult[]
        try {
          results = await this.storage.writer.writeEntity(pending.entities)
        } catch (error) {
          fail('WRITE_FAILED', `Entity write failed: ${errorMessage(error)}`, error)
        }
        entities.push(...results)
        for (const result of results) {
          const first = result.records[0]
          if (!first) continue
          const group = pending.entities.filter((r) => r.page === first.page)
          this.streamer.applyRemoteEntityRecords(cx, cz, [...result.records, ...group])
        }
      }
      return { terrain, entities }
    })
  }
}

export function createWorldEditController(
  options: WorldEditControllerOptions,
): WorldEditController {
  return new WorldEditController(options)
}

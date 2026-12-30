import {
  HEAD_RECORD_LEN,
  MAGIC_ENTITY,
  MAGIC_TERRAIN,
  MAX_ENTITY_PAGE_SLOTS,
  MAX_HEIGHT,
  MAX_MANIFEST_HASHES,
  MAX_STATE_RECORDS,
  MAX_TEMPLATE_ID,
  MIN_HEIGHT,
  NO_WATER,
  TERRAIN_LAYERS,
} from './constants.ts'
import { type Bytes, bytesConcat, bytesEqual, hash32, recordHash, toHex } from './codec.ts'
import { verifyBytes } from './crypto.ts'
import {
  type EntityRecord,
  type EpochConfig,
  type HeadRecord,
  type ManifestRecord,
  type Params,
  type Summary,
  type TerrainRecord,
  decodeEntityRecord,
  decodeHeadRecord,
  decodeManifestRecord,
  decodeRecordList,
  decodeSummary,
  decodeTerrainRecord,
  encodeEntityRecord,
  encodeHeadRecord,
  encodeManifestRecord,
  encodeRecordList,
  encodeSummary,
  encodeTerrainRecord,
  entitySignedBytes,
  headSignedBytes,
  manifestSignedBytes,
  signingMessage,
  terrainSignedBytes,
} from './protocol.ts'

export function byteCompare(a: Bytes, b: Bytes): number {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1
  return a.length - b.length
}

function rankCompare(
  a: { revision: bigint; writer: Bytes; bytes: Bytes },
  b: { revision: bigint; writer: Bytes; bytes: Bytes },
): number {
  if (a.revision !== b.revision) return a.revision < b.revision ? -1 : 1
  const w = byteCompare(a.writer, b.writer)
  if (w !== 0) return w
  return byteCompare(recordHash(a.bytes), recordHash(b.bytes))
}

export function terrainRankCompare(a: TerrainRecord, b: TerrainRecord): number {
  return rankCompare(
    { revision: a.revision, writer: a.writer, bytes: encodeTerrainRecord(a) },
    { revision: b.revision, writer: b.writer, bytes: encodeTerrainRecord(b) },
  )
}

export function entityRankCompare(a: EntityRecord, b: EntityRecord): number {
  return rankCompare(
    { revision: a.revision, writer: a.writer, bytes: encodeEntityRecord(a) },
    { revision: b.revision, writer: b.writer, bytes: encodeEntityRecord(b) },
  )
}

export function encodeTerrainState(records: TerrainRecord[]): Bytes {
  const sorted = [...records].sort((a, b) => a.cell - b.cell)
  for (let i = 1; i < sorted.length; i++)
    if (sorted[i - 1]!.cell === sorted[i]!.cell) throw Error('Duplicate terrain cell')
  return encodeRecordList(MAGIC_TERRAIN, sorted.map(encodeTerrainRecord))
}

export function decodeTerrainState(
  bytes: Bytes,
  maxCount = MAX_STATE_RECORDS,
  strict = true,
): TerrainRecord[] {
  const out = decodeRecordList(MAGIC_TERRAIN, bytes, maxCount).map(decodeTerrainRecord)
  if (strict && out.length) {
    const cells = out.map((r) => r.cell)
    for (let i = 1; i < cells.length; i++)
      if (cells[i - 1]! >= cells[i]!) throw Error('Terrain state not sorted')
  }
  return out
}

export function encodeEntityState(records: EntityRecord[]): Bytes {
  const sorted = [...records].sort((a, b) => a.slot - b.slot)
  for (let i = 1; i < sorted.length; i++)
    if (sorted[i - 1]!.slot === sorted[i]!.slot) throw Error('Duplicate entity slot')
  return encodeRecordList(MAGIC_ENTITY, sorted.map(encodeEntityRecord))
}

export function decodeEntityState(
  bytes: Bytes,
  maxCount = MAX_ENTITY_PAGE_SLOTS,
  strict = true,
): EntityRecord[] {
  const out = decodeRecordList(MAGIC_ENTITY, bytes, maxCount).map(decodeEntityRecord)
  if (strict) {
    for (let i = 1; i < out.length; i++)
      if (out[i - 1]!.slot >= out[i]!.slot) throw Error('Entity state not sorted')
  }
  return out
}

export function mergeTerrain(current: TerrainRecord[], incoming: TerrainRecord[]): TerrainRecord[] {
  const map = new Map<number, TerrainRecord>()
  for (const r of [...current, ...incoming]) {
    const old = map.get(r.cell)
    if (!old || terrainRankCompare(r, old) > 0) map.set(r.cell, r)
  }
  return [...map.values()].sort((a, b) => a.cell - b.cell)
}

export function mergeEntity(current: EntityRecord[], incoming: EntityRecord[]): EntityRecord[] {
  const map = new Map<number, EntityRecord>()
  for (const r of [...current, ...incoming]) {
    const old = map.get(r.slot)
    if (!old || entityRankCompare(r, old) > 0) map.set(r.slot, r)
  }
  return [...map.values()].sort((a, b) => a.slot - b.slot)
}

export interface ShardStateSnapshot {
  state: Bytes
  summary: Bytes
  root: string
  count: number
}

export function terrainStateRoot(records: TerrainRecord[]): string {
  return toHex(hash32(encodeTerrainState(records)))
}

export function entityStateRoot(records: EntityRecord[]): string {
  return toHex(hash32(encodeEntityState(records)))
}

export function terrainStateSnapshot(records: TerrainRecord[]): ShardStateSnapshot {
  const state = encodeTerrainState(records)
  return {
    state,
    summary: summarizeTerrain(records),
    root: toHex(hash32(state)),
    count: records.length,
  }
}

export function entityStateSnapshot(records: EntityRecord[]): ShardStateSnapshot {
  const state = encodeEntityState(records)
  return {
    state,
    summary: summarizeEntity(records),
    root: toHex(hash32(state)),
    count: records.length,
  }
}

/** Deterministic version root across all terrain shards (page + layer) of one chunk. */
export function chunkTerrainRoot(records: TerrainRecord[]): string {
  const groups = new Map<string, TerrainRecord[]>()
  for (const record of records) {
    const key = `${record.page}:${record.layer}`
    const list = groups.get(key)
    if (list) list.push(record)
    else groups.set(key, [record])
  }
  const roots = [...groups.keys()]
    .sort()
    .map((key) => hash32(encodeTerrainState(groups.get(key)!)))
  return toHex(hash32(bytesConcat(roots)))
}

/** Deterministic version root across all entity pages of one chunk. */
export function chunkEntityRoot(records: EntityRecord[]): string {
  const groups = new Map<number, EntityRecord[]>()
  for (const record of records) {
    const list = groups.get(record.page)
    if (list) list.push(record)
    else groups.set(record.page, [record])
  }
  const roots = [...groups.keys()]
    .sort((a, b) => a - b)
    .map((page) => hash32(encodeEntityState(groups.get(page)!)))
  return toHex(hash32(bytesConcat(roots)))
}

export function summarizeTerrain(records: TerrainRecord[]): Bytes {
  const canonical = encodeTerrainState(records)
  const root = hash32(canonical)
  const entries: [number, Uint8Array][] = [...records]
    .sort((a, b) => a.cell - b.cell)
    .map((r) => [r.cell, recordHash(encodeTerrainRecord(r))])
  return encodeSummary({ root, entries })
}

export function summarizeEntity(records: EntityRecord[]): Bytes {
  const canonical = encodeEntityState(records)
  const root = hash32(canonical)
  const entries: [number, Uint8Array][] = [...records]
    .sort((a, b) => a.slot - b.slot)
    .map((r) => [r.slot, recordHash(encodeEntityRecord(r))])
  return encodeSummary({ root, entries })
}

function listDelta<T extends { [K in keyof T]: unknown }>(
  records: T[],
  keyOf: (r: T) => number,
  bytesOf: (r: T) => Bytes,
  remote: Summary,
  magic: Bytes,
  encodeRecords: (r: T[]) => Bytes,
): Bytes {
  const canonical = encodeRecords(records)
  if (byteCompare(remote.root, hash32(canonical)) === 0) return encodeRecords([])
  const remoteMap = new Map<number, Bytes>()
  for (const [k, h] of remote.entries) remoteMap.set(k, h)
  const out = records.filter((r) => {
    const h = remoteMap.get(keyOf(r))
    return !h || !bytesEqual(h, recordHash(bytesOf(r)))
  })
  return encodeRecords(out)
}

export function terrainDelta(local: TerrainRecord[], remoteSummary: Bytes): Bytes {
  return listDelta(
    local,
    (r) => r.cell,
    encodeTerrainRecord,
    decodeSummary(remoteSummary),
    MAGIC_TERRAIN,
    encodeTerrainState,
  )
}

export function entityDelta(local: EntityRecord[], remoteSummary: Bytes): Bytes {
  return listDelta(
    local,
    (r) => r.slot,
    encodeEntityRecord,
    decodeSummary(remoteSummary),
    MAGIC_ENTITY,
    encodeEntityState,
  )
}

export function singleSummary(state: Bytes): Bytes {
  const root = hash32(state)
  return encodeSummary({ root, entries: state.length ? [[0, root]] : [] })
}

export function singleDelta(state: Bytes, remoteSummary: Bytes): Bytes {
  const summary = decodeSummary(remoteSummary)
  return byteCompare(summary.root, hash32(state)) === 0 ? new Uint8Array() : state
}

export function parseHeadState(bytes: Bytes): HeadRecord | null {
  if (!bytes.length) return null
  if (bytes.length !== HEAD_RECORD_LEN) throw Error('Bad head length')
  return decodeHeadRecord(bytes)
}

export function parseManifestState(bytes: Bytes): ManifestRecord | null {
  if (!bytes.length) return null
  return decodeManifestRecord(bytes)
}

export function mergeHead(
  current: HeadRecord | null,
  incoming: HeadRecord | null,
): HeadRecord | null {
  if (!current) return incoming
  if (!incoming) return current
  const a = { revision: current.revision, writer: current.owner, bytes: encodeHeadRecord(current) }
  const b = {
    revision: incoming.revision,
    writer: incoming.owner,
    bytes: encodeHeadRecord(incoming),
  }
  return rankCompare(b, a) > 0 ? incoming : current
}

export function mergeManifest(
  current: ManifestRecord | null,
  incoming: ManifestRecord | null,
): ManifestRecord | null {
  if (!current) return incoming
  if (!incoming) return current
  const a = {
    revision: current.revision,
    writer: current.author,
    bytes: encodeManifestRecord(current),
  }
  const b = {
    revision: incoming.revision,
    writer: incoming.author,
    bytes: encodeManifestRecord(incoming),
  }
  return rankCompare(b, a) > 0 ? incoming : current
}

export function headSummary(head: HeadRecord | null): Bytes {
  return singleSummary(head ? encodeHeadRecord(head) : new Uint8Array())
}
export function headDelta(head: HeadRecord | null, remoteSummary: Bytes): Bytes {
  return singleDelta(head ? encodeHeadRecord(head) : new Uint8Array(), remoteSummary)
}
export function manifestSummary(m: ManifestRecord | null): Bytes {
  return singleSummary(m ? encodeManifestRecord(m) : new Uint8Array())
}
export function manifestDelta(m: ManifestRecord | null, remoteSummary: Bytes): Bytes {
  return singleDelta(m ? encodeManifestRecord(m) : new Uint8Array(), remoteSummary)
}
export function epochSummary(state: Bytes): Bytes {
  return singleSummary(state)
}
export function epochDelta(state: Bytes, remoteSummary: Bytes): Bytes {
  return singleDelta(state, remoteSummary)
}

// ---- Async validation (mirrors Rust contract checks) ----

function isWriter(params: Params, writer: Uint8Array): boolean {
  if (params.kind === 4 || params.kind === 3)
    return params.writers.some((k) => bytesEqual(k, writer))
  if (params.kind === 1 || params.kind === 2) return bytesEqual(params.owner, writer)
  if (params.kind === 5) return bytesEqual(params.author, writer)
  if (params.kind === 6) return true
  return false
}

export async function validateTerrainRecord(record: TerrainRecord, params: Params): Promise<void> {
  if (params.kind !== 3) throw Error('Terrain record with wrong params kind')
  if (
    !bytesEqual(record.worldId, params.worldId) ||
    record.epoch !== params.epoch ||
    record.cx !== params.cx ||
    record.cz !== params.cz ||
    record.page !== params.page ||
    record.layer !== params.layer
  )
    throw Error('Terrain record shard binding mismatch')
  if (record.cell >= 256) throw Error('Terrain cell out of range')
  if (!isWriter(params, record.writer)) throw Error('Unauthorized terrain writer')
  const v = record.value
  const valueOk =
    record.layer === TERRAIN_LAYERS.height
      ? v >= MIN_HEIGHT && v <= MAX_HEIGHT
      : record.layer === TERRAIN_LAYERS.material
        ? v >= 0 && v <= 6
        : record.layer === TERRAIN_LAYERS.water
          ? v === NO_WATER || (v >= MIN_HEIGHT && v <= MAX_HEIGHT)
          : record.layer === TERRAIN_LAYERS.reset
            ? v === 0
            : false
  if (!valueOk) throw Error('Terrain value out of range')
  if (
    !(await verifyBytes(
      toHex(record.writer),
      signingMessage(terrainSignedBytes(record)),
      record.sig,
    ))
  )
    throw Error('Bad terrain signature')
}

export async function validateEntityRecord(record: EntityRecord, params: Params): Promise<void> {
  if (params.kind !== 4) throw Error('Entity record with wrong params kind')
  if (
    !bytesEqual(record.worldId, params.worldId) ||
    record.epoch !== params.epoch ||
    record.cx !== params.cx ||
    record.cz !== params.cz ||
    record.page !== params.page
  )
    throw Error('Entity record shard binding mismatch')
  if (record.slot >= 64) throw Error('Entity slot out of range')
  if (record.template === 0 || record.template > MAX_TEMPLATE_ID)
    throw Error('Unknown entity template')
  if (record.state > 1 || record.scale === 0 || record.scale > 8192)
    throw Error('Entity field out of range')
  const limit = (1_048_576 + 2) * 8
  if (Math.abs(record.x) > limit || Math.abs(record.z) > limit)
    throw Error('Entity coordinate out of range')
  if (!isWriter(params, record.writer)) throw Error('Unauthorized entity writer')
  if (
    !(await verifyBytes(
      toHex(record.writer),
      signingMessage(entitySignedBytes(record)),
      record.sig,
    ))
  )
    throw Error('Bad entity signature')
}

export async function validateHeadRecord(record: HeadRecord, params: Params): Promise<void> {
  if (params.kind !== 1) throw Error('Head record with wrong params kind')
  if (!bytesEqual(record.worldId, params.worldId) || !bytesEqual(record.owner, params.owner))
    throw Error('Head binding mismatch')
  if (record.epoch === 0) throw Error('Head epoch must be positive')
  if (
    !(await verifyBytes(toHex(record.owner), signingMessage(headSignedBytes(record)), record.sig))
  )
    throw Error('Bad head signature')
}

export async function validateManifestRecord(
  record: ManifestRecord,
  params: Params,
): Promise<void> {
  if (params.kind !== 5) throw Error('Manifest record with wrong params kind')
  if (
    !bytesEqual(record.worldId, params.worldId) ||
    !bytesEqual(record.author, params.author) ||
    record.slot !== params.slot
  )
    throw Error('Manifest binding mismatch')
  if (record.contentHashes.length > MAX_MANIFEST_HASHES) throw Error('Bad manifest hash list')
  if (
    !(await verifyBytes(
      toHex(record.author),
      signingMessage(manifestSignedBytes(record)),
      record.sig,
    ))
  )
    throw Error('Bad manifest signature')
}

export async function validateEpochStateBlob(
  state: Bytes,
  params: Params,
  encodePayload: (c: EpochConfig) => Bytes,
  decodePayload: (b: Bytes) => EpochConfig,
): Promise<EpochConfig> {
  if (params.kind !== 2) throw Error('Epoch state with wrong params kind')
  if (state.length < 66) throw Error('Bad epoch state length')
  const payload = state.slice(0, -64)
  const sig = state.slice(-64)
  if (!bytesEqual(hash32(payload), params.configDigest)) throw Error('Epoch config digest mismatch')
  const cfg = decodePayload(payload)
  if (toHex(encodePayload(cfg)) !== toHex(payload)) throw Error('Noncanonical epoch config')
  if (
    !bytesEqual(cfg.worldId, params.worldId) ||
    cfg.epoch !== params.epoch ||
    !bytesEqual(cfg.owner, params.owner)
  )
    throw Error('Epoch binding mismatch')
  if (!(await verifyBytes(toHex(params.owner), signingMessage(payload), sig)))
    throw Error('Bad epoch signature')
  return cfg
}

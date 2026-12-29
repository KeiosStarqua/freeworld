import {
  ENTITY_RECORD_LEN,
  HEAD_RECORD_LEN,
  MAGIC,
  MAGIC_ENTITY,
  MAGIC_SUMMARY,
  MAGIC_TERRAIN,
  MAX_MANIFEST_HASHES,
  MAX_WRITERS,
  RECORD_VERSION,
  SIGN_PREFIX,
  TERRAIN_RECORD_LEN,
} from './constants.ts'
import { type Bytes, Reader, Writer, bytesConcat, hash32, toHex } from './codec.ts'
import { fromHex } from './crypto.ts'
import { type SigningIdentity, signBytes } from './crypto.ts'
import type { Bounds } from './types.ts'

export type Params =
  | { kind: 1; worldId: Uint8Array; owner: Uint8Array }
  | { kind: 2; worldId: Uint8Array; epoch: number; owner: Uint8Array; configDigest: Uint8Array }
  | {
      kind: 3
      worldId: Uint8Array
      epoch: number
      cx: number
      cz: number
      page: number
      layer: number
      owner: Uint8Array
      writers: Uint8Array[]
    }
  | {
      kind: 4
      worldId: Uint8Array
      epoch: number
      cx: number
      cz: number
      page: number
      owner: Uint8Array
      writers: Uint8Array[]
    }
  | { kind: 5; worldId: Uint8Array; author: Uint8Array; slot: number }
  | { kind: 6; worldId: Uint8Array; epoch: number; owner: Uint8Array }

function validWriters(writers: Uint8Array[]): boolean {
  if (!writers.length || writers.length > MAX_WRITERS) return false
  for (let i = 1; i < writers.length; i++) {
    let cmp = 0
    for (let j = 0; j < 32; j++) {
      const a = writers[i - 1]![j]!,
        b = writers[i]![j]!
      if (a !== b) {
        cmp = a < b ? -1 : 1
        break
      }
    }
    if (cmp >= 0) return false
  }
  return true
}

export function sortedWriters(keys: Uint8Array[]): Uint8Array[] {
  return [...keys].sort((a, b) => toHex(a).localeCompare(toHex(b)))
}

export function encodeParams(p: Params): Uint8Array {
  const w = new Writer()
  w.bytes(MAGIC).u8(p.kind)
  switch (p.kind) {
    case 1:
      w.bytes(p.worldId).bytes(p.owner)
      break
    case 2:
      w.bytes(p.worldId).u32(p.epoch).bytes(p.owner).bytes(p.configDigest)
      break
    case 3:
      if (p.page > 3 || p.layer > 3 || !validWriters(p.writers))
        throw Error('Invalid terrain params')
      w.bytes(p.worldId)
        .u32(p.epoch)
        .i32(p.cx)
        .i32(p.cz)
        .u16(p.page)
        .u8(p.layer)
        .bytes(p.owner)
        .u8(p.writers.length)
      for (const k of p.writers) w.bytes(k)
      break
    case 4:
      if (!validWriters(p.writers)) throw Error('Invalid entities params')
      w.bytes(p.worldId)
        .u32(p.epoch)
        .i32(p.cx)
        .i32(p.cz)
        .u16(p.page)
        .bytes(p.owner)
        .u8(p.writers.length)
      for (const k of p.writers) w.bytes(k)
      break
    case 5:
      w.bytes(p.worldId).bytes(p.author).u16(p.slot)
      break
    case 6:
      w.bytes(p.worldId).u32(p.epoch).bytes(p.owner)
      break
  }
  return w.finish()
}

export function decodeParams(bytes: Bytes): Params {
  const r = new Reader(bytes)
  const magic = r.take(5)
  if (toHex(magic) !== toHex(MAGIC)) throw Error('Bad params magic')
  const kind = r.u8()
  const world = r.take(32)
  if (kind === 1) {
    const owner = r.take(32)
    r.finish()
    return { kind: 1, worldId: world, owner }
  }
  if (kind === 2) {
    const epoch = r.u32()
    const owner = r.take(32)
    const configDigest = r.take(32)
    r.finish()
    return { kind: 2, worldId: world, epoch, owner, configDigest }
  }
  if (kind === 3 || kind === 4) {
    const epoch = r.u32(),
      cx = r.i32(),
      cz = r.i32(),
      page = r.u16()
    if (kind === 3) {
      const layer = r.u8()
      const owner = r.take(32)
      const count = r.u8()
      if (count < 1 || count > MAX_WRITERS || page > 3 || layer > 3)
        throw Error('Invalid terrain params')
      const writers: Uint8Array[] = []
      for (let i = 0; i < count; i++) writers.push(r.take(32))
      r.finish()
      if (!validWriters(writers)) throw Error('Unsorted writers')
      return { kind: 3, worldId: world, epoch, cx, cz, page, layer, owner, writers }
    }
    const owner = r.take(32)
    const count = r.u8()
    if (count < 1 || count > MAX_WRITERS) throw Error('Invalid entities params')
    const writers: Uint8Array[] = []
    for (let i = 0; i < count; i++) writers.push(r.take(32))
    r.finish()
    if (!validWriters(writers)) throw Error('Unsorted writers')
    return { kind: 4, worldId: world, epoch, cx, cz, page, owner, writers }
  }
  if (kind === 5) {
    const author = r.take(32)
    const slot = r.u16()
    r.finish()
    return { kind: 5, worldId: world, author, slot }
  }
  if (kind === 6) {
    const epoch = r.u32()
    const owner = r.take(32)
    r.finish()
    return { kind: 6, worldId: world, epoch, owner }
  }
  throw Error('Unknown params kind')
}

// ---- Records ----

export interface TerrainRecord {
  worldId: Uint8Array
  epoch: number
  cx: number
  cz: number
  page: number
  layer: number
  cell: number
  value: number
  revision: bigint
  writer: Uint8Array
  sig: Uint8Array
}

export interface EntityRecord {
  worldId: Uint8Array
  epoch: number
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
  state: number
  assetHash: Uint8Array
  revision: bigint
  writer: Uint8Array
  sig: Uint8Array
}

export interface HeadRecord {
  worldId: Uint8Array
  revision: bigint
  epoch: number
  configHash: Uint8Array
  owner: Uint8Array
  sig: Uint8Array
}

export interface ManifestRecord {
  worldId: Uint8Array
  slot: number
  revision: bigint
  root: Uint8Array
  contentHashes: Uint8Array[]
  author: Uint8Array
  sig: Uint8Array
}

export interface EpochConfig {
  worldId: Uint8Array
  epoch: number
  owner: Uint8Array
  seed: Uint8Array
  generatorId: string
  artifactHash: Uint8Array
  bounds: Bounds
  chunkSize: number
  regionSizeChunks: number
  heightUnitDenominator: number
  seaLevel: number
  minHeight: number
  maxHeight: number
  catalogHash: Uint8Array
  terrainCodeHash: Uint8Array
  entitiesCodeHash: Uint8Array
  policyMode: number
  writers: Uint8Array[]
  previousEpoch: number | null
}

export function signingMessage(payload: Bytes): Bytes {
  return bytesConcat([SIGN_PREFIX, payload])
}

export function terrainSignedBytes(r: Omit<TerrainRecord, 'sig'>): Bytes {
  return new Writer()
    .u8(RECORD_VERSION)
    .u8(1)
    .bytes(r.worldId)
    .u32(r.epoch)
    .i32(r.cx)
    .i32(r.cz)
    .u16(r.page)
    .u8(r.layer)
    .u16(r.cell)
    .i32(r.value)
    .u64(r.revision)
    .bytes(r.writer)
    .finish()
}

export function encodeTerrainRecord(r: TerrainRecord): Bytes {
  return bytesConcat([terrainSignedBytes(r), r.sig])
}

export function decodeTerrainRecord(b: Bytes): TerrainRecord {
  if (b.length !== TERRAIN_RECORD_LEN) throw Error('Bad terrain record length')
  const r = new Reader(b)
  if (r.u8() !== RECORD_VERSION || r.u8() !== 1) throw Error('Bad terrain record header')
  const worldId = r.take(32),
    epoch = r.u32(),
    cx = r.i32(),
    cz = r.i32(),
    page = r.u16(),
    layer = r.u8(),
    cell = r.u16(),
    value = r.i32(),
    revision = r.u64(),
    writer = r.take(32),
    sig = r.take(64)
  r.finish()
  return { worldId, epoch, cx, cz, page, layer, cell, value, revision, writer, sig }
}

export function entitySignedBytes(r: Omit<EntityRecord, 'sig'>): Bytes {
  return new Writer()
    .u8(RECORD_VERSION)
    .u8(2)
    .bytes(r.worldId)
    .u32(r.epoch)
    .i32(r.cx)
    .i32(r.cz)
    .u16(r.page)
    .u16(r.slot)
    .u16(r.template)
    .bytes(r.entityId)
    .i32(r.x)
    .i32(r.y)
    .i32(r.z)
    .u16(r.rot)
    .u16(r.scale)
    .u8(r.state)
    .bytes(r.assetHash)
    .u64(r.revision)
    .bytes(r.writer)
    .finish()
}

export function encodeEntityRecord(r: EntityRecord): Bytes {
  return bytesConcat([entitySignedBytes(r), r.sig])
}

export function decodeEntityRecord(b: Bytes): EntityRecord {
  if (b.length !== ENTITY_RECORD_LEN) throw Error('Bad entity record length')
  const r = new Reader(b)
  if (r.u8() !== RECORD_VERSION || r.u8() !== 2) throw Error('Bad entity record header')
  const worldId = r.take(32),
    epoch = r.u32(),
    cx = r.i32(),
    cz = r.i32(),
    page = r.u16(),
    slot = r.u16(),
    template = r.u16(),
    entityId = r.take(16),
    x = r.i32(),
    y = r.i32(),
    z = r.i32(),
    rot = r.u16(),
    scale = r.u16(),
    state = r.u8(),
    assetHash = r.take(32),
    revision = r.u64(),
    writer = r.take(32),
    sig = r.take(64)
  r.finish()
  return {
    worldId,
    epoch,
    cx,
    cz,
    page,
    slot,
    template,
    entityId,
    x,
    y,
    z,
    rot,
    scale,
    state,
    assetHash,
    revision,
    writer,
    sig,
  }
}

export function headSignedBytes(r: Omit<HeadRecord, 'sig'>): Bytes {
  return new Writer()
    .u8(RECORD_VERSION)
    .u8(3)
    .bytes(r.worldId)
    .u64(r.revision)
    .u32(r.epoch)
    .bytes(r.configHash)
    .bytes(r.owner)
    .finish()
}

export function encodeHeadRecord(r: HeadRecord): Bytes {
  return bytesConcat([headSignedBytes(r), r.sig])
}

export function decodeHeadRecord(b: Bytes): HeadRecord {
  if (b.length !== HEAD_RECORD_LEN) throw Error('Bad head record length')
  const r = new Reader(b)
  if (r.u8() !== RECORD_VERSION || r.u8() !== 3) throw Error('Bad head record header')
  const worldId = r.take(32),
    revision = r.u64(),
    epoch = r.u32(),
    configHash = r.take(32),
    owner = r.take(32),
    sig = r.take(64)
  r.finish()
  return { worldId, revision, epoch, configHash, owner, sig }
}

export function encodeEpochPayload(c: EpochConfig): Bytes {
  const gid = new TextEncoder().encode(c.generatorId)
  if (!gid.length || gid.length > 64 || c.writers.length > MAX_WRITERS || !validWriters(c.writers))
    throw Error('Bad epoch config')
  const w = new Writer()
    .u8(RECORD_VERSION)
    .u8(4)
    .bytes(c.worldId)
    .u32(c.epoch)
    .bytes(c.owner)
    .bytes(c.seed)
    .u8(gid.length)
    .bytes(gid)
    .bytes(c.artifactHash)
    .i32(c.bounds.minX)
    .i32(c.bounds.maxX)
    .i32(c.bounds.minZ)
    .i32(c.bounds.maxZ)
    .u16(c.chunkSize)
    .u16(c.regionSizeChunks)
    .u16(c.heightUnitDenominator)
    .i32(c.seaLevel)
    .i32(c.minHeight)
    .i32(c.maxHeight)
    .bytes(c.catalogHash)
    .bytes(c.terrainCodeHash)
    .bytes(c.entitiesCodeHash)
    .u8(c.policyMode)
    .u8(c.writers.length)
  for (const k of c.writers) w.bytes(k)
  if (c.previousEpoch === null) w.u8(0)
  else w.u8(1).u32(c.previousEpoch)
  return w.finish()
}

export function decodeEpochPayload(b: Bytes): EpochConfig {
  const r = new Reader(b)
  if (r.u8() !== RECORD_VERSION || r.u8() !== 4) throw Error('Bad epoch header')
  const worldId = r.take(32),
    epoch = r.u32(),
    owner = r.take(32),
    seed = r.take(16)
  const glen = r.u8()
  if (glen < 1 || glen > 64) throw Error('Bad generator id')
  const generatorId = new TextDecoder().decode(r.take(glen))
  const artifactHash = r.take(32)
  const bounds: Bounds = {
    minX: r.i32(),
    maxX: r.i32(),
    minZ: r.i32(),
    maxZ: r.i32(),
  }
  const chunkSize = r.u16(),
    regionSizeChunks = r.u16(),
    heightUnitDenominator = r.u16()
  const seaLevel = r.i32(),
    minHeight = r.i32(),
    maxHeight = r.i32()
  const catalogHash = r.take(32),
    terrainCodeHash = r.take(32),
    entitiesCodeHash = r.take(32)
  const policyMode = r.u8(),
    count = r.u8()
  if (count > MAX_WRITERS) throw Error('Too many epoch writers')
  const writers: Uint8Array[] = []
  for (let i = 0; i < count; i++) writers.push(r.take(32))
  const flag = r.u8()
  if (flag > 1) throw Error('Bad previousEpoch flag')
  const previousEpoch = flag ? r.u32() : null
  r.finish()
  const cfg: EpochConfig = {
    worldId,
    epoch,
    owner,
    seed,
    generatorId,
    artifactHash,
    bounds,
    chunkSize,
    regionSizeChunks,
    heightUnitDenominator,
    seaLevel,
    minHeight,
    maxHeight,
    catalogHash,
    terrainCodeHash,
    entitiesCodeHash,
    policyMode,
    writers,
    previousEpoch,
  }
  if (toHex(encodeEpochPayload(cfg)) !== toHex(b)) throw Error('Noncanonical epoch config')
  return cfg
}

export function epochDigest(c: EpochConfig): Bytes {
  return hash32(encodeEpochPayload(c))
}

export async function epochState(c: EpochConfig, identity: SigningIdentity): Promise<Bytes> {
  const payload = encodeEpochPayload(c)
  return bytesConcat([payload, await signBytes(identity, signingMessage(payload))])
}

export function manifestSignedBytes(r: Omit<ManifestRecord, 'sig'>): Bytes {
  const w = new Writer()
    .u8(RECORD_VERSION)
    .u8(5)
    .bytes(r.worldId)
    .u16(r.slot)
    .u64(r.revision)
    .bytes(r.root)
    .u16(r.contentHashes.length)
  for (const h of r.contentHashes) w.bytes(h)
  return w.bytes(r.author).finish()
}

export function encodeManifestRecord(r: ManifestRecord): Bytes {
  return bytesConcat([manifestSignedBytes(r), r.sig])
}

export function decodeManifestRecord(b: Bytes): ManifestRecord {
  if (b.length < 174) throw Error('Bad manifest length')
  const r = new Reader(b)
  if (r.u8() !== RECORD_VERSION || r.u8() !== 5) throw Error('Bad manifest header')
  const worldId = r.take(32),
    slot = r.u16(),
    revision = r.u64(),
    root = r.take(32),
    count = r.u16()
  if (count > MAX_MANIFEST_HASHES) throw Error('Too many manifest hashes')
  const contentHashes: Uint8Array[] = []
  for (let i = 0; i < count; i++) contentHashes.push(r.take(32))
  const author = r.take(32),
    sig = r.take(64)
  r.finish()
  return { worldId, slot, revision, root, contentHashes, author, sig }
}

export async function signTerrainRecord(
  r: Omit<TerrainRecord, 'writer' | 'sig'>,
  identity: SigningIdentity,
): Promise<TerrainRecord> {
  const base = { ...r, writer: fromHex(identity.pk) }
  return { ...base, sig: await signBytes(identity, signingMessage(terrainSignedBytes(base))) }
}
export async function signEntityRecord(
  r: Omit<EntityRecord, 'writer' | 'sig'>,
  identity: SigningIdentity,
): Promise<EntityRecord> {
  const base = { ...r, writer: fromHex(identity.pk) }
  return { ...base, sig: await signBytes(identity, signingMessage(entitySignedBytes(base))) }
}
export async function signHeadRecord(
  r: Omit<HeadRecord, 'owner' | 'sig'>,
  identity: SigningIdentity,
): Promise<HeadRecord> {
  const base = { ...r, owner: fromHex(identity.pk) }
  return { ...base, sig: await signBytes(identity, signingMessage(headSignedBytes(base))) }
}
export async function signManifestRecord(
  r: Omit<ManifestRecord, 'author' | 'sig'>,
  identity: SigningIdentity,
): Promise<ManifestRecord> {
  const base = { ...r, author: fromHex(identity.pk) }
  return { ...base, sig: await signBytes(identity, signingMessage(manifestSignedBytes(base))) }
}

// ---- State list / summary ----

export const MAGIC_TERRAIN_ID = toHex(MAGIC_TERRAIN)
export const MAGIC_ENTITY_ID = toHex(MAGIC_ENTITY)
export const MAGIC_SUMMARY_ID = toHex(MAGIC_SUMMARY)

export function encodeRecordList(magic: Bytes, records: Bytes[]): Bytes {
  const w = new Writer().bytes(magic).u16(records.length)
  for (const rec of records) w.bytes(rec)
  return w.finish()
}

export function decodeRecordList(magic: Bytes, bytes: Bytes, maxCount: number): Bytes[] {
  if (!bytes.length) return []
  if (bytes.length < 7 || toHex(bytes.slice(0, 5)) !== toHex(magic))
    throw Error('Bad shard state magic')
  const count = (bytes[5]! << 8) | bytes[6]!
  if (count > maxCount) throw Error('Too many shard records')
  const rest = bytes.length - 7
  if (rest % count !== 0 && count !== 0) throw Error('Bad shard state length')
  const recLen = count ? rest / count : 0
  const out: Bytes[] = []
  for (let i = 0; i < count; i++) out.push(bytes.slice(7 + i * recLen, 7 + (i + 1) * recLen))
  return out
}

export interface Summary {
  root: Bytes
  entries: [number, Uint8Array][]
}

export function encodeSummary(s: Summary): Bytes {
  const w = new Writer().bytes(MAGIC_SUMMARY).bytes(s.root).u16(s.entries.length)
  for (const [k, h] of s.entries) w.u16(k).bytes(h)
  return w.finish()
}

export function decodeSummary(bytes: Bytes): Summary {
  if (bytes.length < 39 || toHex(bytes.slice(0, 5)) !== MAGIC_SUMMARY_ID)
    throw Error('Bad summary magic')
  const root = bytes.slice(5, 37)
  const count = (bytes[37]! << 8) | bytes[38]!
  if (bytes.length !== 39 + count * 34) throw Error('Bad summary length')
  const entries: [number, Uint8Array][] = []
  for (let i = 0; i < count; i++) {
    const base = 39 + i * 34
    entries.push([(bytes[base]! << 8) | bytes[base + 1]!, bytes.slice(base + 2, base + 34)])
  }
  for (let i = 1; i < entries.length; i++)
    if (entries[i - 1]![0] >= entries[i]![0]) throw Error('Summary entries not sorted')
  return { root, entries }
}

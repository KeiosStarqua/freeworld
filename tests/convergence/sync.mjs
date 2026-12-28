// Test-only JS mirror of contracts/legacy-world/src/v2/sync.rs (P03 summaries, deltas, merges).
// Production durable authority remains Rust; framing must stay byte-identical
// to the Rust implementation documented in protocols/world/v2/specification.md P03 section.
import crypto from 'node:crypto'
import { profileId, sha256Hex } from '../v2/codec.mjs'

export const SYNC_FORMAT_VERSION = 1
export const STATE_FORMAT_VERSION = 1
export const BUCKET_COUNT = 64
export const MAX_SUMMARY_BYTES = 3072
export const MAX_DELTA_BYTES = 64 * 1024 * 1024
export const MAX_DELTA_PACKETS = 1_000_000
export const FINGERPRINT_BYTES = 16
export const SUMMARY_MODE_FINGERPRINT = 1
export const SUMMARY_MODE_BUCKET = 2
export const DELTA_MODE_FULL = 1
export const DELTA_MODE_FINGERPRINT = 2
export const DELTA_MODE_BUCKET = 3

export class SyncError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

function sha256Buf(value) {
  return crypto.createHash('sha256').update(value).digest()
}

function u32be(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n >>> 0, 0)
  return b
}

function profileRaw(profile) {
  let id
  try {
    id = profileId(profile)
  } catch {
    throw new SyncError('BAD_PROFILE')
  }
  return Buffer.from(id, 'hex')
}

function profileIdString(profile) {
  try {
    return profileId(profile)
  } catch {
    throw new SyncError('BAD_PROFILE')
  }
}

function hex32(s) {
  if (typeof s !== 'string' || !/^[0-9a-f]{64}$/.test(s)) throw new SyncError('BAD_HEX')
  return Buffer.from(s, 'hex')
}

export function packetDigest(packet) {
  const m = Buffer.from(packet.m, 'utf8')
  const s = Buffer.from(packet.s, 'utf8')
  return sha256Buf(Buffer.concat([
    Buffer.from('freeworld-packet-digest/v2\0', 'utf8'),
    u32be(m.length), m, u32be(s.length), s,
  ]))
}

export function normalizePackets(packets) {
  const map = new Map()
  for (const packet of packets) {
    if (!packet || typeof packet.m !== 'string' || typeof packet.s !== 'string') {
      throw new SyncError('INVALID_PACKET')
    }
    const id = sha256Hex(packet.m)
    const existing = map.get(id)
    if (!existing || packet.s < existing.s) {
      map.set(id, { m: packet.m, s: packet.s })
    }
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, packet]) => ({ id, packet }))
}

export function durableRoot(profile, packets) {
  const prof = profileRaw(profile)
  const entries = normalizePackets(packets)
  const parts = [Buffer.from('freeworld-durable-root/v2\0', 'utf8'), prof, u32be(entries.length)]
  for (const { id, packet } of entries) {
    parts.push(Buffer.from(id, 'ascii'), packetDigest(packet))
  }
  return sha256Buf(Buffer.concat(parts)).toString('hex')
}

export function bucketOfId(id) {
  if (!/^[0-9a-f]{64}$/.test(id)) throw new SyncError('BAD_HEX')
  return parseInt(id.slice(0, 2), 16) >> 2
}

function bucketDigest(profile, bucket, entries) {
  const prof = profileRaw(profile)
  const parts = [
    Buffer.from('freeworld-bucket/v2\0', 'utf8'),
    prof,
    Buffer.from([bucket]),
    u32be(entries.length),
  ]
  for (const { id, packet } of entries) {
    parts.push(Buffer.from(id, 'ascii'), packetDigest(packet))
  }
  return sha256Buf(Buffer.concat(parts))
}

function bucketCommits(profile, entries) {
  const buckets = new Map()
  for (const entry of entries) {
    const bucket = bucketOfId(entry.id)
    if (!buckets.has(bucket)) buckets.set(bucket, [])
    buckets.get(bucket).push(entry)
  }
  const out = new Map()
  for (const bucket of [...buckets.keys()].sort((a, b) => a - b)) {
    const members = buckets.get(bucket)
    out.set(bucket, { count: members.length, digest: bucketDigest(profile, bucket, members) })
  }
  return out
}

function encodeFingerprintBody(entries) {
  const fingerprints = entries
    .map(({ packet }) => packetDigest(packet).subarray(0, FINGERPRINT_BYTES))
    .sort(Buffer.compare)
  const parts = [u32be(fingerprints.length)]
  for (const fp of fingerprints) parts.push(fp)
  return Buffer.concat(parts)
}

function encodeBucketBody(profile, entries) {
  const commits = bucketCommits(profile, entries)
  const keys = [...commits.keys()].sort((a, b) => a - b)
  if (keys.length > BUCKET_COUNT) throw new SyncError('INVALID_FRAMING')
  const parts = [Buffer.from([keys.length])]
  for (const bucket of keys) {
    const commit = commits.get(bucket)
    parts.push(Buffer.from([bucket]), u32be(commit.count), Buffer.from(commit.digest))
  }
  return Buffer.concat(parts)
}

function summaryHeader(profile, mode, rootHex) {
  return Buffer.concat([
    Buffer.from([SYNC_FORMAT_VERSION]),
    profileRaw(profile),
    Buffer.from([mode]),
    hex32(rootHex),
  ])
}

export function encodeSummary(profile, packets) {
  const entries = normalizePackets(packets)
  const rootHex = durableRoot(profile, packets)
  const fpBody = encodeFingerprintBody(entries)
  const bucketBody = encodeBucketBody(profile, entries)
  const fpFrame = Buffer.concat([summaryHeader(profile, SUMMARY_MODE_FINGERPRINT, rootHex), fpBody])
  const bucketFrame = Buffer.concat([summaryHeader(profile, SUMMARY_MODE_BUCKET, rootHex), bucketBody])
  const chosen = fpFrame.length < bucketFrame.length ? fpFrame : bucketFrame
  if (chosen.length > MAX_SUMMARY_BYTES) throw new SyncError('TOO_LARGE')
  return chosen
}

export function decodeSummary(bytes) {
  const b = Buffer.from(bytes)
  if (b.length > MAX_SUMMARY_BYTES) throw new SyncError('TOO_LARGE')
  if (b.length < 66) throw new SyncError('TRUNCATED')
  if (b[0] !== SYNC_FORMAT_VERSION) throw new SyncError('BAD_VERSION')
  const profileHex = b.subarray(1, 33).toString('hex')
  const mode = b[33]
  const root = b.subarray(34, 66).toString('hex')
  if (mode === SUMMARY_MODE_FINGERPRINT) {
    if (b.length < 70) throw new SyncError('TRUNCATED')
    const count = b.readUInt32BE(66)
    if (b.length !== 70 + count * FINGERPRINT_BYTES) throw new SyncError('INVALID_FRAMING')
    const fingerprints = []
    for (let i = 0; i < count; i++) {
      const off = 70 + i * FINGERPRINT_BYTES
      fingerprints.push(b.subarray(off, off + FINGERPRINT_BYTES))
    }
    for (let i = 1; i < fingerprints.length; i++) {
      if (Buffer.compare(fingerprints[i - 1], fingerprints[i]) > 0) {
        throw new SyncError('INVALID_FRAMING')
      }
    }
    return {
      profile_id: profileHex, root, mode: 'fingerprint',
      fingerprints: fingerprints.map((fp) => fp.toString('hex')),
    }
  }
  if (mode === SUMMARY_MODE_BUCKET) {
    if (b.length < 67) throw new SyncError('TRUNCATED')
    const bucketCount = b[66]
    if (bucketCount > BUCKET_COUNT) throw new SyncError('INVALID_FRAMING')
    if (b.length !== 67 + bucketCount * 37) throw new SyncError('INVALID_FRAMING')
    const buckets = new Map()
    let prev = -1
    for (let i = 0; i < bucketCount; i++) {
      const off = 67 + i * 37
      const bucket = b[off]
      const count = b.readUInt32BE(off + 1)
      const digest = b.subarray(off + 5, off + 37).toString('hex')
      if (bucket >= BUCKET_COUNT || bucket <= prev || count === 0) {
        throw new SyncError('INVALID_FRAMING')
      }
      prev = bucket
      buckets.set(bucket, { count, digest })
    }
    return { profile_id: profileHex, root, mode: 'bucket', buckets }
  }
  throw new SyncError('BAD_MODE')
}

export function encodeDelta(profile, mode, packets) {
  const entries = normalizePackets(packets)
  if (entries.length === 0) return Buffer.alloc(0)
  if (![DELTA_MODE_FULL, DELTA_MODE_FINGERPRINT, DELTA_MODE_BUCKET].includes(mode)) {
    throw new SyncError('BAD_MODE')
  }
  if (entries.length > MAX_DELTA_PACKETS) throw new SyncError('TOO_LARGE')
  const parts = [
    Buffer.from([SYNC_FORMAT_VERSION]),
    profileRaw(profile),
    Buffer.from([mode]),
    u32be(entries.length),
  ]
  for (const { packet } of entries) {
    const m = Buffer.from(packet.m, 'utf8')
    const s = Buffer.from(packet.s, 'utf8')
    parts.push(u32be(m.length), m, u32be(s.length), s)
  }
  const frame = Buffer.concat(parts)
  if (frame.length > MAX_DELTA_BYTES) throw new SyncError('TOO_LARGE')
  return frame
}

export function decodeDelta(bytes) {
  const b = Buffer.from(bytes)
  if (b.length === 0) return null
  if (b.length > MAX_DELTA_BYTES) throw new SyncError('TOO_LARGE')
  if (b.length < 38) throw new SyncError('TRUNCATED')
  if (b[0] !== SYNC_FORMAT_VERSION) throw new SyncError('BAD_VERSION')
  const profileHex = b.subarray(1, 33).toString('hex')
  const mode = b[33]
  if (![DELTA_MODE_FULL, DELTA_MODE_FINGERPRINT, DELTA_MODE_BUCKET].includes(mode)) {
    throw new SyncError('BAD_MODE')
  }
  const count = b.readUInt32BE(34)
  if (count > MAX_DELTA_PACKETS) throw new SyncError('TOO_LARGE')
  let off = 38
  const packets = []
  for (let i = 0; i < count; i++) {
    if (off + 4 > b.length) throw new SyncError('TRUNCATED')
    const mLen = b.readUInt32BE(off)
    off += 4
    if (mLen > 2048 || off + mLen > b.length) throw new SyncError('INVALID_FRAMING')
    const m = b.subarray(off, off + mLen).toString('utf8')
    off += mLen
    if (off + 4 > b.length) throw new SyncError('TRUNCATED')
    const sLen = b.readUInt32BE(off)
    off += 4
    if (sLen > 128 || off + sLen > b.length) throw new SyncError('INVALID_FRAMING')
    const s = b.subarray(off, off + sLen).toString('utf8')
    off += sLen
    packets.push({ m, s })
  }
  if (off !== b.length) throw new SyncError('TRAILING_BYTES')
  return { profile_id: profileHex, mode, packets }
}

export function deltaPackets(profile, bytes) {
  const frame = decodeDelta(bytes)
  if (!frame) return []
  if (frame.profile_id !== profileIdString(profile)) throw new SyncError('BAD_PROFILE_ID')
  return frame.packets
}

function fullDelta(profile, entries) {
  return encodeDelta(profile, DELTA_MODE_FULL, entries.map(({ packet }) => packet))
}

export function computeDelta(profile, localPackets, peerSummaryBytes) {
  const entries = normalizePackets(localPackets)
  let summary = null
  try {
    if (peerSummaryBytes && peerSummaryBytes.length > 0) summary = decodeSummary(peerSummaryBytes)
  } catch {
    summary = null
  }
  if (!summary || summary.profile_id !== profileIdString(profile)) {
    return fullDelta(profile, entries)
  }
  const localRoot = durableRoot(profile, localPackets)
  if (summary.root === localRoot) return Buffer.alloc(0)
  const emptyBody = summary.mode === 'fingerprint'
    ? summary.fingerprints.length === 0
    : summary.buckets.size === 0
  if (emptyBody) return fullDelta(profile, entries)
  let selected
  if (summary.mode === 'fingerprint') {
    const known = new Set(summary.fingerprints)
    selected = entries.filter(({ packet }) => (
      !known.has(packetDigest(packet).subarray(0, FINGERPRINT_BYTES).toString('hex'))
    ))
    if (selected.length === 0) return Buffer.alloc(0)
    return encodeDelta(profile, DELTA_MODE_FINGERPRINT, selected.map(({ packet }) => packet))
  }
  const local = bucketCommits(profile, entries)
  const differing = new Set()
  for (const [bucket, commit] of local) {
    const peer = summary.buckets.get(bucket)
    if (!peer || peer.count !== commit.count ||
        peer.digest !== Buffer.from(commit.digest).toString('hex')) {
      differing.add(bucket)
    }
  }
  selected = entries.filter(({ id }) => differing.has(bucketOfId(id)))
  if (selected.length === 0) return Buffer.alloc(0)
  return encodeDelta(profile, DELTA_MODE_BUCKET, selected.map(({ packet }) => packet))
}

export function mergePacketSets(a, b) {
  return normalizePackets([...a, ...b]).map(({ packet }) => packet)
}

export function applySyncUpdate(current, update) {
  let out = [...current]
  if (update.kind === 'full') {
    out = mergePacketSets(out, update.packets)
  } else if (update.kind === 'delta') {
    out = mergePacketSets(out, update.packets)
  } else if (update.kind === 'state_and_delta') {
    out = mergePacketSets(out, update.state)
    out = mergePacketSets(out, update.delta)
  } else {
    throw new SyncError('BAD_UPDATE')
  }
  return out
}

export function encodeContractState(profile, packets) {
  const entries = normalizePackets(packets)
  const parts = [
    Buffer.from([STATE_FORMAT_VERSION]),
    profileRaw(profile),
    u32be(entries.length),
  ]
  for (const { packet } of entries) {
    const m = Buffer.from(packet.m, 'utf8')
    const s = Buffer.from(packet.s, 'utf8')
    parts.push(u32be(m.length), m, u32be(s.length), s)
  }
  const frame = Buffer.concat(parts)
  if (frame.length > MAX_DELTA_BYTES) throw new SyncError('TOO_LARGE')
  return frame
}

export function decodeContractState(profile, bytes) {
  const b = Buffer.from(bytes)
  if (b.length > MAX_DELTA_BYTES) throw new SyncError('TOO_LARGE')
  if (b.length < 37) throw new SyncError('TRUNCATED')
  if (b[0] !== STATE_FORMAT_VERSION) throw new SyncError('BAD_VERSION')
  if (b.subarray(1, 33).toString('hex') !== profileIdString(profile)) {
    throw new SyncError('BAD_PROFILE_ID')
  }
  const count = b.readUInt32BE(33)
  if (count > MAX_DELTA_PACKETS) throw new SyncError('TOO_LARGE')
  let off = 37
  const packets = []
  for (let i = 0; i < count; i++) {
    if (off + 4 > b.length) throw new SyncError('TRUNCATED')
    const mLen = b.readUInt32BE(off)
    off += 4
    if (mLen > 2048 || off + mLen > b.length) throw new SyncError('INVALID_FRAMING')
    const m = b.subarray(off, off + mLen).toString('utf8')
    off += mLen
    if (off + 4 > b.length) throw new SyncError('TRUNCATED')
    const sLen = b.readUInt32BE(off)
    off += 4
    if (sLen > 128 || off + sLen > b.length) throw new SyncError('INVALID_FRAMING')
    const s = b.subarray(off, off + sLen).toString('utf8')
    off += sLen
    packets.push({ m, s })
  }
  if (off !== b.length) throw new SyncError('TRAILING_BYTES')
  return packets
}

export function contractSummarizeState(profile, stateBytes) {
  return encodeSummary(profile, decodeContractState(profile, stateBytes))
}

export function contractGetStateDelta(profile, stateBytes, summaryBytes) {
  return computeDelta(profile, decodeContractState(profile, stateBytes), summaryBytes)
}

export function contractApplyUpdate(profile, stateBytes, updates) {
  let packets = decodeContractState(profile, stateBytes)
  for (const update of updates) packets = applySyncUpdate(packets, update)
  return encodeContractState(profile, packets)
}

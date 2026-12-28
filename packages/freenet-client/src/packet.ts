// Packet envelope helpers shared by durable sync and presence.
// v1 IDs are the first 16 SHA-256 bytes (32 lowercase hex) of the signed `m`;
// v2 IDs are the full 32 bytes (64 lowercase hex). Both are computed over the
// exact UTF-8 signed bytes, never over the signature.
import type {
  PacketBody,
  PacketId,
  SignedPacket,
} from '../../protocol-types/src/index.ts'

const enc = new TextEncoder()

export const V1_ID_LEN = 32
export const V2_ID_LEN = 64
export const SIGNATURE_LEN = 128

export function toBytes(value: string | Uint8Array | ArrayBufferLike | ArrayLike<number>): Uint8Array<ArrayBuffer> {
  if (typeof value === 'string') return enc.encode(value) as Uint8Array<ArrayBuffer>
  if (value instanceof Uint8Array) return value as Uint8Array<ArrayBuffer>
  return new Uint8Array(value as ArrayBuffer)
}

export function bytesToHex(bytes: ArrayLike<number> & Iterable<number>): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function sha256Hex(bytes: Parameters<typeof toBytes>[0]): Promise<string> {
  const input = toBytes(bytes)
  const digest = await crypto.subtle.digest('SHA-256', input)
  return bytesToHex(new Uint8Array(digest))
}

export async function sha256BytesPrefix(
  bytes: Parameters<typeof toBytes>[0],
  byteCount: number,
): Promise<string> {
  const input = toBytes(bytes)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input))
  return bytesToHex(digest.subarray(0, byteCount))
}

export function parseBody(packet: SignedPacket): PacketBody {
  if (!packet || typeof packet.m !== 'string' || typeof packet.s !== 'string') {
    throw Error('INVALID_ENVELOPE')
  }
  if (!/^[0-9a-f]{128}$/.test(packet.s)) throw Error('INVALID_SIGNATURE')
  let body
  try {
    body = JSON.parse(packet.m)
  } catch {
    throw Error('BAD_BODY')
  }
  if (!Array.isArray(body)) throw Error('BAD_BODY')
  return body
}

// v2 body: [2, domain, author, seq, prevAuthor, basis, realm, actionTag, args]
// v1 body: [domain, author, realm, parent, action]
export function packetVersion(packet: SignedPacket): 1 | 2 {
  const body = parseBody(packet)
  if (body.length === 9 && body[0] === 2) return 2
  if (body.length === 5 && typeof body[0] === 'string') return 1
  throw Error('BAD_BODY')
}

export function isDurablePacket(packet: SignedPacket): boolean {
  const version = packetVersion(packet)
  const body = parseBody(packet)
  if (version === 2) return typeof body[7] === 'string' && body[7] !== 'presence'
  const action = body[4]
  return !(action && typeof action === 'object' && Object.hasOwn(action, 'Here'))
}

export function packetAuthor(packet: SignedPacket): string {
  const body = parseBody(packet)
  return (packetVersion(packet) === 2 ? body[2] : body[1]) as string
}

export function packetSeq(packet: SignedPacket): number | null {
  const body = parseBody(packet)
  if (packetVersion(packet) !== 2) return null
  return Number(body[3])
}

export async function authenticatedId(packet: SignedPacket): Promise<PacketId> {
  const version = packetVersion(packet)
  const bytes = enc.encode(packet.m)
  if (version === 2) return sha256Hex(bytes)
  return sha256BytesPrefix(bytes, 16)
}

export function comparePacketIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function envelopeBytes(packet: SignedPacket): number {
  return enc.encode(JSON.stringify({ m: packet.m, s: packet.s })).length
}

export function isTerminalInputError(code: unknown): boolean {
  return new Set([
    'TOO_LARGE',
    'BAD_BODY',
    'BAD_PROFILE',
    'BAD_PROFILE_ID',
    'BAD_DOMAIN',
    'BAD_AUTHOR',
    'BAD_SEQ',
    'BAD_PREV_AUTHOR',
    'BAD_BASIS',
    'BAD_REALM',
    'BAD_ACTION',
    'BAD_ARGS',
    'BAD_SIGNATURE',
    'BAD_VERSION',
    'BAD_MODE',
    'NON_CANONICAL',
    'INVALID_ENVELOPE',
    'INVALID_SIGNATURE',
    'INVALID_PACKET',
    'TRUNCATED',
    'INVALID_FRAMING',
    'TRAILING_BYTES',
  ]).has(code as string)
}

// Separate generated contexts exist for presence; this helper keeps v1 saves
// working without reinterpreting old durable packets.
export function presenceContext(profileOrDomain: unknown): string {
  const value = String(profileOrDomain)
  return /^[0-9a-f]{64}$/.test(value)
    ? 'freeworld/v2/presence/' + value
    : 'freeworld/presence/' + value
}

import { blake3 } from '@noble/hashes/blake3.js'
import { bytesConcat, toHex } from './codec.ts'
import type { Bytes } from './codec.ts'
import { fromHex } from './crypto.ts'
import type { Params } from './protocol.ts'

function lengthPart(p: Bytes): Bytes {
  const len = new Uint8Array(4)
  len[0] = (p.length >>> 24) & 0xff
  len[1] = (p.length >>> 16) & 0xff
  len[2] = (p.length >>> 8) & 0xff
  len[3] = p.length & 0xff
  return bytesConcat([len, p])
}

export function hashDomain(domain: string, parts: Bytes[]): Bytes {
  const enc = new TextEncoder().encode(domain)
  return blake3(bytesConcat([enc, new Uint8Array([0]), ...parts.map(lengthPart)]))
}

export function worldId(creatorPk: Bytes | string, nonce: Bytes | string): Bytes {
  const pk = typeof creatorPk === 'string' ? fromHex(creatorPk) : creatorPk
  const n = typeof nonce === 'string' ? fromHex(nonce) : nonce
  return hashDomain('freeworld/world-storage/1/world-id', [pk, n])
}

/** Freenet contract ID derivation from exact code hash and encoded parameters. */
export function contractKey(
  codeHash: Bytes,
  params: Bytes,
): { instance: Bytes; codeHash: Bytes; id: string } {
  const instance = blake3(bytesConcat([codeHash, params]))
  return { instance, codeHash, id: toHex(instance) }
}

export function codeHash(wasm: Bytes): Bytes {
  return blake3(wasm)
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

export function base58Encode(bytes: Uint8Array): string {
  let zeros = 0
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++
  let n = 0n
  for (const b of bytes) n = (n << 8n) | BigInt(b)
  let out = ''
  while (n > 0n) {
    out = BASE58_ALPHABET[Number(n % 58n)]! + out
    n /= 58n
  }
  return '1'.repeat(zeros) + out
}

/** Freenet contract ID string (base58) for exact code hash and encoded params. */
export function contractKeyBase58(codeHash: Bytes, params: Bytes): string {
  return base58Encode(blake3(bytesConcat([codeHash, params])))
}

export function gameDomain(worldId: Uint8Array | string, epoch: number): string {
  const id = typeof worldId === 'string' ? fromHex(worldId) : worldId
  return `freeworld/v1/ws1-${toHex(id).slice(0, 16)}-e${epoch}`
}

/** Experimental solo `strata-terrace-1` profile domain (never a shared ws1 contract). */
export function terraceGameDomain(worldId: Uint8Array | string, epoch: number): string {
  const id = typeof worldId === 'string' ? fromHex(worldId) : worldId
  return `freeworld/v1/wst-${toHex(id).slice(0, 16)}-e${epoch}`
}

export const STRATA_TERRACE_PROFILE = 'strata-terrace-1' as const

export function gameParams(worldId: Uint8Array, epoch: number, owner: Uint8Array): Params {
  return { kind: 6, worldId, epoch, owner }
}

// Flip to true to re-enable private per-identity worlds instead of the shared default world.
export const IDENTITY_WORLDS_ENABLED = false

// Epoch 4 is the survival/combat rules profile (bandage/hide/water items, rest HP recovery, signed position reach checks, combat derived from shared survival and gear, per-site reward limit, milestone yield/effort effects, combat XP); epochs 1-3 stay read-only (ADR 0015, ADR 0017, ADR 0018).
const DEFAULT_WORLD_EPOCH = 4

// Pinned default seed: origin (0, 0) is a grassy forest with nearby trees so new
// travelers spawn on land instead of open ocean. Keep worldId/owner/nonce fixed.
const DEFAULT_SEED_HEX = 'd56b7daf01ec5e1b588878362a2cc47c'

// Frozen shared-world constants: changing these domains forks the shared world once published.
export function defaultWorld(): {
  worldId: Uint8Array
  epoch: number
  seed: Uint8Array
  owner: Uint8Array
} {
  const owner = hashDomain('freeworld/world-storage/1/default-owner', [])
  const nonce = hashDomain('freeworld/world-storage/1/default-nonce', [])
  const seed = fromHex(DEFAULT_SEED_HEX)
  return { worldId: worldId(owner, nonce), epoch: DEFAULT_WORLD_EPOCH, seed, owner }
}

/** Same fixed geography/seed as the default world, quantized by the experimental terrace profile in solo mode. */
export function terraceWorld(): {
  worldId: Uint8Array
  epoch: number
  seed: Uint8Array
  owner: Uint8Array
  terrainProfile: typeof STRATA_TERRACE_PROFILE
} {
  return { ...defaultWorld(), terrainProfile: STRATA_TERRACE_PROFILE }
}

export function resolveWorld(identityPk: Uint8Array | string): {
  worldId: Uint8Array
  epoch: number
  seed: Uint8Array
  owner: Uint8Array
} {
  return IDENTITY_WORLDS_ENABLED ? deriveWorldForIdentity(identityPk) : defaultWorld()
}

export function deriveWorldForIdentity(identityPk: Uint8Array | string): {
  worldId: Uint8Array
  epoch: number
  seed: Uint8Array
  owner: Uint8Array
} {
  const pk = typeof identityPk === 'string' ? fromHex(identityPk) : identityPk
  const seed = hashDomain('freeworld/world-storage/1/ui-seed', [pk]).slice(0, 16)
  const nonce = hashDomain('freeworld/world-storage/1/ui-nonce', [pk])
  return { worldId: worldId(pk, nonce), epoch: DEFAULT_WORLD_EPOCH, seed, owner: pk }
}

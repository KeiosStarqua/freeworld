import { blake3 } from '@noble/hashes/blake3.js'
import { bytesConcat, toHex } from './codec.ts'
import type { Bytes } from './codec.ts'
import { fromHex } from './crypto.ts'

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

import type { PacketId } from './ids.ts'

/** Signed envelope `{m,s}`: canonical body string and hex Ed25519 signature. */
export interface SignedPacket {
  /** Exact canonical UTF-8 body that was signed. */
  m: string
  /** 128 lowercase hex signature over the bytes of `m`. */
  s: string
}

/** A packet annotated with its authenticated ID by the transport. */
export interface IdentifiedPacket extends SignedPacket {
  id: PacketId
}

/** Packet bodies are fixed-order JSON arrays. */
export type PacketBody = unknown[]

/** Minimal identity used for signing: hex public key plus Ed25519 private CryptoKey. */
export interface SigningIdentity {
  pk: string
  key: CryptoKey
}

/** Where a batch of packets came from inside the durable transport client. */
export type PacketSource = 'bootstrap' | 'notification' | 'get'

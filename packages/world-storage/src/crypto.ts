import { type Bytes, fromHex, toHex } from './codec.ts'

export type Hex = string

export { fromHex, toHex }

export interface SigningIdentity {
  /** Lowercase hex 32-byte Ed25519 public key. */
  pk: string
  /** WebCrypto Ed25519 private key. */
  key: CryptoKey
}

export async function newIdentity(): Promise<SigningIdentity> {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  return {
    pk: toHex(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    key: pair.privateKey,
  }
}

export async function signBytes(identity: SigningIdentity, message: Bytes): Promise<Bytes> {
  return new Uint8Array(
    await crypto.subtle.sign({ name: 'Ed25519' }, identity.key, message as unknown as BufferSource),
  )
}

export async function verifyBytes(
  pkHex: string,
  message: Bytes,
  signature: Bytes,
): Promise<boolean> {
  if (pkHex.length !== 64 || signature.length !== 64) return false
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      fromHex(pkHex) as unknown as BufferSource,
      { name: 'Ed25519' },
      false,
      ['verify'],
    )
    return await crypto.subtle.verify(
      { name: 'Ed25519' },
      key,
      signature as unknown as BufferSource,
      message as unknown as BufferSource,
    )
  } catch {
    return false
  }
}

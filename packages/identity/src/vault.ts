// Encrypted traveler identity vault for Freenet website sessions. The random
// 43-char vault token is a capability: it deterministically derives the vault's
// Ed25519 signing key + public owner address and an AES-256-GCM key. Tokens and
// private keys are never logged. Contract transport lives in @freeworld/freenet-client.
import type { SigningIdentity } from '../../protocol-types/src/index.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const VAULT_SALT = encoder.encode('freeworld-vault-1')
const VAULT_AAD_PREFIX = 'freeworld/vault/v1/'
const PARAMS_PREFIX = 'freeworld/vault/v1/'
const PKCS8_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
])
const PK_HEX = /^[0-9a-f]{64}$/
const SIG_HEX = /^[0-9a-f]{128}$/
const B64U = /^[A-Za-z0-9_-]+$/
const MAX_REV = 9_007_199_254_740_991

export const VAULT_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export interface VaultKeys {
  token: string
  ownerPk: string
  signKey: CryptoKey
  verifyKey: CryptoKey
  aesKey: CryptoKey
}

export interface VaultStateRecord {
  v: 1
  rev: number
  box: string
  sig: string
}

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

const fromHex = (hex: string): Uint8Array<ArrayBuffer> => {
  if (!/^[0-9a-f]+$/.test(hex) || hex.length % 2) throw Error('Invalid identity vault encoding')
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

const b64u = (bytes: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192)
    s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

const fromB64u = (s: string): Uint8Array<ArrayBuffer> => {
  if (!B64U.test(s)) throw Error('Invalid identity vault encoding')
  const padded = s.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (s.length % 4)) % 4)
  const binary = atob(padded)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

export function newVaultToken(): string {
  return b64u(crypto.getRandomValues(new Uint8Array(32)))
}

export function validVaultToken(token: unknown): token is string {
  return typeof token === 'string' && VAULT_TOKEN_RE.test(token)
}

export function tokenFromHash(hash: unknown): string | null {
  if (typeof hash !== 'string') return null
  const match = /^#vault=k\.([A-Za-z0-9_-]{43})$/.exec(hash)
  return match ? match[1] : null
}

export function hashForToken(token: unknown): string {
  if (!validVaultToken(token)) throw Error('Invalid identity vault key.')
  return '#vault=k.' + token
}

export function vaultParams(ownerPk: unknown): string {
  if (typeof ownerPk !== 'string' || !PK_HEX.test(ownerPk))
    throw Error('Invalid identity vault owner.')
  return PARAMS_PREFIX + ownerPk
}

export function vaultStateMessage(rev: unknown, box: unknown): string {
  if (!Number.isSafeInteger(rev) || (rev as number) < 1 || (rev as number) > MAX_REV)
    throw Error('Invalid identity vault revision.')
  if (typeof box !== 'string' || !B64U.test(box) || box.length > 12_000)
    throw Error('Invalid identity vault payload.')
  return `freeworld/vault/v1\n${rev}\n${box}`
}

export async function deriveVaultKeys(token: unknown): Promise<VaultKeys> {
  if (!validVaultToken(token)) throw Error('Invalid identity vault key.')
  const material = await crypto.subtle.importKey('raw', encoder.encode(token), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: VAULT_SALT, iterations: 600000, hash: 'SHA-256' },
      material,
      512,
    ),
  )
  const seed = bits.subarray(0, 32)
  const keyBytes = new Uint8Array(bits.subarray(32, 64))
  const der = new Uint8Array(48)
  der.set(PKCS8_PREFIX)
  der.set(seed, PKCS8_PREFIX.length)
  const signKey = await crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, true, ['sign'])
  const jwk = await crypto.subtle.exportKey('jwk', signKey)
  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string')
    throw Error('Invalid identity vault key.')
  const rawX = fromB64u(jwk.x)
  if (rawX.length !== 32) throw Error('Invalid identity vault key.')
  const verifyKey = await crypto.subtle.importKey('raw', rawX, { name: 'Ed25519' }, false, [
    'verify',
  ])
  const aesKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ])
  return { token, ownerPk: toHex(rawX), signKey, verifyKey, aesKey }
}

function aad(keys: VaultKeys): Uint8Array<ArrayBuffer> {
  return encoder.encode(VAULT_AAD_PREFIX + keys.ownerPk)
}

export async function sealIdentity(
  keys: VaultKeys,
  identity: Pick<SigningIdentity, 'pk' | 'key'>,
): Promise<string> {
  if (!identity || typeof identity.pk !== 'string' || !PK_HEX.test(identity.pk))
    throw Error('Invalid traveler identity.')
  const jwk = await crypto.subtle.exportKey('jwk', identity.key)
  if (
    !jwk ||
    jwk.kty !== 'OKP' ||
    jwk.crv !== 'Ed25519' ||
    typeof jwk.x !== 'string' ||
    typeof jwk.d !== 'string' ||
    toHex(fromB64u(jwk.x)) !== identity.pk
  )
    throw Error('Traveler identity cannot be saved.')
  const plain = encoder.encode(JSON.stringify({ v: 1, pk: identity.pk, jwk }))
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce, additionalData: aad(keys) },
      keys.aesKey,
      plain,
    ),
  )
  const out = new Uint8Array(nonce.length + ciphertext.length)
  out.set(nonce)
  out.set(ciphertext, nonce.length)
  return b64u(out)
}

export async function openSealedIdentity(keys: VaultKeys, box: unknown): Promise<SigningIdentity> {
  if (typeof box !== 'string' || !B64U.test(box)) throw Error('Invalid identity vault payload.')
  const raw = fromB64u(box)
  if (raw.length < 12 + 16) throw Error('Invalid identity vault payload.')
  let plain: ArrayBuffer
  try {
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: aad(keys) },
      keys.aesKey,
      raw.subarray(12),
    )
  } catch {
    throw Error('Wrong identity vault key or corrupted vault.')
  }
  let data: unknown
  try {
    data = JSON.parse(decoder.decode(plain))
  } catch {
    throw Error('Corrupted identity vault.')
  }
  const record = data as { v?: unknown; pk?: unknown; jwk?: Record<string, unknown> } | null
  const jwk = record?.jwk
  if (
    !record ||
    record.v !== 1 ||
    typeof record.pk !== 'string' ||
    !PK_HEX.test(record.pk) ||
    !jwk ||
    jwk.kty !== 'OKP' ||
    jwk.crv !== 'Ed25519' ||
    typeof jwk.x !== 'string' ||
    typeof jwk.d !== 'string' ||
    toHex(fromB64u(jwk.x)) !== record.pk
  )
    throw Error('Invalid identity vault.')
  let key: CryptoKey
  try {
    key = await crypto.subtle.importKey('jwk', jwk, { name: 'Ed25519' }, true, ['sign'])
  } catch {
    throw Error('Invalid identity vault key.')
  }
  return { pk: record.pk, key }
}

export async function signVaultState(keys: VaultKeys, rev: unknown, box: unknown): Promise<string> {
  const message = vaultStateMessage(rev, box)
  const sig = new Uint8Array(
    await crypto.subtle.sign('Ed25519', keys.signKey, encoder.encode(message)),
  )
  return toHex(sig)
}

export function parseVaultState(text: unknown): VaultStateRecord {
  if (typeof text !== 'string' || text.length === 0 || text.length > 16_384)
    throw Error('Invalid identity vault state.')
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw Error('Invalid identity vault state.')
  }
  const record = parsed as Partial<VaultStateRecord> | null
  if (
    !record ||
    record.v !== 1 ||
    !Number.isSafeInteger(record.rev) ||
    (record.rev as number) < 1 ||
    (record.rev as number) > MAX_REV ||
    typeof record.box !== 'string' ||
    typeof record.sig !== 'string' ||
    !SIG_HEX.test(record.sig)
  )
    throw Error('Invalid identity vault state.')
  vaultStateMessage(record.rev, record.box)
  return { v: 1, rev: record.rev as number, box: record.box, sig: record.sig }
}

export async function verifyVaultState(keys: VaultKeys, state: VaultStateRecord): Promise<boolean> {
  try {
    const sig = fromHex(state.sig)
    if (sig.length !== 64) return false
    return await crypto.subtle.verify(
      'Ed25519',
      keys.verifyKey,
      sig,
      encoder.encode(vaultStateMessage(state.rev, state.box)),
    )
  } catch {
    return false
  }
}

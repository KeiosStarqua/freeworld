// Private, password-protected identity files. These never enter the public map.
// v1 format compatibility: PBKDF2-SHA-256 (600000 iterations), AES-256-GCM key
// wrapping, AAD "FreeWorld traveler v1", Ed25519 key. Never log key material.
import type { SigningIdentity } from '../../protocol-types/src/index.ts'

const { subtle } = crypto
const text = new TextEncoder()
const aad = text.encode('FreeWorld traveler v1')
const TRAVELER_VERSION = 1
export const TRAVELER_SAFETY_NOTICE = 'Only restore a traveler file on a trusted local FreeWorld page. Never paste a private key or passphrase elsewhere.'
const MAX_TRAVELER_CHARS = 4096
const MAX_TRAVELER_BYTES = 4096
const SALT_BYTES = 16
const IV_BYTES = 12
const MIN_WRAPPED_BYTES = 17
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

export interface TravelerFileOptions {
  filename?: unknown
  mimeType?: unknown
}

export interface ValidatedTravelerFile {
  salt: Uint8Array<ArrayBuffer>
  iv: Uint8Array<ArrayBuffer>
  data: Uint8Array<ArrayBuffer>
}

export interface StageRestoreOptions extends TravelerFileOptions {
  currentPk?: string | null
  outstandingClaims?: unknown
  volatileStorage?: boolean
}

export interface StagedRestore {
  staged: true
  committed: boolean
  currentPk: string | null
  newPk: string
  outstandingClaims: string[]
  confirmationRequired: true
  backupReminder: string | null
}

export interface ConfirmRestoreOptions {
  confirmed?: boolean
  pauseOutbox?: () => unknown
  resumeOutbox?: () => unknown
  commitIdentity?: (incoming: SigningIdentity) => unknown
}

export type ConfirmRestoreResult =
  | {
      committed: false
      reason: 'CONFIRMATION_REQUIRED'
      currentPk: string | null
      newPk: string
      outstandingClaims: string[]
    }
  | {
      committed: true
      pk: string
      outstandingClaims: string[]
      backupReminder: string | null
    }

const messageOf = (error: unknown): string | undefined =>
  (error as { message?: string } | null | undefined)?.message

const base64 = (buf: ArrayBuffer | Uint8Array): string =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))

function bytes(s: unknown, label = 'traveler file'): Uint8Array<ArrayBuffer> {
  if (typeof s !== 'string' || s.length === 0 || s.length % 4 !== 0 || !BASE64.test(s)) {
    throw Error(`Invalid ${label}`)
  }
  let out: Uint8Array<ArrayBuffer>
  try {
    out = Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
  } catch {
    throw Error(`Invalid ${label}`)
  }
  if (base64(out) !== s) throw Error(`Invalid ${label}`)
  return out
}

function decodeBase64Url(value: unknown): Uint8Array<ArrayBuffer> {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw Error('Invalid traveler key')
  }
  const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (value.length % 4)) % 4)
  const raw = bytes(padded, 'traveler key')
  return raw
}

const hex = (raw: Uint8Array): string => Array.from(raw, (x) => x.toString(16).padStart(2, '0')).join('')

async function wrappingKey(password: unknown, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (typeof password !== 'string' || password.length < 12)
    throw Error('Use a passphrase of at least 12 characters.')
  const material = await subtle.importKey(
    'raw',
    text.encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  )
}

// Validate type/size/schema/parameters before any expensive crypto operation.
export function validateTravelerFile(
  file: unknown,
  { filename = null, mimeType = null }: TravelerFileOptions = {},
): ValidatedTravelerFile {
  if (typeof file !== 'string' || file.length === 0) {
    throw Error('Choose a valid traveler file')
  }
  if (file.length > MAX_TRAVELER_CHARS || text.encode(file).byteLength > MAX_TRAVELER_BYTES) {
    throw Error('Choose a traveler file, not a map.')
  }
  if (filename !== null && filename !== undefined && filename !== '') {
    if (typeof filename !== 'string' || !/\.(?:traveler|json)$/i.test(filename)) {
      throw Error('Choose a traveler file, not another file type.')
    }
  }
  if (mimeType && !['application/json', 'text/plain', 'application/octet-stream', ''].includes(String(mimeType))) {
    throw Error('Choose a traveler file, not another file type.')
  }
  let packet: unknown
  try {
    packet = JSON.parse(file)
  } catch {
    throw Error('Invalid traveler file')
  }
  if (!packet || typeof packet !== 'object' || Array.isArray(packet)) {
    throw Error('Unrecognized traveler file')
  }
  const record = packet as Record<string, unknown>
  const keys = Object.keys(record).sort()
  if (keys.length !== 4 || keys[0] !== 'data' || keys[1] !== 'iv' || keys[2] !== 'salt' || keys[3] !== 'v') {
    throw Error('Unrecognized traveler file')
  }
  if (record.v !== TRAVELER_VERSION) throw Error('Unrecognized traveler file')
  const salt = bytes(record.salt, 'traveler salt')
  const iv = bytes(record.iv, 'traveler IV')
  const data = bytes(record.data, 'traveler data')
  if (salt.length !== SALT_BYTES) throw Error('Invalid traveler salt')
  if (iv.length !== IV_BYTES) throw Error('Invalid traveler IV')
  if (data.length < MIN_WRAPPED_BYTES) throw Error('Truncated traveler file')
  return { salt, iv, data }
}

async function verifyKeyFunctionality(key: CryptoKey): Promise<string> {
  const jwk = await subtle.exportKey('jwk', key)
  if (!jwk || jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string') {
    throw Error('Invalid traveler key')
  }
  const rawX = decodeBase64Url(jwk.x)
  if (rawX.length !== 32) throw Error('Invalid traveler key')
  const publicKey = await subtle.importKey('raw', rawX, { name: 'Ed25519' }, false, ['verify'])
  const probe = text.encode('FreeWorld traveler key probe v1')
  const signature = await subtle.sign('Ed25519', key, probe)
  const valid = await subtle.verify('Ed25519', publicKey, signature, probe)
  if (!valid) throw Error('Invalid traveler key')
  return hex(rawX)
}

export async function backup(
  identity: Pick<SigningIdentity, 'key'> | null | undefined,
  password: unknown,
): Promise<string> {
  if (!identity || !identity.key) throw Error('No traveler identity to save')
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES)),
    iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const data = await subtle.wrapKey(
    'jwk',
    identity.key,
    await wrappingKey(password, salt),
    { name: 'AES-GCM', iv, additionalData: aad },
  )
  const file = JSON.stringify({
    v: TRAVELER_VERSION,
    salt: base64(salt),
    iv: base64(iv),
    data: base64(data),
  })
  if (text.encode(file).byteLength > MAX_TRAVELER_BYTES) throw Error('Traveler file is too large')
  return file
}

export async function restore(
  file: unknown,
  password: unknown,
  options: TravelerFileOptions = {},
): Promise<SigningIdentity> {
  const { salt, iv, data } = validateTravelerFile(file, options)
  let key: CryptoKey
  try {
    if (typeof password !== 'string' || password.length < 12) {
      throw Error('Use a passphrase of at least 12 characters.')
    }
    key = await subtle.unwrapKey(
      'jwk',
      data,
      await wrappingKey(password, salt),
      { name: 'AES-GCM', iv, additionalData: aad },
      { name: 'Ed25519' },
      true,
      ['sign'],
    )
  } catch (error) {
    if (messageOf(error) === 'Use a passphrase of at least 12 characters.') throw error
    // Do not leak crypto details or file contents in the error.
    throw Error('Wrong passphrase or damaged traveler file')
  }
  let pk: string
  try {
    pk = await verifyKeyFunctionality(key)
  } catch {
    throw Error('Wrong passphrase or damaged traveler file')
  }
  return { pk, key }
}

interface PendingRestore {
  incoming: SigningIdentity
  claims: string[]
}

const pendingRestores = new WeakMap<StagedRestore, PendingRestore>()

function normalizeClaims(claims: unknown): string[] {
  if (claims === undefined || claims === null) return []
  if (!Array.isArray(claims)) throw Error('Outstanding claims must be a list')
  return claims.slice(0, 1000).map((claim) => {
    const value = typeof claim === 'string' ? claim : JSON.stringify(claim)
    if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f]/.test(value) || value.length > 512) {
      throw Error('Invalid outstanding claim entry')
    }
    return value
  })
}

// Remind whenever storage may be volatile/temporary, whether or not a backup
// already exists; the caller decides how to surface the message.
export function backupReminder({ volatileStorage = false }: { volatileStorage?: boolean } = {}): string | null {
  return volatileStorage
    ? 'Storage is temporary or volatile. Save your traveler file before leaving.'
    : null
}

// Stage a restore without touching the active identity or outbox. Key material
// stays in module-private state so stage metadata can be shown/serialized safely.
export async function stageRestore(
  file: unknown,
  password: unknown,
  options: StageRestoreOptions = {},
): Promise<StagedRestore> {
  const {
    currentPk = null,
    outstandingClaims = [],
    volatileStorage = false,
    filename = null,
    mimeType = null,
  } = options
  const claims = normalizeClaims(outstandingClaims)
  const incoming = await restore(file, password, { filename, mimeType })
  const staged: StagedRestore = {
    staged: true,
    committed: false,
    currentPk,
    newPk: incoming.pk,
    outstandingClaims: claims,
    confirmationRequired: true,
    backupReminder: backupReminder({ volatileStorage }),
  }
  pendingRestores.set(staged, { incoming, claims })
  return staged
}

// Commit only after explicit confirmation. The caller's commitIdentity must be
// an atomic persistence swap; the old outbox is paused first and resumed if the
// commit fails, leaving the previous identity and queued signatures in place.
export async function confirmRestore(
  staged: StagedRestore,
  { confirmed = false, pauseOutbox, resumeOutbox, commitIdentity }: ConfirmRestoreOptions = {},
): Promise<ConfirmRestoreResult> {
  const payload = pendingRestores.get(staged)
  if (!payload) throw Error('Unknown or expired restore stage')
  if (staged.committed) throw Error('Restore already committed')
  if (!confirmed) {
    return {
      committed: false,
      reason: 'CONFIRMATION_REQUIRED',
      currentPk: staged.currentPk,
      newPk: staged.newPk,
      outstandingClaims: [...payload.claims],
    }
  }
  if (typeof commitIdentity !== 'function') throw Error('A commit handler is required')
  let paused = false
  try {
    if (typeof pauseOutbox === 'function') {
      await pauseOutbox()
      paused = true
    }
    await commitIdentity(payload.incoming)
    staged.committed = true
    pendingRestores.delete(staged)
    if (paused && typeof resumeOutbox === 'function') {
      try {
        await resumeOutbox()
      } catch {}
    }
    return {
      committed: true,
      pk: payload.incoming.pk,
      outstandingClaims: [...payload.claims],
      backupReminder: staged.backupReminder,
    }
  } catch (error) {
    if (paused && typeof resumeOutbox === 'function') {
      try {
        await resumeOutbox()
      } catch {}
    }
    throw error
  }
}

export function cancelRestore(staged: StagedRestore): boolean {
  if (!staged || !pendingRestores.has(staged)) return false
  pendingRestores.delete(staged)
  return true
}

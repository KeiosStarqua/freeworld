// P09 canonical JSON/profile helpers shared by snapshot, migration and restore tools.
// Mirrors contracts/legacy-world/src/v2/profile.rs and the canonical JSON rules in protocols/world/v2/specification.md.
import crypto from 'node:crypto'

export class P09Error extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'P09Error'
    this.code = code
    this.detail = detail
  }
}

export function fail(code, detail = '') {
  throw new P09Error(code, detail)
}

export function sha256Hex(value) {
  const data = typeof value === 'string' ? Buffer.from(value, 'utf8') : value
  return crypto.createHash('sha256').update(data).digest('hex')
}

export function sha256Bytes(value) {
  return crypto.createHash('sha256').update(value).digest()
}

function encodeJsonString(value) {
  let out = '"'
  for (const ch of value) {
    const cp = ch.codePointAt(0)
    if (cp >= 0xd800 && cp <= 0xdfff) fail('BAD_JSON', 'lone surrogate')
    if (ch === '"') out += '\\"'
    else if (ch === '\\') out += '\\\\'
    else if (ch === '\b') out += '\\b'
    else if (ch === '\f') out += '\\f'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (cp < 0x20) out += `\\u00${cp.toString(16).padStart(2, '0')}`
    else out += ch
  }
  return out + '"'
}

export function canonicalJson(value) {
  if (value === null) return 'null'
  if (value === true) return 'true'
  if (value === false) return 'false'
  if (typeof value === 'string') return encodeJsonString(value)
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) fail('BAD_JSON', 'non-integer number')
    return String(value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys.map((k) => `${encodeJsonString(k)}:${canonicalJson(value[k])}`).join(',')}}`
  }
  fail('BAD_JSON', 'unsupported value')
}

export function isHex64(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}

export function isHex128(value) {
  return typeof value === 'string' && /^[0-9a-f]{128}$/.test(value)
}

export const FORMAT_VERSION = 2
export const RULES_VERSION = 'freeworld-rules/v2'
export const TERRAIN_VERSION = 1
export const SIGNING_CONTEXTS = ['intent', 'presence', 'moderation', 'receipt']

export function validateProfile(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) fail('BAD_PROFILE')
  if (profile.rules_version !== RULES_VERSION) fail('BAD_PROFILE')
  if (profile.terrain_version !== TERRAIN_VERSION) fail('BAD_PROFILE')
  if (!['open', 'stewarded'].includes(profile.profile_type)) fail('BAD_PROFILE')
  if (
    typeof profile.atlas_namespace !== 'string' ||
    !/^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/.test(profile.atlas_namespace)
  ) {
    fail('BAD_PROFILE')
  }
  for (const key of ['seed', 'yield_rate', 'grow']) {
    if (!Number.isSafeInteger(profile[key]) || profile[key] < 0) fail('BAD_PROFILE')
  }
  if (profile.seed > 0xffffffff) fail('BAD_PROFILE')
  if (profile.yield_rate < 1 || profile.yield_rate > 4) fail('BAD_PROFILE')
  if (profile.grow < 1 || profile.grow > 6) fail('BAD_PROFILE')
  if (typeof profile.commons !== 'boolean') fail('BAD_PROFILE')
  return true
}

export function genesisDigest(profile) {
  validateProfile(profile)
  return sha256Hex(canonicalJson([
    'freeworld-genesis', FORMAT_VERSION, profile.rules_version,
    profile.atlas_namespace, profile.terrain_version, profile.profile_type,
    profile.seed, profile.yield_rate, profile.grow, profile.commons,
  ]))
}

export function profileIdOf(profile) {
  validateProfile(profile)
  return sha256Hex(canonicalJson([
    'freeworld-profile', FORMAT_VERSION, profile.rules_version,
    profile.atlas_namespace, profile.terrain_version, profile.profile_type,
    profile.seed, profile.yield_rate, profile.grow, profile.commons,
    genesisDigest(profile),
  ]))
}

export function signingDomain(profileOrId, context) {
  if (!SIGNING_CONTEXTS.includes(context)) fail('BAD_DOMAIN')
  const id = typeof profileOrId === 'string' ? profileOrId : profileIdOf(profileOrId)
  if (!isHex64(id)) fail('BAD_DOMAIN')
  return `freeworld/v${FORMAT_VERSION}/${context}/${id}`
}

export function intentDomain(profile) {
  return signingDomain(profile, 'intent')
}

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

export function verifyEd25519(publicKeyHex, message, signatureHex) {
  if (!isHex64(publicKeyHex) || !isHex128(signatureHex)) return false
  try {
    const key = crypto.createPublicKey({
      key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(publicKeyHex, 'hex')]),
      format: 'der',
      type: 'spki',
    })
    return crypto.verify(
      null,
      typeof message === 'string' ? Buffer.from(message, 'utf8') : message,
      key,
      Buffer.from(signatureHex, 'hex'),
    )
  } catch {
    return false
  }
}

export async function signEd25519(identity, message) {
  const bytes = typeof message === 'string' ? Buffer.from(message, 'utf8') : message
  const sig = await crypto.webcrypto.subtle.sign('Ed25519', identity.key, bytes)
  return Buffer.from(sig).toString('hex')
}

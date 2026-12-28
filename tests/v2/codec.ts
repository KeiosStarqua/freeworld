// Test/fixture mirror of contracts/legacy-world/src/v2/codec.rs and contracts/legacy-world/src/v2/profile.rs.
// It is a normative reference for the JS signing bridge and golden vectors;
// production durable effects remain Rust-owned.
import crypto from 'node:crypto'

export const FORMAT_VERSION = 2
export const MAX_BODY_BYTES = 2048
export const MAX_PACKET_BYTES = 4096
export const MAX_ROUTE_STEPS = 64
export const MAX_SEQ = 4294967295
export const RULES_VERSION = 'freeworld-rules/v2'
export const TERRAIN_VERSION = 1
export const ACTION_TAGS = [
  'name', 'gather', 'craft', 'build', 'remove', 'tend', 'reap', 'home', 'nation',
  'join', 'law', 'leave', 'offer', 'buy', 'cancel', 'realm', 'travel', 'return',
  'design', 'note',
]
export const SIGNING_CONTEXTS = ['intent', 'presence', 'moderation', 'receipt']

export class CodecError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.code = code
  }
}

export function sha256Hex(value) {
  return crypto
    .createHash('sha256')
    .update(typeof value === 'string' ? Buffer.from(value, 'utf8') : value)
    .digest('hex')
}

export function encodeJsonString(value) {
  let out = '"'
  for (const ch of value) {
    const cp = ch.codePointAt(0)
    if (cp >= 0xd800 && cp <= 0xdfff) throw new CodecError('BAD_BODY', 'lone surrogate')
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
    if (!Number.isInteger(value)) throw new CodecError('BAD_BODY', 'non-integer number')
    return String(value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys.map((k) => `${encodeJsonString(k)}:${canonicalJson(value[k])}`).join(',')}}`
  }
  throw new CodecError('BAD_BODY', 'unsupported value')
}

function isLowerHex(s) {
  return /^[0-9a-f]*$/.test(s)
}
export function isIdHex(s) {
  return typeof s === 'string' && s.length === 64 && isLowerHex(s)
}
export function isRealm(s) {
  return typeof s === 'string' && s.length >= 1 && s.length <= 64 &&
    /^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/.test(s)
}
function isItemRef(s) {
  return typeof s === 'string' && s.length >= 1 && s.length <= 64 &&
    /^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/.test(s)
}
function isMaterial(s) {
  return typeof s === 'string' && s.length >= 1 && s.length <= 32 &&
    /^[a-z0-9][a-z0-9-]*$/.test(s)
}
function isAlnum(ch) {
  return /[\p{L}\p{N}]/u.test(ch)
}
export function allowedText(s, max) {
  if (typeof s !== 'string') return false
  if (s.trim().length === 0) return false
  const chars = [...s]
  if (chars.length > max) return false
  return chars.every((ch) => isAlnum(ch) || " ,.'!?-+&()".includes(ch))
}
function optionalText(s, max) {
  return s === '' || allowedText(s, max)
}

export function validateProfile(profile) {
  if (!profile || typeof profile !== 'object') throw new CodecError('BAD_PROFILE')
  if (profile.rules_version !== RULES_VERSION) throw new CodecError('BAD_PROFILE')
  if (profile.terrain_version !== TERRAIN_VERSION) throw new CodecError('BAD_PROFILE')
  if (!['open', 'stewarded'].includes(profile.profile_type)) throw new CodecError('BAD_PROFILE')
  if (typeof profile.atlas_namespace !== 'string' ||
      !/^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/.test(profile.atlas_namespace)) {
    throw new CodecError('BAD_PROFILE')
  }
  for (const key of ['seed', 'yield_rate', 'grow']) {
    if (!Number.isInteger(profile[key]) || profile[key] < 0) throw new CodecError('BAD_PROFILE')
  }
  if (profile.seed > 0xffffffff) throw new CodecError('BAD_PROFILE')
  if (profile.yield_rate < 1 || profile.yield_rate > 4) throw new CodecError('BAD_PROFILE')
  if (profile.grow < 1 || profile.grow > 6) throw new CodecError('BAD_PROFILE')
  if (typeof profile.commons !== 'boolean') throw new CodecError('BAD_PROFILE')
}

export function genesisBytes(profile) {
  validateProfile(profile)
  return canonicalJson([
    'freeworld-genesis', FORMAT_VERSION,
    profile.rules_version, profile.atlas_namespace, profile.terrain_version,
    profile.profile_type, profile.seed, profile.yield_rate, profile.grow, profile.commons,
  ])
}

export function genesisDigest(profile) {
  return sha256Hex(genesisBytes(profile))
}

export function profileId(profile) {
  validateProfile(profile)
  return sha256Hex(canonicalJson([
    'freeworld-profile', FORMAT_VERSION,
    profile.rules_version, profile.atlas_namespace, profile.terrain_version,
    profile.profile_type, profile.seed, profile.yield_rate, profile.grow, profile.commons,
    genesisDigest(profile),
  ]))
}

export function signingDomain(profileOrId, context) {
  if (!SIGNING_CONTEXTS.includes(context)) throw new CodecError('BAD_DOMAIN')
  const id = typeof profileOrId === 'string' ? profileOrId : profileId(profileOrId)
  if (!isIdHex(id)) throw new CodecError('BAD_DOMAIN')
  return `freeworld/v${FORMAT_VERSION}/${context}/${id}`
}

export function intentDomain(profile) {
  return signingDomain(profile, 'intent')
}

function canonicalText(value, max, optional) {
  if (typeof value !== 'string') throw new CodecError('BAD_ARGS')
  const normalized = value.normalize('NFC')
  if (!(optional ? optionalText(normalized, max) : allowedText(normalized, max))) {
    throw new CodecError('BAD_ARGS')
  }
  return normalized
}

function checkAscii(value, predicate) {
  if (typeof value !== 'string' || !predicate(value)) throw new CodecError('BAD_ARGS')
  return value
}

export function canonicalAction(action) {
  if (!action || typeof action !== 'object' || !ACTION_TAGS.includes(action.tag)) {
    throw new CodecError('BAD_ACTION')
  }
  switch (action.tag) {
    case 'name':
      return { tag: 'name', text: canonicalText(action.text, 20, false) }
    case 'gather':
      return { tag: 'gather', x: action.x, z: action.z }
    case 'craft':
      return { tag: 'craft', item: checkAscii(action.item, isItemRef) }
    case 'build':
      return {
        tag: 'build', x: action.x, z: action.z,
        kind: checkAscii(action.kind, isItemRef),
        label: canonicalText(action.label, 64, true),
      }
    case 'remove': return { tag: 'remove', x: action.x, z: action.z }
    case 'tend': return { tag: 'tend', x: action.x, z: action.z }
    case 'reap': return { tag: 'reap', x: action.x, z: action.z }
    case 'home': return { tag: 'home', x: action.x, z: action.z }
    case 'nation':
      return { tag: 'nation', name: canonicalText(action.name, 24, false) }
    case 'join':
      return { tag: 'join', owner: checkAscii(action.owner, isIdHex) }
    case 'law': return { tag: 'law', closed: action.closed }
    case 'leave': return { tag: 'leave' }
    case 'offer':
      return {
        tag: 'offer',
        give: checkAscii(action.give, isItemRef),
        n: action.n,
        want: checkAscii(action.want, isItemRef),
        count: action.count,
        title: canonicalText(action.title, 48, true),
      }
    case 'buy':
      return { tag: 'buy', order: checkAscii(action.order, isIdHex) }
    case 'cancel':
      return { tag: 'cancel', order: checkAscii(action.order, isIdHex) }
    case 'realm':
      return {
        tag: 'realm',
        name: canonicalText(action.name, 28, false),
        seed: action.seed,
        yield_rate: action.yield_rate,
        grow: action.grow,
        commons: action.commons,
      }
    case 'travel': return { tag: 'travel', x: action.x, z: action.z }
    case 'return': return { tag: 'return' }
    case 'design':
      return {
        tag: 'design',
        name: canonicalText(action.name, 22, false),
        style: action.style,
        material: checkAscii(action.material, isMaterial),
        amount: action.amount,
      }
    case 'note':
      return {
        tag: 'note', x: action.x, z: action.z,
        text: canonicalText(action.text, 80, false),
      }
    default:
      throw new CodecError('BAD_ACTION')
  }
}

function actionArgs(action) {
  switch (action.tag) {
    case 'name': return [action.text]
    case 'gather': return [action.x, action.z]
    case 'craft': return [action.item]
    case 'build': return [action.x, action.z, action.kind, action.label]
    case 'remove':
    case 'tend':
    case 'reap':
    case 'home':
    case 'travel': return [action.x, action.z]
    case 'nation': return [action.name]
    case 'join': return [action.owner]
    case 'law': return [action.closed]
    case 'leave':
    case 'return': return []
    case 'offer': return [action.give, action.n, action.want, action.count, action.title]
    case 'buy': return [action.order]
    case 'cancel': return [action.order]
    case 'realm': return [action.name, action.seed, action.yield_rate, action.grow, action.commons]
    case 'design': return [action.name, action.style, action.material, action.amount]
    case 'note': return [action.x, action.z, action.text]
    default: throw new CodecError('BAD_ACTION')
  }
}

function validateIntentFields(intent) {
  if (!isIdHex(intent.author)) throw new CodecError('BAD_AUTHOR')
  if (!Number.isInteger(intent.seq) || intent.seq < 1 || intent.seq > MAX_SEQ) {
    throw new CodecError('BAD_SEQ')
  }
  if (intent.prev_author === null) {
    if (intent.seq !== 1) throw new CodecError('BAD_PREV_AUTHOR')
  } else if (intent.seq < 2 || !isIdHex(intent.prev_author)) {
    throw new CodecError('BAD_PREV_AUTHOR')
  }
  if (intent.basis === null) {
    if (intent.seq !== 1) throw new CodecError('BAD_BASIS')
  } else if (!isIdHex(intent.basis)) {
    throw new CodecError('BAD_BASIS')
  }
  if (!isRealm(intent.realm)) throw new CodecError('BAD_REALM')
}

export function encodeIntent(profile, intent) {
  try {
    validateProfile(profile)
  } catch (error) {
    if (error instanceof CodecError) throw new CodecError('BAD_PROFILE')
    throw error
  }
  if (intent.domain !== intentDomain(profile)) throw new CodecError('BAD_DOMAIN')
  const action = canonicalAction(intent.action)
  const canonical = {
    domain: intent.domain,
    author: intent.author,
    seq: intent.seq,
    prev_author: intent.prev_author === undefined ? null : intent.prev_author,
    basis: intent.basis === undefined ? null : intent.basis,
    realm: intent.realm,
    action,
  }
  validateIntentFields(canonical)
  const body = canonicalJson([
    FORMAT_VERSION,
    canonical.domain,
    canonical.author,
    String(canonical.seq),
    canonical.prev_author,
    canonical.basis,
    canonical.realm,
    action.tag,
    actionArgs(action),
  ])
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) throw new CodecError('TOO_LARGE')
  return { body, id: sha256Hex(body) }
}

function argString(args, i) {
  if (typeof args[i] !== 'string') throw new CodecError('BAD_ARGS')
  return args[i]
}
function argI32(args, i) {
  if (!Number.isInteger(args[i]) || args[i] < -2147483648 || args[i] > 2147483647) {
    throw new CodecError('BAD_ARGS')
  }
  return args[i]
}
function argU32(args, i) {
  if (!Number.isInteger(args[i]) || args[i] < 0 || args[i] > 0xffffffff) {
    throw new CodecError('BAD_ARGS')
  }
  return args[i]
}
function argU8(args, i) {
  if (!Number.isInteger(args[i]) || args[i] < 0 || args[i] > 255) {
    throw new CodecError('BAD_ARGS')
  }
  return args[i]
}
function argBool(args, i) {
  if (typeof args[i] !== 'boolean') throw new CodecError('BAD_ARGS')
  return args[i]
}

function parseAction(tag, args) {
  if (!Array.isArray(args)) throw new CodecError('BAD_ARGS')
  const exact = (n) => {
    if (args.length !== n) throw new CodecError('BAD_ARGS')
  }
  switch (tag) {
    case 'name': exact(1); return canonicalAction({ tag, text: argString(args, 0) })
    case 'gather': exact(2); return canonicalAction({ tag, x: argI32(args, 0), z: argI32(args, 1) })
    case 'craft': exact(1); return canonicalAction({ tag, item: argString(args, 0) })
    case 'build':
      exact(4)
      return canonicalAction({
        tag, x: argI32(args, 0), z: argI32(args, 1),
        kind: argString(args, 2), label: argString(args, 3),
      })
    case 'remove':
    case 'tend':
    case 'reap':
    case 'home':
    case 'travel':
      exact(2)
      return canonicalAction({ tag, x: argI32(args, 0), z: argI32(args, 1) })
    case 'nation': exact(1); return canonicalAction({ tag, name: argString(args, 0) })
    case 'join': exact(1); return canonicalAction({ tag, owner: argString(args, 0) })
    case 'law': exact(1); return canonicalAction({ tag, closed: argBool(args, 0) })
    case 'leave':
    case 'return': exact(0); return canonicalAction({ tag })
    case 'offer':
      exact(5)
      return canonicalAction({
        tag,
        give: argString(args, 0), n: argU32(args, 1),
        want: argString(args, 2), count: argU32(args, 3),
        title: argString(args, 4),
      })
    case 'buy':
    case 'cancel': exact(1); return canonicalAction({ tag, order: argString(args, 0) })
    case 'realm':
      exact(5)
      return canonicalAction({
        tag, name: argString(args, 0), seed: argU32(args, 1),
        yield_rate: argU8(args, 2), grow: argU8(args, 3), commons: argBool(args, 4),
      })
    case 'design':
      exact(4)
      return canonicalAction({
        tag, name: argString(args, 0), style: argU8(args, 1),
        material: argString(args, 2), amount: argU8(args, 3),
      })
    case 'note':
      exact(3)
      return canonicalAction({
        tag, x: argI32(args, 0), z: argI32(args, 1), text: argString(args, 2),
      })
    default:
      if (ACTION_TAGS.includes(tag)) throw new CodecError('BAD_ARGS')
      throw new CodecError('BAD_ACTION')
  }
}

function parseOptionalId(value, errorCode) {
  if (value === null) return null
  if (typeof value === 'string' && isIdHex(value)) return value
  throw new CodecError(errorCode)
}

function parseSeqValue(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value)) {
    throw new CodecError('BAD_SEQ')
  }
  const seq = Number(value)
  if (!Number.isSafeInteger(seq) || seq < 1 || seq > MAX_SEQ) throw new CodecError('BAD_SEQ')
  return seq
}

async function verifySignature(body, author, signature) {
  if (typeof signature !== 'string' || signature.length !== 128 || !isLowerHex(signature)) {
    throw new CodecError('BAD_SIGNATURE')
  }
  try {
    const key = await crypto.webcrypto.subtle.importKey(
      'raw',
      Buffer.from(author, 'hex'),
      { name: 'Ed25519' },
      false,
      ['verify'],
    )
    const ok = await crypto.webcrypto.subtle.verify(
      'Ed25519',
      key,
      Buffer.from(signature, 'hex'),
      Buffer.from(body, 'utf8'),
    )
    if (!ok) throw new CodecError('BAD_SIGNATURE')
  } catch (error) {
    if (error instanceof CodecError) throw error
    throw new CodecError('BAD_SIGNATURE')
  }
}

export async function decodeVerified(profile, packet) {
  validateProfile(profile)
  if (!packet || typeof packet !== 'object' || typeof packet.m !== 'string' ||
      typeof packet.s !== 'string') {
    throw new CodecError('BAD_BODY')
  }
  if (Buffer.byteLength(packet.m, 'utf8') > MAX_BODY_BYTES) throw new CodecError('TOO_LARGE')
  if (packet.s.length !== 128) throw new CodecError('BAD_SIGNATURE')
  let value
  try {
    value = JSON.parse(packet.m)
  } catch {
    throw new CodecError('BAD_BODY')
  }
  if (!Array.isArray(value) || value.length !== 9) throw new CodecError('BAD_BODY')
  if (!Number.isInteger(value[0]) || value[0] !== FORMAT_VERSION) throw new CodecError('BAD_BODY')
  if (typeof value[1] !== 'string') throw new CodecError('BAD_BODY')
  if (value[1] !== intentDomain(profile)) throw new CodecError('BAD_DOMAIN')
  if (typeof value[2] !== 'string' || !isIdHex(value[2])) throw new CodecError('BAD_AUTHOR')
  const seq = parseSeqValue(value[3])
  const prevAuthor = parseOptionalId(value[4], 'BAD_PREV_AUTHOR')
  const basis = parseOptionalId(value[5], 'BAD_BASIS')
  if (typeof value[6] !== 'string' || !isRealm(value[6])) throw new CodecError('BAD_REALM')
  if (typeof value[7] !== 'string') throw new CodecError('BAD_ACTION')
  if (!Array.isArray(value[8])) throw new CodecError('BAD_ARGS')
  const action = parseAction(value[7], value[8])
  const intent = {
    domain: value[1],
    author: value[2],
    seq,
    prev_author: prevAuthor,
    basis,
    realm: value[6],
    action,
  }
  validateIntentFields(intent)
  const canonical = encodeIntent(profile, intent)
  if (canonical.body !== packet.m) throw new CodecError('NON_CANONICAL')
  await verifySignature(packet.m, intent.author, packet.s)
  return { id: canonical.id, intent, signature: packet.s }
}

export async function signIntent(identity, profile, intent) {
  const encoded = encodeIntent(profile, intent)
  const signature = await crypto.webcrypto.subtle.sign(
    'Ed25519',
    identity.key,
    Buffer.from(encoded.body, 'utf8'),
  )
  return { m: encoded.body, s: Buffer.from(signature).toString('hex') }
}

export function makeIntent(profile, author, seq, prevAuthor, basis, realm, action) {
  return {
    domain: intentDomain(profile),
    author,
    seq,
    prev_author: prevAuthor,
    basis,
    realm,
    action,
  }
}

export function effectId(intentId, tag, ordinal = 0) {
  return sha256Hex(canonicalJson(['freeworld-effect', 2, intentId, tag, ordinal]))
}

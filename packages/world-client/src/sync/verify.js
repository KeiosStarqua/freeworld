// Browser-safe packet authentication for v1 and v2 envelopes.
// Bounds/domain/header checks run before signature verification; nothing is
// admitted to durable storage or local state until this succeeds.
import { authenticatedId, sha256Hex, toBytes } from '../../../freenet-client/src/packet.js'

export class PacketVerifyError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'PacketVerifyError'
    this.code = code
  }
}

function fail(code) {
  throw new PacketVerifyError(code)
}

const HEX64 = /^[0-9a-f]{64}$/
const HEX128 = /^[0-9a-f]{128}$/
const V2_CONTEXT_DOMAIN =
  /^freeworld\/v2\/(?:intent|presence|moderation|receipt)\/[0-9a-f]{64}$/
const ACTION_TAGS = [
  'name', 'gather', 'craft', 'build', 'remove', 'tend', 'reap', 'home', 'nation',
  'join', 'law', 'leave', 'offer', 'buy', 'cancel', 'realm', 'travel', 'return',
  'design', 'note',
]

function byteLength(value) {
  return toBytes(value).length
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

async function verifyEd25519(author, signature, message) {
  if (!HEX64.test(author)) fail('BAD_AUTHOR')
  if (!HEX128.test(signature)) fail('BAD_SIGNATURE')
  let key
  try {
    key = await crypto.subtle.importKey(
      'raw',
      hexToBytes(author),
      { name: 'Ed25519' },
      false,
      ['verify'],
    )
  } catch {
    fail('BAD_AUTHOR')
  }
  let ok = false
  try {
    ok = await crypto.subtle.verify(
      'Ed25519',
      key,
      hexToBytes(signature),
      toBytes(message),
    )
  } catch {
    ok = false
  }
  if (!ok) fail('BAD_SIGNATURE')
}

function encodeJsonString(value) {
  let out = '"'
  for (const ch of value) {
    const cp = ch.codePointAt(0)
    if (cp >= 0xd800 && cp <= 0xdfff) fail('BAD_BODY')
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
    if (!Number.isInteger(value)) fail('BAD_BODY')
    return String(value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys
      .map((key) => `${encodeJsonString(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`
  }
  fail('BAD_BODY')
}

function isRealm(s) {
  return (
    typeof s === 'string' &&
    s.length >= 1 &&
    s.length <= 64 &&
    /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)$/.test(s)
  )
}

function isItemRef(s) {
  return isRealm(s)
}

function isMaterial(s) {
  return typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,31}$/.test(s)
}

function allowedText(s, max) {
  if (typeof s !== 'string') return false
  if (s.trim().length === 0) return false
  const chars = [...s]
  if (chars.length > max) return false
  return chars.every((ch) => /[\p{L}\p{N}]/u.test(ch) || " ,.'!?-+&()".includes(ch))
}

function canonicalText(value, max, optional) {
  if (typeof value !== 'string') fail('BAD_ARGS')
  const normalized = value.normalize('NFC')
  const ok = optional
    ? normalized === '' || allowedText(normalized, max)
    : allowedText(normalized, max)
  if (!ok) fail('BAD_ARGS')
  return normalized
}

function checkString(value, predicate) {
  if (typeof value !== 'string' || !predicate(value)) fail('BAD_ARGS')
  return value
}

function argString(args, i) {
  if (typeof args[i] !== 'string') fail('BAD_ARGS')
  return args[i]
}

function argI32(args, i) {
  const v = args[i]
  if (!Number.isInteger(v) || v < -2147483648 || v > 2147483647) fail('BAD_ARGS')
  return v
}

function argU32(args, i) {
  const v = args[i]
  if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) fail('BAD_ARGS')
  return v
}

function argU8(args, i) {
  const v = args[i]
  if (!Number.isInteger(v) || v < 0 || v > 255) fail('BAD_ARGS')
  return v
}

function argBool(args, i) {
  if (typeof args[i] !== 'boolean') fail('BAD_ARGS')
  return args[i]
}

function canonicalAction(action) {
  if (!action || typeof action !== 'object' || !ACTION_TAGS.includes(action.tag)) {
    fail('BAD_ACTION')
  }
  switch (action.tag) {
    case 'name':
      return { tag: 'name', text: canonicalText(action.text, 20, false) }
    case 'gather':
      return { tag: 'gather', x: action.x, z: action.z }
    case 'craft':
      return { tag: 'craft', item: checkString(action.item, isItemRef) }
    case 'build':
      return {
        tag: 'build',
        x: action.x,
        z: action.z,
        kind: checkString(action.kind, isItemRef),
        label: canonicalText(action.label, 64, true),
      }
    case 'remove':
      return { tag: 'remove', x: action.x, z: action.z }
    case 'tend':
      return { tag: 'tend', x: action.x, z: action.z }
    case 'reap':
      return { tag: 'reap', x: action.x, z: action.z }
    case 'home':
      return { tag: 'home', x: action.x, z: action.z }
    case 'nation':
      return { tag: 'nation', name: canonicalText(action.name, 24, false) }
    case 'join':
      return { tag: 'join', owner: checkString(action.owner, (s) => HEX64.test(s)) }
    case 'law':
      return { tag: 'law', closed: action.closed }
    case 'leave':
      return { tag: 'leave' }
    case 'offer':
      return {
        tag: 'offer',
        give: checkString(action.give, isItemRef),
        n: action.n,
        want: checkString(action.want, isItemRef),
        count: action.count,
        title: canonicalText(action.title, 48, true),
      }
    case 'buy':
      return { tag: 'buy', order: checkString(action.order, (s) => HEX64.test(s)) }
    case 'cancel':
      return { tag: 'cancel', order: checkString(action.order, (s) => HEX64.test(s)) }
    case 'realm':
      return {
        tag: 'realm',
        name: canonicalText(action.name, 28, false),
        seed: action.seed,
        yield_rate: action.yield_rate,
        grow: action.grow,
        commons: action.commons,
      }
    case 'travel':
      return { tag: 'travel', x: action.x, z: action.z }
    case 'return':
      return { tag: 'return' }
    case 'design':
      return {
        tag: 'design',
        name: canonicalText(action.name, 22, false),
        style: action.style,
        material: checkString(action.material, isMaterial),
        amount: action.amount,
      }
    case 'note':
      return {
        tag: 'note',
        x: action.x,
        z: action.z,
        text: canonicalText(action.text, 80, false),
      }
    default:
      fail('BAD_ACTION')
  }
}

function actionArgs(action) {
  switch (action.tag) {
    case 'name':
      return [action.text]
    case 'gather':
      return [action.x, action.z]
    case 'craft':
      return [action.item]
    case 'build':
      return [action.x, action.z, action.kind, action.label]
    case 'remove':
    case 'tend':
    case 'reap':
    case 'home':
    case 'travel':
      return [action.x, action.z]
    case 'nation':
      return [action.name]
    case 'join':
      return [action.owner]
    case 'law':
      return [action.closed]
    case 'leave':
    case 'return':
      return []
    case 'offer':
      return [action.give, action.n, action.want, action.count, action.title]
    case 'buy':
      return [action.order]
    case 'cancel':
      return [action.order]
    case 'realm':
      return [action.name, action.seed, action.yield_rate, action.grow, action.commons]
    case 'design':
      return [action.name, action.style, action.material, action.amount]
    case 'note':
      return [action.x, action.z, action.text]
    default:
      fail('BAD_ACTION')
  }
}

function parseAction(tag, args) {
  if (!Array.isArray(args)) fail('BAD_ARGS')
  const exact = (n) => {
    if (args.length !== n) fail('BAD_ARGS')
  }
  switch (tag) {
    case 'name':
      exact(1)
      return canonicalAction({ tag, text: argString(args, 0) })
    case 'gather':
      exact(2)
      return canonicalAction({ tag, x: argI32(args, 0), z: argI32(args, 1) })
    case 'craft':
      exact(1)
      return canonicalAction({ tag, item: argString(args, 0) })
    case 'build':
      exact(4)
      return canonicalAction({
        tag,
        x: argI32(args, 0),
        z: argI32(args, 1),
        kind: argString(args, 2),
        label: argString(args, 3),
      })
    case 'remove':
    case 'tend':
    case 'reap':
    case 'home':
    case 'travel':
      exact(2)
      return canonicalAction({ tag, x: argI32(args, 0), z: argI32(args, 1) })
    case 'nation':
      exact(1)
      return canonicalAction({ tag, name: argString(args, 0) })
    case 'join':
      exact(1)
      return canonicalAction({ tag, owner: argString(args, 0) })
    case 'law':
      exact(1)
      return canonicalAction({ tag, closed: argBool(args, 0) })
    case 'leave':
    case 'return':
      exact(0)
      return canonicalAction({ tag })
    case 'offer':
      exact(5)
      return canonicalAction({
        tag,
        give: argString(args, 0),
        n: argU32(args, 1),
        want: argString(args, 2),
        count: argU32(args, 3),
        title: argString(args, 4),
      })
    case 'buy':
    case 'cancel':
      exact(1)
      return canonicalAction({ tag, order: argString(args, 0) })
    case 'realm':
      exact(5)
      return canonicalAction({
        tag,
        name: argString(args, 0),
        seed: argU32(args, 1),
        yield_rate: argU8(args, 2),
        grow: argU8(args, 3),
        commons: argBool(args, 4),
      })
    case 'design':
      exact(4)
      return canonicalAction({
        tag,
        name: argString(args, 0),
        style: argU8(args, 1),
        material: argString(args, 2),
        amount: argU8(args, 3),
      })
    case 'note':
      exact(3)
      return canonicalAction({
        tag,
        x: argI32(args, 0),
        z: argI32(args, 1),
        text: argString(args, 2),
      })
    default:
      if (ACTION_TAGS.includes(tag)) fail('BAD_ARGS')
      fail('BAD_ACTION')
  }
}

function parseOptionalId(value, code) {
  if (value === null) return null
  if (typeof value === 'string' && HEX64.test(value)) return value
  fail(code)
}

function parseSeqValue(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value)) fail('BAD_SEQ')
  const seq = Number(value)
  if (!Number.isSafeInteger(seq) || seq < 1 || seq > 4294967295) fail('BAD_SEQ')
  return seq
}

async function profileIdOf(profile) {
  if (!profile || typeof profile !== 'object') fail('BAD_PROFILE')
  if (profile.rules_version !== 'freeworld-rules/v2') fail('BAD_PROFILE')
  if (profile.terrain_version !== 1) fail('BAD_PROFILE')
  if (!['open', 'stewarded'].includes(profile.profile_type)) fail('BAD_PROFILE')
  if (
    typeof profile.atlas_namespace !== 'string' ||
    !/^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/.test(profile.atlas_namespace)
  ) {
    fail('BAD_PROFILE')
  }
  for (const key of ['seed', 'yield_rate', 'grow']) {
    if (!Number.isInteger(profile[key]) || profile[key] < 0) fail('BAD_PROFILE')
  }
  if (profile.seed > 0xffffffff) fail('BAD_PROFILE')
  if (profile.yield_rate < 1 || profile.yield_rate > 4) fail('BAD_PROFILE')
  if (profile.grow < 1 || profile.grow > 6) fail('BAD_PROFILE')
  if (typeof profile.commons !== 'boolean') fail('BAD_PROFILE')
  const genesis = canonicalJson([
    'freeworld-genesis',
    2,
    profile.rules_version,
    profile.atlas_namespace,
    profile.terrain_version,
    profile.profile_type,
    profile.seed,
    profile.yield_rate,
    profile.grow,
    profile.commons,
  ])
  const genesisDigest = await sha256Hex(toBytes(genesis))
  return sha256Hex(
    toBytes(
      canonicalJson([
        'freeworld-profile',
        2,
        profile.rules_version,
        profile.atlas_namespace,
        profile.terrain_version,
        profile.profile_type,
        profile.seed,
        profile.yield_rate,
        profile.grow,
        profile.commons,
        genesisDigest,
      ]),
    ),
  )
}

function validateV1(packet, expectedDomain) {
  if (byteLength(packet.m) > 768) fail('TOO_LARGE')
  if (!HEX128.test(packet.s)) fail('INVALID_SIGNATURE')
  let body
  try {
    body = JSON.parse(packet.m)
  } catch {
    fail('BAD_BODY')
  }
  if (!Array.isArray(body) || body.length !== 5) fail('BAD_BODY')
  const [domain, author, realm, parent, action] = body
  if (
    typeof domain !== 'string' ||
    domain.length > 64 ||
    !domain.startsWith('freeworld/v1/') ||
    (expectedDomain && domain !== expectedDomain)
  ) {
    fail('BAD_DOMAIN')
  }
  if (typeof author !== 'string' || !HEX64.test(author)) fail('BAD_AUTHOR')
  if (typeof realm !== 'string' || byteLength(realm) > 32) fail('BAD_REALM')
  if (typeof parent !== 'string' || byteLength(parent) > 32) fail('BAD_PACKET')
  const isHere =
    action !== null &&
    typeof action === 'object' &&
    !Array.isArray(action) &&
    Object.hasOwn(action, 'Here')
  if (isHere) {
    if (Object.keys(action).length !== 1) fail('BAD_ACTION')
    const here = action.Here
    if (
      !Array.isArray(here) ||
      here.length !== 3 ||
      !here.every((value) => Number.isInteger(value))
    ) {
      fail('BAD_ACTION')
    }
    const [x, z, yaw] = here
    if (
      x < -7200 ||
      x > 7200 ||
      z < -7200 ||
      z > 7200 ||
      yaw < -360 ||
      yaw > 360 ||
      !/^[0-9]{13}$/.test(parent)
    ) {
      fail('BAD_POSITION')
    }
  } else if (parent !== 'root' && !/^[0-9a-fA-F]{32}$/.test(parent)) {
    fail('BAD_PARENT')
  }
  return { version: 1, body, author, realm, domain, presence: isHere }
}

function validateV2(packet, expectedDomain, context) {
  if (byteLength(packet.m) > 2048) fail('TOO_LARGE')
  if (byteLength(JSON.stringify({ m: packet.m, s: packet.s })) > 4096) fail('TOO_LARGE')
  if (!HEX128.test(packet.s)) fail('BAD_SIGNATURE')
  let body
  try {
    body = JSON.parse(packet.m)
  } catch {
    fail('BAD_BODY')
  }
  if (!Array.isArray(body) || body.length !== 9) fail('BAD_BODY')
  if (!Number.isInteger(body[0]) || body[0] !== 2) fail('BAD_BODY')
  if (typeof body[1] !== 'string') fail('BAD_BODY')
  if (expectedDomain) {
    if (body[1] !== expectedDomain) fail('BAD_DOMAIN')
  } else {
    const prefix = `freeworld/v2/${context}/`
    if (!body[1].startsWith(prefix)) fail('BAD_DOMAIN')
  }
  if (!V2_CONTEXT_DOMAIN.test(body[1])) fail('BAD_DOMAIN')
  if (typeof body[2] !== 'string' || !HEX64.test(body[2])) fail('BAD_AUTHOR')
  const seq = parseSeqValue(body[3])
  const prevAuthor = parseOptionalId(body[4], 'BAD_PREV_AUTHOR')
  const basis = parseOptionalId(body[5], 'BAD_BASIS')
  if (prevAuthor === null && seq !== 1) fail('BAD_PREV_AUTHOR')
  if (prevAuthor !== null && seq < 2) fail('BAD_PREV_AUTHOR')
  if (basis === null && seq !== 1) fail('BAD_BASIS')
  if (!isRealm(body[6])) fail('BAD_REALM')
  if (typeof body[7] !== 'string') fail('BAD_ACTION')
  if (!Array.isArray(body[8])) fail('BAD_ARGS')
  const action = parseAction(body[7], body[8])
  const canonical = canonicalJson([
    2,
    body[1],
    body[2],
    String(seq),
    prevAuthor,
    basis,
    body[6],
    action.tag,
    actionArgs(action),
  ])
  if (byteLength(canonical) > 2048) fail('TOO_LARGE')
  if (canonical !== packet.m) fail('NON_CANONICAL')
  return { version: 2, body, author: body[2], realm: body[6], domain: body[1], presence: false }
}

export async function verifyPacket(packet, options = {}) {
  if (
    !packet ||
    typeof packet !== 'object' ||
    typeof packet.m !== 'string' ||
    typeof packet.s !== 'string'
  ) {
    fail('INVALID_ENVELOPE')
  }
  const context = options.context ?? 'intent'
  let expectedDomain = options.domain ?? null
  if (!expectedDomain && options.profile) {
    const id = await profileIdOf(options.profile)
    expectedDomain = `freeworld/v2/${context}/${id}`
  }
  let parsed
  try {
    const body = JSON.parse(packet.m)
    if (Array.isArray(body) && body.length === 9 && body[0] === 2) {
      parsed = validateV2(packet, expectedDomain, context)
    } else {
      parsed = validateV1(packet, expectedDomain)
    }
  } catch (error) {
    if (error instanceof PacketVerifyError) throw error
    fail('BAD_BODY')
  }
  await verifyEd25519(parsed.author, packet.s, packet.m)
  const id = await authenticatedId(packet)
  return { ...parsed, id }
}

export { profileIdOf }

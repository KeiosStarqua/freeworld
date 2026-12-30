// Browser-safe packet authentication for v1 and v2 envelopes.
// Bounds/domain/header checks run before signature verification; nothing is
// admitted to durable storage or local state until this succeeds.
import { authenticatedId, sha256Hex, toBytes } from '../../../freenet-client/src/packet.ts'
import type { SignedPacket, VerifiedPacket } from '../types.ts'

export class PacketVerifyError extends Error {
  code: string
  constructor(code: string, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'PacketVerifyError'
    this.code = code
  }
}

function fail(code: string): never {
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
] as const

type ActionTag = (typeof ACTION_TAGS)[number]
type CanonicalAction = { tag: ActionTag; [key: string]: unknown }

interface ParsedPacket {
  version: 1 | 2
  body: unknown[]
  author: string
  realm: string
  domain: string
  presence: boolean
}

export interface VerifyPacketOptions {
  context?: string
  domain?: string | null
  profile?: unknown
}

function byteLength(value: string): number {
  return toBytes(value).length
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

async function verifyEd25519(author: string, signature: string, message: string): Promise<void> {
  if (!HEX64.test(author)) fail('BAD_AUTHOR')
  if (!HEX128.test(signature)) fail('BAD_SIGNATURE')
  let key: CryptoKey | undefined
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
      key as CryptoKey,
      hexToBytes(signature),
      toBytes(message),
    )
  } catch {
    ok = false
  }
  if (!ok) fail('BAD_SIGNATURE')
}

function encodeJsonString(value: string): string {
  let out = '"'
  for (const ch of value) {
    const cp = ch.codePointAt(0) as number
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

export function canonicalJson(value: unknown): string {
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
    const record = value as Record<string, unknown>
    const keys = Object.keys(record).sort()
    return `{${keys
      .map((key) => `${encodeJsonString(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`
  }
  fail('BAD_BODY')
}

function isRealm(s: unknown): s is string {
  return (
    typeof s === 'string' &&
    s.length >= 1 &&
    s.length <= 64 &&
    /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)$/.test(s)
  )
}

function isItemRef(s: unknown): s is string {
  return isRealm(s)
}

function isMaterial(s: unknown): s is string {
  return typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,31}$/.test(s)
}

function allowedText(s: unknown, max: number): boolean {
  if (typeof s !== 'string') return false
  if (s.trim().length === 0) return false
  const chars = [...s]
  if (chars.length > max) return false
  return chars.every((ch) => /[\p{L}\p{N}]/u.test(ch) || " ,.'!?-+&()".includes(ch))
}

function canonicalText(value: unknown, max: number, optional: boolean): string {
  if (typeof value !== 'string') fail('BAD_ARGS')
  const normalized = value.normalize('NFC')
  const ok = optional
    ? normalized === '' || allowedText(normalized, max)
    : allowedText(normalized, max)
  if (!ok) fail('BAD_ARGS')
  return normalized
}

function checkString(value: unknown, predicate: (s: string) => boolean): string {
  if (typeof value !== 'string' || !predicate(value)) fail('BAD_ARGS')
  return value
}

function argString(args: unknown[], i: number): string {
  const v = args[i]
  if (typeof v !== 'string') fail('BAD_ARGS')
  return v
}

function argI32(args: unknown[], i: number): number {
  const v = args[i]
  if (!Number.isInteger(v) || (v as number) < -2147483648 || (v as number) > 2147483647) fail('BAD_ARGS')
  return v as number
}

function argU32(args: unknown[], i: number): number {
  const v = args[i]
  if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 0xffffffff) fail('BAD_ARGS')
  return v as number
}

function argU8(args: unknown[], i: number): number {
  const v = args[i]
  if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 255) fail('BAD_ARGS')
  return v as number
}

function argBool(args: unknown[], i: number): boolean {
  const v = args[i]
  if (typeof v !== 'boolean') fail('BAD_ARGS')
  return v
}

function canonicalAction(action: unknown): CanonicalAction {
  if (
    !action ||
    typeof action !== 'object' ||
    !(ACTION_TAGS as readonly unknown[]).includes((action as { tag?: unknown }).tag)
  ) {
    fail('BAD_ACTION')
  }
  const a = action as Record<string, unknown>
  const tag = a.tag as ActionTag
  switch (tag) {
    case 'name':
      return { tag: 'name', text: canonicalText(a.text, 20, false) }
    case 'gather':
      return { tag: 'gather', x: a.x, z: a.z }
    case 'craft':
      return { tag: 'craft', item: checkString(a.item, isItemRef) }
    case 'build':
      return {
        tag: 'build',
        x: a.x,
        z: a.z,
        kind: checkString(a.kind, isItemRef),
        label: canonicalText(a.label, 64, true),
      }
    case 'remove':
      return { tag: 'remove', x: a.x, z: a.z }
    case 'tend':
      return { tag: 'tend', x: a.x, z: a.z }
    case 'reap':
      return { tag: 'reap', x: a.x, z: a.z }
    case 'home':
      return { tag: 'home', x: a.x, z: a.z }
    case 'nation':
      return { tag: 'nation', name: canonicalText(a.name, 24, false) }
    case 'join':
      return { tag: 'join', owner: checkString(a.owner, (s) => HEX64.test(s)) }
    case 'law':
      return { tag: 'law', closed: a.closed }
    case 'leave':
      return { tag: 'leave' }
    case 'offer':
      return {
        tag: 'offer',
        give: checkString(a.give, isItemRef),
        n: a.n,
        want: checkString(a.want, isItemRef),
        count: a.count,
        title: canonicalText(a.title, 48, true),
      }
    case 'buy':
      return { tag: 'buy', order: checkString(a.order, (s) => HEX64.test(s)) }
    case 'cancel':
      return { tag: 'cancel', order: checkString(a.order, (s) => HEX64.test(s)) }
    case 'realm':
      return {
        tag: 'realm',
        name: canonicalText(a.name, 28, false),
        seed: a.seed,
        yield_rate: a.yield_rate,
        grow: a.grow,
        commons: a.commons,
      }
    case 'travel':
      return { tag: 'travel', x: a.x, z: a.z }
    case 'return':
      return { tag: 'return' }
    case 'design':
      return {
        tag: 'design',
        name: canonicalText(a.name, 22, false),
        style: a.style,
        material: checkString(a.material, isMaterial),
        amount: a.amount,
      }
    case 'note':
      return {
        tag: 'note',
        x: a.x,
        z: a.z,
        text: canonicalText(a.text, 80, false),
      }
    default:
      fail('BAD_ACTION')
  }
}

function actionArgs(action: CanonicalAction): unknown[] {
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

function parseAction(tag: string, args: unknown[]): CanonicalAction {
  if (!Array.isArray(args)) fail('BAD_ARGS')
  const exact = (n: number) => {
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
      if ((ACTION_TAGS as readonly string[]).includes(tag)) fail('BAD_ARGS')
      fail('BAD_ACTION')
  }
}

function parseOptionalId(value: unknown, code: string): string | null {
  if (value === null) return null
  if (typeof value === 'string' && HEX64.test(value)) return value
  fail(code)
}

function parseSeqValue(value: unknown): number {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value)) fail('BAD_SEQ')
  const seq = Number(value)
  if (!Number.isSafeInteger(seq) || seq < 1 || seq > 4294967295) fail('BAD_SEQ')
  return seq
}

async function profileIdOf(profile: unknown): Promise<string> {
  if (!profile || typeof profile !== 'object') fail('BAD_PROFILE')
  const p = profile as Record<string, unknown>
  if (p.rules_version !== 'freeworld-rules/v2') fail('BAD_PROFILE')
  if (p.terrain_version !== 1) fail('BAD_PROFILE')
  if (!['open', 'stewarded'].includes(p.profile_type as string)) fail('BAD_PROFILE')
  if (
    typeof p.atlas_namespace !== 'string' ||
    !/^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/.test(p.atlas_namespace)
  ) {
    fail('BAD_PROFILE')
  }
  for (const key of ['seed', 'yield_rate', 'grow'] as const) {
    const v = p[key]
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) fail('BAD_PROFILE')
  }
  const seed = p.seed as number
  const yieldRate = p.yield_rate as number
  const grow = p.grow as number
  if (seed > 0xffffffff) fail('BAD_PROFILE')
  if (yieldRate < 1 || yieldRate > 4) fail('BAD_PROFILE')
  if (grow < 1 || grow > 6) fail('BAD_PROFILE')
  if (typeof p.commons !== 'boolean') fail('BAD_PROFILE')
  const genesis = canonicalJson([
    'freeworld-genesis',
    2,
    p.rules_version,
    p.atlas_namespace,
    p.terrain_version,
    p.profile_type,
    seed,
    yieldRate,
    grow,
    p.commons,
  ])
  const genesisDigest = await sha256Hex(toBytes(genesis))
  return sha256Hex(
    toBytes(
      canonicalJson([
        'freeworld-profile',
        2,
        p.rules_version,
        p.atlas_namespace,
        p.terrain_version,
        p.profile_type,
        seed,
        yieldRate,
        grow,
        p.commons,
        genesisDigest,
      ]),
    ),
  )
}

function validateV1(packet: SignedPacket, expectedDomain: string | null): ParsedPacket {
  if (byteLength(packet.m) > 768) fail('TOO_LARGE')
  if (!HEX128.test(packet.s)) fail('INVALID_SIGNATURE')
  let body: unknown
  try {
    body = JSON.parse(packet.m)
  } catch {
    fail('BAD_BODY')
  }
  if (!Array.isArray(body) || body.length !== 5) fail('BAD_BODY')
  const [domain, author, realm, parent, action]: unknown[] = body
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
    const here = (action as Record<string, unknown>).Here
    if (
      !Array.isArray(here) ||
      here.length !== 3 ||
      !here.every((value) => Number.isInteger(value))
    ) {
      fail('BAD_ACTION')
    }
    const [x, z, yaw] = here as number[]
    const limit = /^freeworld\/v1\/ws1-/.test(domain) ? 104_857_500 : 7200
    if (
      x < -limit ||
      x > limit ||
      z < -limit ||
      z > limit ||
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

function validateV2(
  packet: SignedPacket,
  expectedDomain: string | null,
  context: string,
): ParsedPacket {
  if (byteLength(packet.m) > 2048) fail('TOO_LARGE')
  if (byteLength(JSON.stringify({ m: packet.m, s: packet.s })) > 4096) fail('TOO_LARGE')
  if (!HEX128.test(packet.s)) fail('BAD_SIGNATURE')
  let body: unknown
  try {
    body = JSON.parse(packet.m)
  } catch {
    fail('BAD_BODY')
  }
  if (!Array.isArray(body) || body.length !== 9) fail('BAD_BODY')
  const [
    version,
    domain,
    author,
    seqRaw,
    prevAuthorRaw,
    basisRaw,
    realmRaw,
    actionTag,
    actionArgsRaw,
  ]: unknown[] = body
  if (!Number.isInteger(version) || version !== 2) fail('BAD_BODY')
  if (typeof domain !== 'string') fail('BAD_BODY')
  if (expectedDomain) {
    if (domain !== expectedDomain) fail('BAD_DOMAIN')
  } else {
    const prefix = `freeworld/v2/${context}/`
    if (!domain.startsWith(prefix)) fail('BAD_DOMAIN')
  }
  if (!V2_CONTEXT_DOMAIN.test(domain)) fail('BAD_DOMAIN')
  if (typeof author !== 'string' || !HEX64.test(author)) fail('BAD_AUTHOR')
  const seq = parseSeqValue(seqRaw)
  const prevAuthor = parseOptionalId(prevAuthorRaw, 'BAD_PREV_AUTHOR')
  const basis = parseOptionalId(basisRaw, 'BAD_BASIS')
  if (prevAuthor === null && seq !== 1) fail('BAD_PREV_AUTHOR')
  if (prevAuthor !== null && seq < 2) fail('BAD_PREV_AUTHOR')
  if (basis === null && seq !== 1) fail('BAD_BASIS')
  if (!isRealm(realmRaw)) fail('BAD_REALM')
  const realm = realmRaw
  if (typeof actionTag !== 'string') fail('BAD_ACTION')
  if (!Array.isArray(actionArgsRaw)) fail('BAD_ARGS')
  const action = parseAction(actionTag, actionArgsRaw)
  const canonical = canonicalJson([
    2,
    domain,
    author,
    String(seq),
    prevAuthor,
    basis,
    realm,
    action.tag,
    actionArgs(action),
  ])
  if (byteLength(canonical) > 2048) fail('TOO_LARGE')
  if (canonical !== packet.m) fail('NON_CANONICAL')
  return { version: 2, body, author, realm, domain, presence: false }
}

export async function verifyPacket(
  packet: unknown,
  options: VerifyPacketOptions = {},
): Promise<VerifiedPacket> {
  if (
    !packet ||
    typeof packet !== 'object' ||
    typeof (packet as { m?: unknown }).m !== 'string' ||
    typeof (packet as { s?: unknown }).s !== 'string'
  ) {
    fail('INVALID_ENVELOPE')
  }
  const signed = packet as SignedPacket
  const context = options.context ?? 'intent'
  let expectedDomain = options.domain ?? null
  if (!expectedDomain && options.profile) {
    const id = await profileIdOf(options.profile)
    expectedDomain = `freeworld/v2/${context}/${id}`
  }
  let parsed: ParsedPacket | undefined
  try {
    const body: unknown = JSON.parse(signed.m)
    if (Array.isArray(body) && body.length === 9 && body[0] === 2) {
      parsed = validateV2(signed, expectedDomain, context)
    } else {
      parsed = validateV1(signed, expectedDomain)
    }
  } catch (error) {
    if (error instanceof PacketVerifyError) throw error
    fail('BAD_BODY')
  }
  if (!parsed) fail('BAD_BODY')
  await verifyEd25519(parsed.author, signed.s, signed.m)
  const id = await authenticatedId(signed)
  return { ...parsed, id }
}

export { profileIdOf }

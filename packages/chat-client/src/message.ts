// Signed chat message envelope. Chat is an ephemeral channel with its own
// signing context; it never enters durable state, roots, saves or exports.
import { bytesToHex, sha256Hex, toBytes } from '../../freenet-client/src/packet.ts'
import { hasControlChars, utf8Bytes } from '../../safety/src/text.ts'
import type {
  AuthorKey,
  ChatBody,
  ChatSample,
  SignedPacket,
  SigningIdentity,
  VerifiedChat,
} from '../../protocol-types/src/index.ts'

export const CHAT_VERSION = 1
export const MAX_CHAT_CHARS = 200
export const MAX_CHAT_TEXT_BYTES = 800
export const MAX_NAME_CHARS = 20
export const MAX_NAME_BYTES = 80
export const MAX_CHAT_BODY_BYTES = 1280
export const MAX_CHAT_PACKET_BYTES = 1536
const HEX64 = /^[0-9a-f]{64}$/

export class ChatError extends Error {
  code: string
  [key: string]: unknown
  constructor(code: string, extra: Record<string, unknown> = {}) {
    super(code)
    this.name = 'ChatError'
    this.code = code
    Object.assign(this, extra)
  }
}

export function chatContext(profileOrDomain: unknown): string {
  return 'freeworld/chat/' + String(profileOrDomain)
}

// Trim, NFC-normalise and bound a message. Control characters (including
// newlines and tabs) are rejected rather than silently stripped.
export function normalizeChatText(value: unknown): string {
  if (typeof value !== 'string') throw new ChatError('NOT_TEXT')
  if (hasControlChars(value)) throw new ChatError('CONTROL_CHARS')
  const text = value.normalize('NFC').trim()
  if (!text) throw new ChatError('EMPTY')
  if ([...text].length > MAX_CHAT_CHARS) throw new ChatError('TOO_LONG')
  if (utf8Bytes(text) > MAX_CHAT_TEXT_BYTES) throw new ChatError('TOO_LARGE')
  return text
}

export const fallbackName = (pk: unknown): string => 'Scout ' + String(pk).slice(0, 5)

export function normalizeChatName(value: unknown, pk: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return fallbackName(pk)
  if (hasControlChars(value)) throw new ChatError('BAD_NAME')
  const name = value.normalize('NFC').trim()
  if ([...name].length > MAX_NAME_CHARS || utf8Bytes(name) > MAX_NAME_BYTES) {
    throw new ChatError('BAD_NAME')
  }
  return name
}

export function isCanonicalChatSeq(seq: unknown): seq is string {
  return (
    typeof seq === 'string' &&
    /^[1-9][0-9]*$/.test(seq) &&
    Number.isSafeInteger(Number(seq))
  )
}

export function chatBody(
  context: string,
  author: AuthorKey,
  seq: string | number,
  name: string,
  text: string,
): string {
  const body: ChatBody = [
    CHAT_VERSION,
    context,
    author,
    String(seq),
    name,
    text,
  ]
  return JSON.stringify(body)
}

export function validateChatBody(m: unknown, expectedContext: string): ChatSample {
  if (typeof m !== 'string' || utf8Bytes(m) > MAX_CHAT_BODY_BYTES) {
    throw new ChatError('TOO_LARGE')
  }
  let body: unknown
  try {
    body = JSON.parse(m)
  } catch {
    throw new ChatError('BAD_BODY')
  }
  if (!Array.isArray(body) || body.length !== 6) throw new ChatError('BAD_BODY')
  const [version, context, author, seq, name, text] = body as unknown[]
  if (version !== CHAT_VERSION) throw new ChatError('BAD_VERSION')
  if (typeof context !== 'string' || context !== expectedContext) {
    throw new ChatError('BAD_CONTEXT')
  }
  if (typeof author !== 'string' || !HEX64.test(author)) throw new ChatError('BAD_AUTHOR')
  if (!isCanonicalChatSeq(seq)) throw new ChatError('BAD_SEQ')
  if (typeof name !== 'string' || typeof text !== 'string') throw new ChatError('BAD_BODY')
  const cleanName = normalizeChatName(name, author)
  const cleanText = normalizeChatText(text)
  if (cleanName !== name || cleanText !== text) throw new ChatError('NON_CANONICAL')
  if (chatBody(context, author, seq, name, text) !== m) throw new ChatError('NON_CANONICAL')
  return { version: CHAT_VERSION, context, author, seq, name, text }
}

export async function signChat(
  identity: SigningIdentity,
  context: string,
  { seq, name, text }: { seq: number; name?: string | null; text: string },
): Promise<SignedPacket> {
  const cleanText = normalizeChatText(text)
  const cleanName = normalizeChatName(name, identity.pk)
  if (!Number.isSafeInteger(seq) || seq < 1) throw new ChatError('BAD_SEQ')
  const m = chatBody(context, identity.pk, seq, cleanName, cleanText)
  const signature = await crypto.subtle.sign('Ed25519', identity.key, toBytes(m))
  return { m, s: bytesToHex(new Uint8Array(signature)) }
}

// Verify shape, bounds, canonical form and Ed25519 signature before display.
export async function verifyChat(packet: unknown, context: string): Promise<VerifiedChat> {
  if (!packet || typeof packet !== 'object') throw new ChatError('BAD_BODY')
  const record = packet as Record<string, unknown>
  if (typeof record.m !== 'string' || typeof record.s !== 'string') {
    throw new ChatError('BAD_BODY')
  }
  if (Object.keys(record).length !== 2) throw new ChatError('BAD_BODY')
  const m = record.m
  const s = record.s
  if (utf8Bytes(m) + s.length > MAX_CHAT_PACKET_BYTES) {
    throw new ChatError('TOO_LARGE')
  }
  if (!/^[0-9a-f]{128}$/.test(s)) throw new ChatError('BAD_SIGNATURE')
  const body = validateChatBody(m, context)
  let key: CryptoKey
  try {
    key = await crypto.subtle.importKey(
      'raw',
      Uint8Array.from(body.author.match(/.{2}/g)!.map((h) => parseInt(h, 16))),
      { name: 'Ed25519' },
      false,
      ['verify'],
    )
  } catch {
    throw new ChatError('BAD_AUTHOR')
  }
  let ok = false
  try {
    ok = await crypto.subtle.verify(
      'Ed25519',
      key,
      Uint8Array.from(s.match(/.{2}/g)!.map((h) => parseInt(h, 16))),
      toBytes(m),
    )
  } catch {
    ok = false
  }
  if (!ok) throw new ChatError('BAD_SIGNATURE')
  return { ...body, seqNum: Number(body.seq), id: await sha256Hex(toBytes(m)) }
}

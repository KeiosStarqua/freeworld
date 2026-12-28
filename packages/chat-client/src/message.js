// Signed chat message envelope. Chat is an ephemeral channel with its own
// signing context; it never enters durable state, roots, saves or exports.
import { bytesToHex, sha256Hex, toBytes } from '../../freenet-client/src/packet.js'
import { hasControlChars, utf8Bytes } from '../../safety/src/text.js'

export const CHAT_VERSION = 1
export const MAX_CHAT_CHARS = 200
export const MAX_CHAT_TEXT_BYTES = 800
export const MAX_NAME_CHARS = 20
export const MAX_NAME_BYTES = 80
export const MAX_CHAT_BODY_BYTES = 1280
export const MAX_CHAT_PACKET_BYTES = 1536
const HEX64 = /^[0-9a-f]{64}$/

export class ChatError extends Error {
  constructor(code, extra = {}) {
    super(code)
    this.name = 'ChatError'
    this.code = code
    Object.assign(this, extra)
  }
}

export function chatContext(profileOrDomain) {
  return 'freeworld/chat/' + String(profileOrDomain)
}

// Trim, NFC-normalise and bound a message. Control characters (including
// newlines and tabs) are rejected rather than silently stripped.
export function normalizeChatText(value) {
  if (typeof value !== 'string') throw new ChatError('NOT_TEXT')
  if (hasControlChars(value)) throw new ChatError('CONTROL_CHARS')
  const text = value.normalize('NFC').trim()
  if (!text) throw new ChatError('EMPTY')
  if ([...text].length > MAX_CHAT_CHARS) throw new ChatError('TOO_LONG')
  if (utf8Bytes(text) > MAX_CHAT_TEXT_BYTES) throw new ChatError('TOO_LARGE')
  return text
}

export const fallbackName = (pk) => 'Scout ' + String(pk).slice(0, 5)

export function normalizeChatName(value, pk) {
  if (typeof value !== 'string' || !value.trim()) return fallbackName(pk)
  if (hasControlChars(value)) throw new ChatError('BAD_NAME')
  const name = value.normalize('NFC').trim()
  if ([...name].length > MAX_NAME_CHARS || utf8Bytes(name) > MAX_NAME_BYTES) {
    throw new ChatError('BAD_NAME')
  }
  return name
}

export function isCanonicalChatSeq(seq) {
  return (
    typeof seq === 'string' &&
    /^[1-9][0-9]*$/.test(seq) &&
    Number.isSafeInteger(Number(seq))
  )
}

export function chatBody(context, author, seq, name, text) {
  return JSON.stringify([CHAT_VERSION, context, author, String(seq), name, text])
}

export function validateChatBody(m, expectedContext) {
  if (typeof m !== 'string' || utf8Bytes(m) > MAX_CHAT_BODY_BYTES) {
    throw new ChatError('TOO_LARGE')
  }
  let body
  try {
    body = JSON.parse(m)
  } catch {
    throw new ChatError('BAD_BODY')
  }
  if (!Array.isArray(body) || body.length !== 6) throw new ChatError('BAD_BODY')
  const [version, context, author, seq, name, text] = body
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
  return { version, context, author, seq, name, text }
}

export async function signChat(identity, context, { seq, name, text }) {
  const cleanText = normalizeChatText(text)
  const cleanName = normalizeChatName(name, identity.pk)
  if (!Number.isSafeInteger(seq) || seq < 1) throw new ChatError('BAD_SEQ')
  const m = chatBody(context, identity.pk, seq, cleanName, cleanText)
  const signature = await crypto.subtle.sign('Ed25519', identity.key, toBytes(m))
  return { m, s: bytesToHex(new Uint8Array(signature)) }
}

// Verify shape, bounds, canonical form and Ed25519 signature before display.
export async function verifyChat(packet, context) {
  if (!packet || typeof packet.m !== 'string' || typeof packet.s !== 'string') {
    throw new ChatError('BAD_BODY')
  }
  if (Object.keys(packet).length !== 2) throw new ChatError('BAD_BODY')
  if (utf8Bytes(packet.m) + packet.s.length > MAX_CHAT_PACKET_BYTES) {
    throw new ChatError('TOO_LARGE')
  }
  if (!/^[0-9a-f]{128}$/.test(packet.s)) throw new ChatError('BAD_SIGNATURE')
  const body = validateChatBody(packet.m, context)
  let key
  try {
    key = await crypto.subtle.importKey(
      'raw',
      Uint8Array.from(body.author.match(/.{2}/g).map((h) => parseInt(h, 16))),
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
      Uint8Array.from(packet.s.match(/.{2}/g).map((h) => parseInt(h, 16))),
      toBytes(packet.m),
    )
  } catch {
    ok = false
  }
  if (!ok) throw new ChatError('BAD_SIGNATURE')
  return { ...body, seqNum: Number(body.seq), id: await sha256Hex(toBytes(packet.m)) }
}

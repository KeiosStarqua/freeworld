// Bounded text helpers shared by local safety helpers. Untrusted output is
// rendered through text nodes; this module never builds markup strings.
export class SafetyError extends Error {
  code: string

  constructor(code: string, message: string = code) {
    super(message)
    this.name = 'SafetyError'
    this.code = code
  }
}

export interface TextOptions {
  maxChars?: number
  maxBytes?: number
  optional?: boolean
}

/** Minimal document surface needed to create text nodes (DOM `Document` satisfies it). */
export interface TextNodeDocument<N = unknown> {
  createTextNode(text: string): N
}

export const LIMITS = Object.freeze({
  name: 20,
  nation: 24,
  label: 64,
  title: 48,
  note: 80,
  design: 22,
  realm: 28,
  reportDetails: 280,
  token: 128,
  eventBodyBytes: 2048,
  eventEnvelopeBytes: 4096,
})

const encoder = new TextEncoder()
export const utf8Bytes = (value: string): number => encoder.encode(value).byteLength

export function hasControlChars(value: unknown): boolean {
  if (typeof value !== 'string') return true
  for (const ch of value) {
    const cp = ch.codePointAt(0) as number
    if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)) return true
  }
  return false
}

export function requireText(
  value: unknown,
  { maxChars = 280, maxBytes = 1024, optional = false }: TextOptions = {},
): string {
  if (typeof value !== 'string') throw new SafetyError('NOT_TEXT', 'Expected text')
  if (hasControlChars(value)) throw new SafetyError('CONTROL_CHARS', 'Control characters are not allowed')
  if (value.length === 0 && optional) return ''
  if (value.trim().length === 0) throw new SafetyError('EMPTY', 'Text cannot be empty')
  if ([...value].length > maxChars) throw new SafetyError('TOO_LONG', 'Text is too long')
  if (utf8Bytes(value) > maxBytes) throw new SafetyError('TOO_LARGE', 'Text is too large')
  return value.normalize('NFC')
}

export function normalizeDisplayText(value: unknown, opts?: TextOptions): string {
  return requireText(value, opts)
}

export function escapeHtml(value: unknown): string {
  if (typeof value !== 'string') throw new SafetyError('NOT_TEXT', 'Expected text')
  if (hasControlChars(value)) throw new SafetyError('CONTROL_CHARS', 'Control characters are not allowed')
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

// Prefer a DOM text node; never assign untrusted strings to innerHTML.
export function writeTextNode<N = unknown>(doc: TextNodeDocument<N> | null | undefined, text: unknown): N {
  if (!doc || typeof doc.createTextNode !== 'function') {
    throw new SafetyError('NO_DOCUMENT', 'A document is required')
  }
  return doc.createTextNode(String(text ?? ''))
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function assertExactKeys(
  value: unknown,
  allowed: readonly string[],
  code = 'BAD_SCHEMA',
): asserts value is Record<string, unknown> {
  if (!isPlainObject(value)) throw new SafetyError(code, 'Expected an object')
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new SafetyError(code, 'Unexpected field')
  }
}

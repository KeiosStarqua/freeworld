// Strict bounds and schema checks for imported maps and untrusted input.
import { assertExactKeys, hasControlChars, isPlainObject, requireText, SafetyError, utf8Bytes } from './text.ts'

export const MAX_IMPORT_BYTES = 8_000_000
export const MAX_IMPORT_EVENTS = 200_000
export const MAX_EVENT_BODY_BYTES = 2048
export const MAX_EVENT_ENVELOPE_BYTES = 4096
export const MAX_JSON_DEPTH = 16

function checkDepth(value: unknown, depth = 0): void {
  if (depth > MAX_JSON_DEPTH) throw new SafetyError('TOO_DEEP', 'Imported data is nested too deeply')
  if (Array.isArray(value)) {
    for (const item of value) checkDepth(item, depth + 1)
  } else if (isPlainObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new SafetyError('BAD_KEY', 'Unsafe object key')
      }
      if (hasControlChars(key)) throw new SafetyError('CONTROL_CHARS', 'Control characters are not allowed')
      checkDepth(item, depth + 1)
    }
  } else if (typeof value === 'string') {
    if (hasControlChars(value)) throw new SafetyError('CONTROL_CHARS', 'Control characters are not allowed')
    if (value.length > 4096) throw new SafetyError('TOO_LONG', 'String is too long')
  }
}

export interface MapImportEvent {
  m: string
  s: string
}

export interface MapImport {
  domain: string
  events: MapImportEvent[]
}

export function validateMapImport(text: unknown, { domain = null }: { domain?: string | null } = {}): MapImport {
  if (typeof text !== 'string') throw new SafetyError('NOT_TEXT', 'Expected map JSON text')
  if (utf8Bytes(text) > MAX_IMPORT_BYTES) throw new SafetyError('TOO_LARGE', 'Map is too large')
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new SafetyError('BAD_JSON', 'Map is not valid JSON')
  }
  if (!isPlainObject(data)) throw new SafetyError('BAD_SCHEMA', 'Expected an object')
  assertExactKeys(data, ['domain', 'events'], 'BAD_SCHEMA')
  const mapDomain = requireText(data.domain, { maxChars: 128, maxBytes: 256 })
  if (domain !== null && mapDomain !== domain) throw new SafetyError('BAD_DOMAIN', 'Wrong atlas')
  if (!Array.isArray(data.events)) throw new SafetyError('BAD_SCHEMA', 'Expected an events array')
  if (data.events.length > MAX_IMPORT_EVENTS) throw new SafetyError('TOO_LARGE', 'Too many events')
  const events = data.events.map((event: unknown): MapImportEvent => {
    assertExactKeys(event, ['m', 's'], 'BAD_EVENT')
    const m = requireText(event.m, { maxChars: MAX_EVENT_BODY_BYTES, maxBytes: MAX_EVENT_BODY_BYTES })
    const s = requireText(event.s, { maxChars: 128, maxBytes: 128 })
    if (utf8Bytes(m) + utf8Bytes(s) > MAX_EVENT_ENVELOPE_BYTES) {
      throw new SafetyError('TOO_LARGE', 'Event envelope is too large')
    }
    if (!/^[0-9a-f]{128}$/.test(s)) throw new SafetyError('BAD_SIGNATURE', 'Expected lowercase hex signature')
    let body: unknown
    try {
      body = JSON.parse(m)
    } catch {
      throw new SafetyError('BAD_EVENT', 'Malformed signed body')
    }
    if (!Array.isArray(body) || (body.length !== 5 && body.length !== 9)) {
      throw new SafetyError('BAD_EVENT', 'Unsupported signed body schema')
    }
    if (body.length === 5) {
      if (typeof body[0] !== 'string' || body[0] !== mapDomain) {
        throw new SafetyError('BAD_DOMAIN', 'Event domain mismatch')
      }
    } else if (body[0] !== 2 || typeof body[1] !== 'string' || body[1] !== mapDomain) {
      throw new SafetyError('BAD_DOMAIN', 'Event domain mismatch')
    }
    checkDepth(body)
    return { m, s }
  })
  return { domain: mapDomain, events }
}

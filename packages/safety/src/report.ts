// User-authored report creation and redacted export. Nothing here uploads or
// transmits automatically; callers must present an explicit local export.
import { assertExactKeys, isPlainObject, requireText, SafetyError, utf8Bytes } from './text.ts'
import { CATEGORIES, REASON_CODES } from './moderation.ts'
import type { ModerationCategory } from './moderation.ts'

export const MAX_REPORT_BYTES = 16384
const HEX64 = /^[0-9a-f]{64}$/
const SENSITIVE_KEY = /key|secret|token|cookie|passw|traveler|jwk|session|auth|email|ip|address|path|telemetry/i
const SENSITIVE_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /"kty"\s*:/,
  /"d"\s*:\s*"/,
  /passphrase\s*[:=]/i,
  /session(?:id)?\s*[:=]/i,
  /cookie\s*[:=]/i,
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /\b(?:\d{1,3}\.){3}\d{1,3}\b/,
]

export interface LocalReport {
  version: 1
  reporterPk: string
  category: ModerationCategory
  reasonCode: string
  subjectId: string
  details: string
}

export function createLocalReport(input: unknown): LocalReport {
  assertExactKeys(
    input,
    ['version', 'reporterPk', 'category', 'reasonCode', 'subjectId', 'details'],
    'BAD_REPORT',
  )
  if (input.version !== 1) throw new SafetyError('BAD_VERSION', 'Unsupported report version')
  if (typeof input.reporterPk !== 'string' || !HEX64.test(input.reporterPk)) {
    throw new SafetyError('BAD_REPORTER', 'Expected 64-hex reporter public ID')
  }
  const category = input.category as ModerationCategory
  if (!CATEGORIES.includes(category)) throw new SafetyError('BAD_CATEGORY', 'Unknown category')
  if (!(REASON_CODES[category] as readonly unknown[]).includes(input.reasonCode)) {
    throw new SafetyError('BAD_REASON', 'Reason code does not match category')
  }
  const subjectId = requireText(input.subjectId, { maxChars: 128, maxBytes: 256 })
  const details = input.details === undefined || input.details === ''
    ? ''
    : requireText(input.details, { maxChars: 280, maxBytes: 1120, optional: true })
  return {
    version: 1,
    reporterPk: input.reporterPk,
    category,
    reasonCode: input.reasonCode as string,
    subjectId,
    details,
  }
}

export function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactValue)
  if (!isPlainObject(value)) {
    if (typeof value === 'string' && SENSITIVE_PATTERNS.some((re) => re.test(value))) return '[redacted]'
    return value
  }
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_KEY.test(key)) continue
    if (typeof item === 'string' && SENSITIVE_PATTERNS.some((re) => re.test(item))) continue
    out[key] = redactValue(item)
  }
  return out
}

// Redacted by default: free-text details, reporter ID and evidence are omitted.
export function exportReport(
  report: unknown,
  { redact = true, includeDetails = false }: { redact?: boolean; includeDetails?: boolean } = {},
): string {
  const local = createLocalReport(report)
  const payload = redact
    ? {
        version: 1,
        category: local.category,
        reasonCode: local.reasonCode,
        subjectId: local.subjectId,
        redacted: true,
      }
    : {
        version: 1,
        category: local.category,
        reasonCode: local.reasonCode,
        subjectId: local.subjectId,
        reporterPk: local.reporterPk,
        ...(includeDetails && local.details ? { details: local.details } : {}),
        redacted: false,
      }
  const json = JSON.stringify(payload)
  if (utf8Bytes(json) > MAX_REPORT_BYTES) throw new SafetyError('TOO_LARGE', 'Report export is too large')
  return json
}

export function containsSensitiveData(value: unknown): boolean {
  const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? '')
  return SENSITIVE_PATTERNS.some((re) => re.test(text)) || /"(?:traveler|privateKey|cookie|session|report|telemetry)"\s*:/.test(text)
}

// Public atlas export is a whitelist: only domain and validated events survive.
export function sanitizeMapExport(data: unknown): string {
  const parsed = typeof data === 'string' ? JSON.parse(data) : data
  if (!isPlainObject(parsed)) throw new SafetyError('BAD_MAP', 'Expected an atlas export object')
  const domain = requireText(parsed.domain, { maxChars: 128, maxBytes: 256 })
  if (!Array.isArray(parsed.events)) throw new SafetyError('BAD_MAP', 'Expected an events array')
  const events = parsed.events.map((event: unknown) => {
    if (!isPlainObject(event)) throw new SafetyError('BAD_MAP', 'Expected an event object')
    return {
      m: requireText(event.m, { maxChars: 2048, maxBytes: 2048 }),
      s: requireText(event.s, { maxChars: 128, maxBytes: 128 }),
    }
  })
  const out = JSON.stringify({ domain, events })
  if (containsSensitiveData(out)) throw new SafetyError('SENSITIVE_DATA', 'Refusing to export private data')
  return out
}

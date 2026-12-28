// Pure, client-side moderation record validation and visibility projection.
// Signed authority lives in contracts/legacy-world/src/v2/governance.rs; this module only validates
// shapes and filters already-verified records at render/search time.
import { assertExactKeys, isPlainObject, requireText, SafetyError } from './text.ts'

export const MODERATION_VERSION = 1

export type ModerationCategory =
  | 'harassment'
  | 'spam'
  | 'impersonation'
  | 'fraud'
  | 'off_topic'
  | 'other'

export type AppealGround =
  | 'mistaken_identity'
  | 'context_missing'
  | 'already_resolved'
  | 'policy_misapplied'

export type ModerationScope = { kind: 'atlas' } | { kind: 'nation'; id: string }

export interface ModerationDecision {
  version: 1
  decisionId: string
  moderator: string
  scope: ModerationScope
  subjectId: string
  category: ModerationCategory
  reasonCode: string
  policyRevision: number
  reversalOf: string | null
}

export interface Appeal {
  version: 1
  appealId: string
  decisionId: string
  appellant: string
  ground: AppealGround
  policyRevision: number
}

export interface VisibilityHistoryEntry {
  decisionId: string
  subjectId: string
  scope: ModerationScope
  reversalOf: string | null
  active: boolean
}

export interface VisibilityIndex {
  valid: Map<string, ModerationDecision>
  hiddenSubjects: Set<string>
  hiddenByKey: Map<string, { decision: ModerationDecision; key: string }>
  history: VisibilityHistoryEntry[]
  isHidden(subjectId: string, scopeInput?: unknown): boolean
}
export const MAX_LOCAL_FREE_TEXT_CHARS = 280
export const CATEGORIES: readonly ModerationCategory[] = Object.freeze([
  'harassment',
  'spam',
  'impersonation',
  'fraud',
  'off_topic',
  'other',
])
export const REASON_CODES: Readonly<Record<ModerationCategory, readonly string[]>> = Object.freeze({
  harassment: ['targeted_abuse', 'threats', 'sexual_content'],
  spam: ['repetition', 'unsolicited_ads', 'link_farming'],
  impersonation: ['name_imitation', 'key_claim'],
  fraud: ['fake_trade', 'scam_listing'],
  off_topic: ['wrong_place'],
  other: ['policy_review'],
})
export const APPEAL_GROUNDS: readonly AppealGround[] = Object.freeze([
  'mistaken_identity',
  'context_missing',
  'already_resolved',
  'policy_misapplied',
])
const HEX64 = /^[0-9a-f]{64}$/

const scopeId = (scope: ModerationScope): string | undefined => (scope.kind === 'nation' ? scope.id : undefined)

export function reasonCodesFor(category: string): string[] {
  return [...(REASON_CODES[category as ModerationCategory] || [])]
}

export function normalizeScope(scope: unknown): ModerationScope {
  if (scope === 'atlas' || (isPlainObject(scope) && scope.kind === 'atlas' && !scope.id)) {
    return { kind: 'atlas' }
  }
  if (isPlainObject(scope) && scope.kind === 'nation') {
    assertExactKeys(scope, ['kind', 'id'], 'BAD_SCOPE')
    return { kind: 'nation', id: requireText(scope.id, { maxChars: 64, maxBytes: 128 }) }
  }
  throw new SafetyError('BAD_SCOPE', 'Unknown moderation scope')
}

export function validateModerationDecision(decision: unknown): ModerationDecision {
  // Replicated decisions carry machine codes only; avoidable free text stays local.
  assertExactKeys(
    decision,
    [
      'version', 'decisionId', 'moderator', 'scope', 'subjectId', 'category',
      'reasonCode', 'policyRevision', 'reversalOf',
    ],
    'BAD_DECISION',
  )
  if (decision.version !== MODERATION_VERSION) throw new SafetyError('BAD_VERSION', 'Unsupported version')
  if (typeof decision.decisionId !== 'string' || !HEX64.test(decision.decisionId)) {
    throw new SafetyError('BAD_DECISION_ID', 'Expected 64-hex decision ID')
  }
  if (typeof decision.moderator !== 'string' || !HEX64.test(decision.moderator)) {
    throw new SafetyError('BAD_MODERATOR', 'Expected 64-hex moderator key')
  }
  const scope = normalizeScope(decision.scope)
  const subjectId = requireText(decision.subjectId, { maxChars: 128, maxBytes: 256 })
  const category = decision.category as ModerationCategory
  if (!CATEGORIES.includes(category)) throw new SafetyError('BAD_CATEGORY', 'Unknown category')
  if (!(REASON_CODES[category] as readonly unknown[]).includes(decision.reasonCode)) {
    throw new SafetyError('BAD_REASON', 'Reason code does not match category')
  }
  if (!Number.isInteger(decision.policyRevision) || (decision.policyRevision as number) < 0) {
    throw new SafetyError('BAD_REVISION', 'Invalid policy revision')
  }
  let reversalOf: string | null = null
  if (decision.reversalOf !== null && decision.reversalOf !== undefined) {
    if (typeof decision.reversalOf !== 'string' || !HEX64.test(decision.reversalOf)) {
      throw new SafetyError('BAD_REVERSAL', 'Expected 64-hex reversal reference')
    }
    reversalOf = decision.reversalOf
  }
  return {
    version: MODERATION_VERSION,
    decisionId: decision.decisionId,
    moderator: decision.moderator,
    scope,
    subjectId,
    category,
    reasonCode: decision.reasonCode as string,
    policyRevision: decision.policyRevision as number,
    reversalOf,
  }
}

export function validateAppeal(appeal: unknown): Appeal {
  assertExactKeys(
    appeal,
    ['version', 'appealId', 'decisionId', 'appellant', 'ground', 'policyRevision'],
    'BAD_APPEAL',
  )
  if (appeal.version !== MODERATION_VERSION) throw new SafetyError('BAD_VERSION', 'Unsupported version')
  for (const key of ['appealId', 'decisionId', 'appellant']) {
    if (typeof appeal[key] !== 'string' || !HEX64.test(appeal[key])) {
      throw new SafetyError('BAD_APPEAL', `Expected 64-hex ${key}`)
    }
  }
  if (!APPEAL_GROUNDS.includes(appeal.ground as AppealGround)) throw new SafetyError('BAD_GROUND', 'Unknown appeal ground')
  if (!Number.isInteger(appeal.policyRevision) || (appeal.policyRevision as number) < 0) {
    throw new SafetyError('BAD_REVISION', 'Invalid policy revision')
  }
  return {
    version: MODERATION_VERSION,
    appealId: appeal.appealId as string,
    decisionId: appeal.decisionId as string,
    appellant: appeal.appellant as string,
    ground: appeal.ground as AppealGround,
    policyRevision: appeal.policyRevision as number,
  }
}

// Decisions form reversal chains. A reversal without a live target is ignored;
// effective hidden subjects are derived after resolving each chain from its tail.
export function buildVisibilityIndex(
  decisions: Iterable<unknown>,
  { policyRevisions = null }: { policyRevisions?: ReadonlyMap<string, number> | null } = {},
): VisibilityIndex {
  const valid = new Map<string, ModerationDecision>()
  for (const raw of decisions) {
    const decision = validateModerationDecision(raw)
    if (
      policyRevisions &&
      policyRevisions.get(decision.scope.kind === 'atlas' ? 'atlas' : `nation:${decision.scope.id}`) !==
        decision.policyRevision
    ) {
      continue
    }
    if (!valid.has(decision.decisionId)) valid.set(decision.decisionId, decision)
  }
  const childOf = new Map<string, string[]>()
  for (const decision of [...valid.values()].sort((a, b) =>
    a.decisionId < b.decisionId ? -1 : a.decisionId > b.decisionId ? 1 : 0,
  )) {
    if (decision.reversalOf) {
      const target = valid.get(decision.reversalOf)
      if (!target || target.subjectId !== decision.subjectId || target.scope.kind !== decision.scope.kind ||
          scopeId(target.scope) !== scopeId(decision.scope)) continue
      if (!childOf.has(decision.reversalOf)) childOf.set(decision.reversalOf, [])
      ;(childOf.get(decision.reversalOf) as string[]).push(decision.decisionId)
    }
  }
  const activeCache = new Map<string, boolean>()
  const isActive = (id: string, seen: Set<string> = new Set()): boolean => {
    const cached = activeCache.get(id)
    if (cached !== undefined) return cached
    if (seen.has(id)) return false
    const nextSeen = new Set(seen)
    nextSeen.add(id)
    const children = childOf.get(id)
    const active = !children || !children.some((child) => isActive(child, nextSeen))
    activeCache.set(id, active)
    return active
  }
  const scopeKey = (scope: ModerationScope, subjectId: string): string =>
    `${scope.kind}:${scope.kind === 'atlas' ? '' : (scope.id ?? '')}:${subjectId}`
  const hidden = new Map<string, { decision: ModerationDecision; key: string }>()
  const history: VisibilityHistoryEntry[] = []
  for (const decision of [...valid.values()].sort((a, b) =>
    a.decisionId < b.decisionId ? -1 : a.decisionId > b.decisionId ? 1 : 0,
  )) {
    const active = isActive(decision.decisionId)
    history.push({
      decisionId: decision.decisionId,
      subjectId: decision.subjectId,
      scope: decision.scope,
      reversalOf: decision.reversalOf,
      active,
    })
    if (!decision.reversalOf && active) {
      const key = scopeKey(decision.scope, decision.subjectId)
      hidden.set(key, { decision, key })
    }
  }
  const hiddenSubjects = new Set<string>()
  for (const { decision } of hidden.values()) {
    if (decision.scope.kind === 'atlas') hiddenSubjects.add(decision.subjectId)
  }
  const resolveScope = (input: unknown): ModerationScope => {
    if (
      input &&
      typeof input === 'object' &&
      !Array.isArray(input) &&
      !Object.hasOwn(input, 'kind') &&
      Object.hasOwn(input, 'scope')
    ) {
      return normalizeScope((input as { scope?: unknown }).scope ?? 'atlas')
    }
    return normalizeScope(input ?? 'atlas')
  }
  return {
    valid,
    hiddenSubjects,
    hiddenByKey: hidden,
    history,
    isHidden: (subjectId: string, scopeInput?: unknown): boolean => {
      const scope = resolveScope(scopeInput)
      if (hidden.has(scopeKey(scope, subjectId))) return true
      if (scope.kind === 'nation' && hidden.has(scopeKey({ kind: 'atlas' }, subjectId))) {
        return true
      }
      return false
    },
  }
}

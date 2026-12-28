// Pure, client-side moderation record validation and visibility projection.
// Signed authority lives in contracts/legacy-world/src/v2/governance.rs; this module only validates
// shapes and filters already-verified records at render/search time.
import { assertExactKeys, isPlainObject, requireText, SafetyError } from './text.ts'

export const MODERATION_VERSION = 1
export const MAX_LOCAL_FREE_TEXT_CHARS = 280
export const CATEGORIES = Object.freeze([
  'harassment',
  'spam',
  'impersonation',
  'fraud',
  'off_topic',
  'other',
])
export const REASON_CODES = Object.freeze({
  harassment: ['targeted_abuse', 'threats', 'sexual_content'],
  spam: ['repetition', 'unsolicited_ads', 'link_farming'],
  impersonation: ['name_imitation', 'key_claim'],
  fraud: ['fake_trade', 'scam_listing'],
  off_topic: ['wrong_place'],
  other: ['policy_review'],
})
export const APPEAL_GROUNDS = Object.freeze([
  'mistaken_identity',
  'context_missing',
  'already_resolved',
  'policy_misapplied',
])
const HEX64 = /^[0-9a-f]{64}$/

export function reasonCodesFor(category) {
  return [...(REASON_CODES[category] || [])]
}

export function normalizeScope(scope) {
  if (scope === 'atlas' || (isPlainObject(scope) && scope.kind === 'atlas' && !scope.id)) {
    return { kind: 'atlas' }
  }
  if (isPlainObject(scope) && scope.kind === 'nation') {
    assertExactKeys(scope, ['kind', 'id'], 'BAD_SCOPE')
    return { kind: 'nation', id: requireText(scope.id, { maxChars: 64, maxBytes: 128 }) }
  }
  throw new SafetyError('BAD_SCOPE', 'Unknown moderation scope')
}

export function validateModerationDecision(decision) {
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
  if (!CATEGORIES.includes(decision.category)) throw new SafetyError('BAD_CATEGORY', 'Unknown category')
  if (!REASON_CODES[decision.category].includes(decision.reasonCode)) {
    throw new SafetyError('BAD_REASON', 'Reason code does not match category')
  }
  if (!Number.isInteger(decision.policyRevision) || decision.policyRevision < 0) {
    throw new SafetyError('BAD_REVISION', 'Invalid policy revision')
  }
  let reversalOf = null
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
    category: decision.category,
    reasonCode: decision.reasonCode,
    policyRevision: decision.policyRevision,
    reversalOf,
  }
}

export function validateAppeal(appeal) {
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
  if (!APPEAL_GROUNDS.includes(appeal.ground)) throw new SafetyError('BAD_GROUND', 'Unknown appeal ground')
  if (!Number.isInteger(appeal.policyRevision) || appeal.policyRevision < 0) {
    throw new SafetyError('BAD_REVISION', 'Invalid policy revision')
  }
  return {
    version: MODERATION_VERSION,
    appealId: appeal.appealId,
    decisionId: appeal.decisionId,
    appellant: appeal.appellant,
    ground: appeal.ground,
    policyRevision: appeal.policyRevision,
  }
}

// Decisions form reversal chains. A reversal without a live target is ignored;
// effective hidden subjects are derived after resolving each chain from its tail.
export function buildVisibilityIndex(decisions, { policyRevisions = null } = {}) {
  const valid = new Map()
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
  const childOf = new Map()
  for (const decision of [...valid.values()].sort((a, b) =>
    a.decisionId < b.decisionId ? -1 : a.decisionId > b.decisionId ? 1 : 0,
  )) {
    if (decision.reversalOf) {
      const target = valid.get(decision.reversalOf)
      if (!target || target.subjectId !== decision.subjectId || target.scope.kind !== decision.scope.kind ||
          target.scope.id !== decision.scope.id) continue
      if (!childOf.has(decision.reversalOf)) childOf.set(decision.reversalOf, [])
      childOf.get(decision.reversalOf).push(decision.decisionId)
    }
  }
  const activeCache = new Map()
  const isActive = (id, seen = new Set()) => {
    if (activeCache.has(id)) return activeCache.get(id)
    if (seen.has(id)) return false
    const nextSeen = new Set(seen)
    nextSeen.add(id)
    const children = childOf.get(id)
    const active = !children || !children.some((child) => isActive(child, nextSeen))
    activeCache.set(id, active)
    return active
  }
  const scopeKey = (scope, subjectId) =>
    `${scope.kind}:${scope.kind === 'atlas' ? '' : (scope.id ?? '')}:${subjectId}`
  const hidden = new Map()
  const history = []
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
  const hiddenSubjects = new Set()
  for (const { decision } of hidden.values()) {
    if (decision.scope.kind === 'atlas') hiddenSubjects.add(decision.subjectId)
  }
  const resolveScope = (input) => {
    if (
      input &&
      typeof input === 'object' &&
      !Array.isArray(input) &&
      !Object.hasOwn(input, 'kind') &&
      Object.hasOwn(input, 'scope')
    ) {
      return normalizeScope(input.scope ?? 'atlas')
    }
    return normalizeScope(input ?? 'atlas')
  }
  return {
    valid,
    hiddenSubjects,
    hiddenByKey: hidden,
    history,
    isHidden: (subjectId, scopeInput) => {
      const scope = resolveScope(scopeInput)
      if (hidden.has(scopeKey(scope, subjectId))) return true
      if (scope.kind === 'nation' && hidden.has(scopeKey({ kind: 'atlas' }, subjectId))) {
        return true
      }
      return false
    },
  }
}

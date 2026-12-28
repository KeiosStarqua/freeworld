// Test-only JS mirror of contracts/legacy-world/src/v2/governance.rs. Production authority remains
// Rust; this mirror lets Node verify P07 behavior while Rust builds are blocked.
import crypto from 'node:crypto'
import { canonicalJson, profileId, signingDomain } from '../v2/codec.mjs'

export const GOVERNANCE_VERSION = 1
export const MAX_BODY_BYTES = 2048
export const MAX_OPEN_OFFERS_PER_PLAYER = 8
export const MAX_INVITES_PER_NATION = 32

export class GovernanceError extends Error {
  constructor(code, message = code) {
    super(message)
    this.name = 'GovernanceError'
    this.code = code
  }
}

export const PERMISSION_SCOPES = Object.freeze({
  personal: 'personal_preferences',
  building: 'village_building_access',
  display: 'atlas_display_policy',
  admission: 'operator_admission',
})

export const PERMISSIONS = Object.freeze([
  'edit_own_preferences',
  'enter_open_land',
  'enter_members_land',
  'build_open_land',
  'build_members_land',
  'set_land_access',
  'set_join_policy',
  'issue_invite',
  'revoke_invite',
  'remove_member',
  'appoint_moderator',
  'revoke_moderator',
  'hide_content',
  'reverse_decision',
  'file_appeal',
  'transfer_items',
  'rewrite_history',
  'sign_as_player',
  'confiscate_escrow',
  'erase_history_bytes',
])

export const PERMISSION_SCOPE = Object.freeze({
  edit_own_preferences: PERMISSION_SCOPES.personal,
  enter_open_land: PERMISSION_SCOPES.building,
  enter_members_land: PERMISSION_SCOPES.building,
  build_open_land: PERMISSION_SCOPES.building,
  build_members_land: PERMISSION_SCOPES.building,
  set_land_access: PERMISSION_SCOPES.admission,
  set_join_policy: PERMISSION_SCOPES.admission,
  issue_invite: PERMISSION_SCOPES.admission,
  revoke_invite: PERMISSION_SCOPES.admission,
  remove_member: PERMISSION_SCOPES.admission,
  appoint_moderator: PERMISSION_SCOPES.admission,
  revoke_moderator: PERMISSION_SCOPES.admission,
  hide_content: PERMISSION_SCOPES.display,
  reverse_decision: PERMISSION_SCOPES.display,
  file_appeal: PERMISSION_SCOPES.personal,
  transfer_items: PERMISSION_SCOPES.display,
  rewrite_history: PERMISSION_SCOPES.display,
  sign_as_player: PERMISSION_SCOPES.display,
  confiscate_escrow: PERMISSION_SCOPES.display,
  erase_history_bytes: PERMISSION_SCOPES.display,
})

const MATRIX = {
  visitor: new Set(['edit_own_preferences', 'enter_open_land', 'build_open_land', 'file_appeal']),
  resident: new Set([
    'edit_own_preferences', 'enter_open_land', 'enter_members_land',
    'build_open_land', 'build_members_land', 'file_appeal',
  ]),
  founder: new Set([
    'edit_own_preferences', 'enter_open_land', 'enter_members_land',
    'build_open_land', 'build_members_land', 'set_land_access', 'set_join_policy',
    'issue_invite', 'revoke_invite', 'remove_member', 'appoint_moderator',
    'revoke_moderator', 'hide_content', 'reverse_decision', 'file_appeal',
  ]),
  appointed_moderator: new Set([
    'edit_own_preferences', 'enter_open_land', 'build_open_land',
    'hide_content', 'reverse_decision', 'file_appeal',
  ]),
}

export function allowed(role, permission) {
  if (!Object.hasOwn(MATRIX, role)) throw new GovernanceError('BAD_ROLE')
  if (!PERMISSIONS.includes(permission)) throw new GovernanceError('BAD_PERMISSION')
  return MATRIX[role].has(permission)
}

export function permissionMatrix() {
  const out = {}
  for (const role of Object.keys(MATRIX)) {
    out[role] = Object.fromEntries(PERMISSIONS.map((p) => [p, MATRIX[role].has(p)]))
  }
  return out
}

// Runtime union: founder/moderator prefs stack with whatever membership grants.
export function allowedForActor({ membership = 'visitor', moderator = false }, permission) {
  if (allowed('founder', permission) && membership === 'founder') return true
  if (allowed('resident', permission) && (membership === 'resident' || membership === 'founder')) return true
  if (allowed('visitor', permission)) return true
  if (moderator && (permission === 'hide_content' || permission === 'reverse_decision')) return true
  return false
}

export function publicationCost(kind) {
  const costs = { name: 1, nation: 4, offer: 2, realm: 6, design: 3, note: 1 }
  if (!Object.hasOwn(costs, kind)) throw new GovernanceError('BAD_PUBLICATION')
  return costs[kind]
}

export function sybilHonesty(profileType) {
  return {
    profileType,
    pseudonymsAllowed: true,
    multipleKeysAllowed: true,
    deviceFingerprintUsedAsProof: false,
    localFiltering: true,
    perAuthorAuthRules: true,
    oneOutstandingInvitePerTarget: true,
    cappedOpenOffers: MAX_OPEN_OFFERS_PER_PLAYER,
    publicationCosts: true,
    stewardInvitedSeatQuota: profileType === 'stewarded',
    humanUniquenessPromised: false,
    selfTransfersCountForReputation: false,
    stateBearingActionsLimited: true,
  }
}

export function normalizeNationPolicy() {
  return { landAccess: 'open', joinPolicy: 'open', revision: 1 }
}

export function setLandAccess(policy, isFounder, value) {
  if (!isFounder) throw new GovernanceError('ONLY_FOUNDER')
  if (!['open', 'members'].includes(value)) throw new GovernanceError('BAD_LAND_ACCESS')
  if (policy.landAccess !== value) {
    policy.landAccess = value
    policy.revision += 1
  }
  return policy
}

export function setJoinPolicy(policy, isFounder, value) {
  if (!isFounder) throw new GovernanceError('ONLY_FOUNDER')
  if (!['open', 'invite'].includes(value)) throw new GovernanceError('BAD_JOIN_POLICY')
  if (policy.joinPolicy !== value) {
    policy.joinPolicy = value
    policy.revision += 1
  }
  return policy
}

export class InviteBook {
  constructor(policy) {
    this.policy = policy
    this.invites = new Map()
  }

  issue({ id, nation, target, issuedByFounder = true }) {
    if (!issuedByFounder) throw new GovernanceError('ONLY_FOUNDER')
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) throw new GovernanceError('BAD_INVITE_ID')
    if (typeof target !== 'string' || !/^[0-9a-f]{64}$/.test(target)) throw new GovernanceError('BAD_TARGET')
    if (this.invites.has(id)) throw new GovernanceError('INVITE_ID_EXISTS')
    if (this.invites.size >= MAX_INVITES_PER_NATION) throw new GovernanceError('INVITE_LIMIT')
    for (const invite of this.invites.values()) {
      if (!invite.consumed && invite.nation === nation && invite.target === target) {
        throw new GovernanceError('OUTSTANDING_INVITE_EXISTS')
      }
    }
    const invite = {
      id,
      nation,
      target,
      policyRevision: this.policy.revision,
      consumed: false,
      consumedBy: null,
    }
    this.invites.set(id, invite)
    return { ...invite }
  }

  consume({ id, nation, actor, currentRevision = this.policy.revision }) {
    const invite = this.invites.get(id)
    if (!invite) throw new GovernanceError('UNKNOWN_INVITE')
    if (invite.consumed) throw new GovernanceError('INVITE_REUSED')
    if (invite.nation !== nation) throw new GovernanceError('INVITE_WRONG_NATION')
    if (invite.target !== actor) throw new GovernanceError('INVITE_WRONG_TARGET')
    if (invite.policyRevision !== currentRevision) throw new GovernanceError('INVITE_EXPIRED')
    invite.consumed = true
    invite.consumedBy = actor
    return { ...invite }
  }

  revoke(id, issuedByFounder = true) {
    if (!issuedByFounder) throw new GovernanceError('ONLY_FOUNDER')
    const invite = this.invites.get(id)
    if (!invite) throw new GovernanceError('UNKNOWN_INVITE')
    invite.consumed = true
    return true
  }
}

export class NationState {
  constructor({ id, founder }) {
    this.id = id
    this.founder = founder
    this.policy = normalizeNationPolicy()
    this.invites = new InviteBook(this.policy)
    this.members = new Map([[founder, { pk: founder, status: 'active' }]])
    this.appointments = new Map()
  }

  roleOf(pk, activeModerator = false) {
    const member = this.members.get(pk)
    if (pk === this.founder) return 'founder'
    if (activeModerator) return 'appointed_moderator'
    if (member?.status === 'active') return 'resident'
    return 'visitor'
  }

  isActiveMember(pk) {
    return pk === this.founder || this.members.get(pk)?.status === 'active'
  }

  canEnterLand(pk) {
    return this.policy.landAccess === 'open' || this.isActiveMember(pk)
  }

  canBuildOnLand(pk) {
    return this.canEnterLand(pk)
  }

  join(actor, { inviteId = null } = {}) {
    if (this.isActiveMember(actor)) throw new GovernanceError('ALREADY_MEMBER')
    if (this.policy.joinPolicy === 'invite') {
      if (!inviteId) throw new GovernanceError('INVITE_REQUIRED')
      this.invites.consume({ id: inviteId, nation: this.id, actor })
    }
    this.members.set(actor, { pk: actor, status: 'active' })
    return true
  }

  leave(actor) {
    if (actor === this.founder) throw new GovernanceError('FOUNDER_CANNOT_LEAVE')
    const member = this.members.get(actor)
    if (!member || member.status !== 'active') throw new GovernanceError('NOT_MEMBER')
    member.status = 'left'
    return true
  }

  removeMember(founder, actor) {
    if (founder !== this.founder) throw new GovernanceError('ONLY_FOUNDER')
    if (actor === this.founder) throw new GovernanceError('FOUNDER_IMMUTABLE')
    const member = this.members.get(actor)
    if (!member || member.status !== 'active') throw new GovernanceError('NOT_MEMBER')
    member.status = 'removed'
    return true
  }
}


export class ClaimBook {
  constructor() {
    this.claims = new Map()
  }

  claim({ id, owner, key }) {
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) throw new GovernanceError('BAD_CLAIM_ID')
    if (typeof owner !== 'string' || !/^[0-9a-f]{64}$/.test(owner)) throw new GovernanceError('BAD_CLAIM_OWNER')
    if (typeof key !== 'string' || key.length === 0 || key.length > 128) throw new GovernanceError('BAD_CLAIM_KEY')
    const existing = this.claims.get(key)
    if (existing) {
      if (existing.id === id && existing.owner === owner) return { ...existing }
      throw new GovernanceError('OVERLAPPING_CLAIM')
    }
    const record = { id, owner, key }
    this.claims.set(key, record)
    return { ...record }
  }

  resolveOrdered(claims) {
    const outcomes = new Map()
    for (const c of [...claims].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      try {
        this.claim(c)
        outcomes.set(c.id, 'applied')
      } catch (error) {
        outcomes.set(c.id, error.code)
      }
    }
    return { claims: new Map(this.claims), outcomes }
  }
}

export const ASSET_KINDS = Object.freeze(['crop', 'structure', 'reservation', 'open_offer', 'existing_deal'])

// Prior ownership survives leave/removal so items/crops/deals are recoverable.
export function mayRecoverOwnAsset({ actor, owner, asset, memberStatus = 'active', isHall = false }) {
  if (actor !== owner) return false
  if (!ASSET_KINDS.includes(asset)) return false
  if (asset === 'structure' && isHall) return false
  if (asset === 'crop' || asset === 'structure' || asset === 'reservation') return true
  if (asset === 'open_offer' || asset === 'existing_deal') return true
  return memberStatus !== undefined
}

export class TradeBook {
  constructor() {
    this.trades = new Map()
    this.refunds = []
  }

  open(id, { seller, give, n }) {
    this.trades.set(id, { id, seller, give, n, status: 'open' })
  }

  // Cancellation ignores display visibility and refunds exactly once.
  cancel(id, actor) {
    const trade = this.trades.get(id)
    if (!trade) throw new GovernanceError('UNKNOWN_LISTING')
    if (trade.status !== 'open') throw new GovernanceError('LISTING_ALREADY_CLOSED')
    if (trade.seller !== actor) throw new GovernanceError('ONLY_SELLER')
    trade.status = 'canceled'
    const refund = { order: id, seller: trade.seller, item: trade.give, n: trade.n }
    this.refunds.push(refund)
    return refund
  }

  root() {
    const value = [...this.trades.values()]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((t) => [t.id, t.seller, t.give, t.n, t.status])
    return crypto.createHash('sha256').update(canonicalJson(value)).digest('hex')
  }
}

export function moderationDomain(profile) {
  return signingDomain(profile, 'moderation')
}

function scopeFields(scope) {
  if (scope === 'atlas' || (scope && scope.kind === 'atlas')) return ['atlas', '']
  if (scope && scope.kind === 'nation' && typeof scope.id === 'string' && scope.id.length > 0) {
    return ['nation', scope.id]
  }
  throw new GovernanceError('BAD_SCOPE')
}

export function recordBody(profile, record) {
  const domain = moderationDomain(profile)
  const basis = [...(record.basis || [])]
  const [scopeKind, scopeId] = scopeFields(record.scope)
  switch (record.kind) {
    case 'policy':
      return canonicalJson([
        1, domain, 'governance', 'policy', record.recordId, record.author, scopeKind, scopeId,
        record.landAccess ?? null, record.joinPolicy ?? null, record.revision, basis,
      ])
    case 'appoint':
      return canonicalJson([
        1, domain, 'governance', 'appoint', record.recordId, record.author, scopeKind, scopeId,
        record.moderator, record.policyRevision, basis,
      ])
    case 'revoke':
      return canonicalJson([
        1, domain, 'governance', 'revoke', record.recordId, record.author, record.appointmentId,
        record.moderator, scopeKind, scopeId, record.policyRevision, basis,
      ])
    case 'decision':
      return canonicalJson([
        1, domain, 'governance', 'decision', record.decisionId, record.author, scopeKind, scopeId,
        record.subjectId, record.category, record.reasonCode, record.policyRevision,
        record.reversalOf ?? null, basis,
      ])
    case 'appeal':
      return canonicalJson([
        1, domain, 'governance', 'appeal', record.appealId, record.author, scopeKind, scopeId,
        record.decisionId, record.ground, record.policyRevision, basis,
      ])
    default:
      throw new GovernanceError('BAD_RECORD')
  }
}

export function recordId(record) {
  if (record.kind === 'decision') return record.decisionId
  if (record.kind === 'appeal') return record.appealId
  if (record.kind === 'revoke') return record.recordId
  return record.recordId
}

export async function signRecord(profile, identity, record) {
  const body = recordBody(profile, record)
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) throw new GovernanceError('TOO_LARGE')
  const signature = await crypto.webcrypto.subtle.sign(
    'Ed25519', identity.key, Buffer.from(body, 'utf8'),
  )
  return { m: body, s: Buffer.from(signature).toString('hex') }
}

const HEX64 = /^[0-9a-f]{64}$/

async function verifyRecord(profile, packet) {
  if (!packet || typeof packet !== 'object' || typeof packet.m !== 'string' || typeof packet.s !== 'string') {
    throw new GovernanceError('BAD_BODY')
  }
  if (Buffer.byteLength(packet.m, 'utf8') > MAX_BODY_BYTES || !/^[0-9a-f]{128}$/.test(packet.s)) {
    throw new GovernanceError('BAD_SIGNATURE')
  }
  let value
  try {
    value = JSON.parse(packet.m)
  } catch {
    throw new GovernanceError('BAD_BODY')
  }
  if (!Array.isArray(value) || value[0] !== 1 || value[1] !== moderationDomain(profile) ||
      value[2] !== 'governance') {
    throw new GovernanceError('BAD_DOMAIN')
  }
  if (canonicalJson(value) !== packet.m) throw new GovernanceError('NON_CANONICAL')
  const kind = value[3]
  let record
  if (kind === 'policy') {
    if (value.length !== 12 || typeof value[4] !== 'string' || typeof value[5] !== 'string' ||
        !HEX64.test(value[4]) || !HEX64.test(value[5]) || !['atlas', 'nation'].includes(value[6]) ||
        typeof value[7] !== 'string' || !Number.isInteger(value[10]) || value[10] < 1 ||
        !Array.isArray(value[11])) throw new GovernanceError('BAD_ARGS')
    record = {
      kind, recordId: value[4], author: value[5],
      scope: value[6] === 'atlas' ? 'atlas' : { kind: 'nation', id: value[7] },
      landAccess: value[8], joinPolicy: value[9], revision: value[10], basis: value[11],
    }
  } else if (kind === 'appoint') {
    if (value.length !== 11 || typeof value[4] !== 'string' || typeof value[5] !== 'string' ||
        typeof value[8] !== 'string' || !Number.isInteger(value[9]) || value[9] < 1 ||
        !Array.isArray(value[10])) throw new GovernanceError('BAD_ARGS')
    record = {
      kind, recordId: value[4], author: value[5],
      scope: value[6] === 'atlas' ? 'atlas' : { kind: 'nation', id: value[7] },
      moderator: value[8], policyRevision: value[9], basis: value[10],
    }
  } else if (kind === 'revoke') {
    if (value.length !== 12 || typeof value[4] !== 'string' || typeof value[5] !== 'string' ||
        typeof value[6] !== 'string' || typeof value[7] !== 'string' ||
        !Number.isInteger(value[10]) || value[10] < 1 || !Array.isArray(value[11])) {
      throw new GovernanceError('BAD_ARGS')
    }
    record = {
      kind, recordId: value[4], author: value[5], appointmentId: value[6],
      moderator: value[7],
      scope: value[8] === 'atlas' ? 'atlas' : { kind: 'nation', id: value[9] },
      policyRevision: value[10], basis: value[11],
    }
  } else if (kind === 'decision') {
    if (value.length !== 14 || typeof value[4] !== 'string' || typeof value[5] !== 'string' ||
        typeof value[8] !== 'string' || !Number.isInteger(value[11]) || value[11] < 1 ||
        !Array.isArray(value[13])) throw new GovernanceError('BAD_ARGS')
    record = {
      kind, decisionId: value[4], author: value[5],
      scope: value[6] === 'atlas' ? 'atlas' : { kind: 'nation', id: value[7] },
      subjectId: value[8], category: value[9], reasonCode: value[10],
      policyRevision: value[11], reversalOf: value[12], basis: value[13],
    }
  } else if (kind === 'appeal') {
    if (value.length !== 12 || typeof value[4] !== 'string' || typeof value[5] !== 'string' ||
        typeof value[8] !== 'string' || typeof value[9] !== 'string' ||
        !Number.isInteger(value[10]) || value[10] < 1 || !Array.isArray(value[11])) {
      throw new GovernanceError('BAD_ARGS')
    }
    record = {
      kind, appealId: value[4], author: value[5],
      scope: value[6] === 'atlas' ? 'atlas' : { kind: 'nation', id: value[7] },
      decisionId: value[8], ground: value[9], policyRevision: value[10], basis: value[11],
    }
  } else {
    throw new GovernanceError('BAD_RECORD')
  }
  try {
    const key = await crypto.webcrypto.subtle.importKey(
      'raw', Buffer.from(record.author, 'hex'), { name: 'Ed25519' }, false, ['verify'],
    )
    const ok = await crypto.webcrypto.subtle.verify(
      'Ed25519', key, Buffer.from(packet.s, 'hex'), Buffer.from(packet.m, 'utf8'),
    )
    if (!ok) throw new GovernanceError('BAD_SIGNATURE')
  } catch (error) {
    if (error instanceof GovernanceError) throw error
    throw new GovernanceError('BAD_SIGNATURE')
  }
  record.id = recordId(record)
  return record
}

const CATEGORIES = ['harassment', 'spam', 'impersonation', 'fraud', 'off_topic', 'other']
const REASONS = {
  harassment: ['targeted_abuse', 'threats', 'sexual_content'],
  spam: ['repetition', 'unsolicited_ads', 'link_farming'],
  impersonation: ['name_imitation', 'key_claim'],
  fraud: ['fake_trade', 'scam_listing'],
  off_topic: ['wrong_place'],
  other: ['policy_review'],
}
const GROUNDS = ['mistaken_identity', 'context_missing', 'already_resolved', 'policy_misapplied']

function scopeKey(scope) {
  return scope === 'atlas' ? 'atlas' : `nation:${scope.id}`
}

function scopeMatches(a, b) {
  return scopeKey(a) === scopeKey(b)
}

// Deterministic governance replay. Entries are ordered by (basis depth, id) so
// offline merges converge regardless of arrival order.
export async function replayGovernance(profile, packets, { founders = {}, operator = null } = {}) {
  const verified = new Map()
  const admissionErrors = []
  for (let index = 0; index < packets.length; index++) {
    try {
      const record = await verifyRecord(profile, packets[index])
      const old = verified.get(record.id)
      if (old && old.m !== packets[index].m) throw new GovernanceError('INTEGRITY_CONFLICT')
      if (!old || packets[index].s < old.s) {
        verified.set(record.id, { ...record, m: packets[index].m, s: packets[index].s })
      }
    } catch (error) {
      admissionErrors.push({ index, code: error.code || 'BAD_RECORD' })
    }
  }
  const records = new Map([...verified.entries()].map(([id, r]) => [id, r]))
  const pending = new Map()
  for (const [id, record] of records) {
    const missing = (record.basis || []).filter((b) => !records.has(b))
    if (missing.length) pending.set(id, [...new Set(missing)].sort())
  }
  const remaining = new Set([...records.keys()].filter((id) => !pending.has(id)))
  // Propagate missing dependencies transitively.
  let changed = true
  while (changed) {
    changed = false
    for (const id of [...remaining]) {
      const record = records.get(id)
      for (const b of record.basis || []) {
        if (pending.has(b)) {
          pending.set(id, [...new Set([...(pending.get(b) || []), ...(record.basis || [])
            .filter((x) => pending.has(x))
            .flatMap((x) => pending.get(x) || [x])])].sort())
          remaining.delete(id)
          changed = true
          break
        }
      }
    }
  }
  const depths = new Map()
  const ready = new Set()
  const computeDepth = (id, seen = new Set()) => {
    if (depths.has(id)) return depths.get(id)
    if (seen.has(id)) return Infinity
    seen.add(id)
    const record = records.get(id)
    const parents = (record.basis || []).filter((b) => remaining.has(b))
    if (parents.length === 0) {
      depths.set(id, 1)
      return 1
    }
    const depth = 1 + Math.max(...parents.map((p) => computeDepth(p, new Set(seen))))
    if (depth === Infinity) return Infinity
    depths.set(id, depth)
    return depth
  }
  const ordered = []
  for (const id of remaining) {
    const depth = computeDepth(id)
    if (depth === Infinity) {
      pending.set(id, [id])
    } else {
      ordered.push([depth, id])
    }
  }
  ordered.sort(([da, ia], [db, ib]) => (da - db) || (ia < ib ? -1 : ia > ib ? 1 : 0))
  const recordsOut = new Map()
  for (const [id, missing] of pending) recordsOut.set(id, { kind: 'pending', missing })
  const state = {
    policyRevisions: new Map(),
    landAccess: new Map(),
    joinPolicy: new Map(),
    appointments: new Map(),
    activeAppointments: new Map(),
    decisions: new Map(),
    reversalChild: new Map(),
    appeals: new Map(),
    appealsByKey: new Map(),
    outcomes: recordsOut,
    order: ordered.map(([, id]) => id),
  }
  const initialRevision = (scope) => {
    const key = scopeKey(scope)
    if (!state.policyRevisions.has(key)) {
      state.policyRevisions.set(key, 1)
      state.landAccess.set(key, 'open')
      state.joinPolicy.set(key, 'open')
    }
    return state.policyRevisions.get(key)
  }
  const effectiveFounder = (scope) => {
    if (scope === 'atlas') return operator
    return founders[scope.id] ?? null
  }
  const reject = (id, code) => recordsOut.set(id, { kind: 'rejected', code })
  for (const [, id] of ordered) {
    const r = records.get(id)
    const policyKey = scopeKey(r.scope)
    initialRevision(r.scope)
    if (r.kind === 'policy') {
      const expected = effectiveFounder(r.scope)
      if (!expected || r.author !== expected) { reject(id, 'ONLY_FOUNDER'); continue }
      if (r.revision !== state.policyRevisions.get(policyKey) + 1) {
        reject(id, 'STALE_REVISION'); continue
      }
      if (r.landAccess !== null && !['open', 'members'].includes(r.landAccess)) {
        reject(id, 'BAD_LAND_ACCESS'); continue
      }
      if (r.joinPolicy !== null && !['open', 'invite'].includes(r.joinPolicy)) {
        reject(id, 'BAD_JOIN_POLICY'); continue
      }
      state.policyRevisions.set(policyKey, r.revision)
      if (r.landAccess !== null) state.landAccess.set(policyKey, r.landAccess)
      if (r.joinPolicy !== null) state.joinPolicy.set(policyKey, r.joinPolicy)
      recordsOut.set(id, { kind: 'applied' })
      continue
    }
    if (r.kind === 'appoint') {
      const expected = effectiveFounder(r.scope)
      if (!expected || r.author !== expected) { reject(id, 'ONLY_FOUNDER'); continue }
      if (!HEX64.test(r.moderator)) { reject(id, 'BAD_MODERATOR'); continue }
      if (r.policyRevision !== state.policyRevisions.get(policyKey)) {
        reject(id, 'POLICY_REVISION_EXPIRED'); continue
      }
      const appointment = {
        id, moderator: r.moderator, scope: r.scope, author: r.author,
        policyRevision: r.policyRevision, revokedBy: null,
      }
      state.appointments.set(id, appointment)
      state.activeAppointments.set(`${r.moderator}|${policyKey}`, appointment)
      recordsOut.set(id, { kind: 'applied' })
      continue
    }
    if (r.kind === 'revoke') {
      const expected = effectiveFounder(r.scope)
      if (!expected || r.author !== expected) { reject(id, 'ONLY_FOUNDER'); continue }
      const appointment = state.appointments.get(r.appointmentId)
      if (!appointment) { reject(id, 'UNKNOWN_APPOINTMENT'); continue }
      if (appointment.moderator !== r.moderator || !scopeMatches(appointment.scope, r.scope)) {
        reject(id, 'APPOINTMENT_MISMATCH'); continue
      }
      if (appointment.revokedBy) { reject(id, 'ALREADY_REVOKED'); continue }
      appointment.revokedBy = id
      const k = `${r.moderator}|${policyKey}`
      if (state.activeAppointments.get(k) === appointment) state.activeAppointments.delete(k)
      recordsOut.set(id, { kind: 'applied' })
      continue
    }
    if (r.kind === 'decision') {
      if (!HEX64.test(r.decisionId) || !HEX64.test(r.author)) { reject(id, 'BAD_DECISION_ID'); continue }
      if (!CATEGORIES.includes(r.category) || !(REASONS[r.category] || []).includes(r.reasonCode)) {
        reject(id, 'BAD_REASON'); continue
      }
      if (typeof r.subjectId !== 'string' || r.subjectId.length === 0 || r.subjectId.length > 128) {
        reject(id, 'BAD_SUBJECT'); continue
      }
      const active = state.activeAppointments.get(`${r.author}|${policyKey}`)
      if (!active || active.moderator !== r.author) {
        const revoked = [...state.appointments.values()].some(
          (a) => a.moderator === r.author && a.revokedBy && scopeMatches(a.scope, r.scope),
        )
        reject(id, revoked ? 'APPOINTMENT_REVOKED' : 'NOT_APPOINTED'); continue
      }
      if (r.policyRevision !== state.policyRevisions.get(policyKey)) {
        reject(id, 'POLICY_REVISION_EXPIRED'); continue
      }
      if (state.decisions.has(r.decisionId)) {
        reject(id, 'DECISION_ID_EXISTS'); continue
      }
      if (r.reversalOf !== null) {
        if (!HEX64.test(r.reversalOf)) { reject(id, 'BAD_REVERSAL'); continue }
        const target = state.decisions.get(r.reversalOf)
        if (!target || !scopeMatches(target.scope, r.scope) || target.subjectId !== r.subjectId) {
          reject(id, 'UNKNOWN_DECISION'); continue
        }
        if (state.reversalChild.has(r.reversalOf)) { reject(id, 'ALREADY_REVERSED'); continue }
      }
      const decision = {
        decisionId: r.decisionId, moderator: r.author, scope: r.scope,
        subjectId: r.subjectId, category: r.category, reasonCode: r.reasonCode,
        policyRevision: r.policyRevision, reversalOf: r.reversalOf, order: state.order.indexOf(id),
      }
      state.decisions.set(decision.decisionId, decision)
      if (decision.reversalOf) {
        state.reversalChild.set(decision.reversalOf, decision.decisionId)
        for (const appeal of state.appeals.values()) {
          if (appeal.decisionId === decision.reversalOf) appeal.status = 'reversed'
        }
      }
      recordsOut.set(id, { kind: 'applied' })
      continue
    }
    if (r.kind === 'appeal') {
      const targetDecision = state.decisions.get(r.decisionId)
      if (!targetDecision || !scopeMatches(targetDecision.scope, r.scope)) {
        reject(id, 'UNKNOWN_DECISION'); continue
      }
      if (!GROUNDS.includes(r.ground)) { reject(id, 'BAD_GROUND'); continue }
      if (r.policyRevision !== state.policyRevisions.get(policyKey)) {
        reject(id, 'POLICY_REVISION_EXPIRED'); continue
      }
      if (state.appeals.has(r.appealId)) { reject(id, 'APPEAL_ID_EXISTS'); continue }
      const key = `${r.decisionId}|${r.author}`
      if (state.appealsByKey.has(key)) { reject(id, 'DUPLICATE_APPEAL'); continue }
      const decision = targetDecision
      const appeal = {
        appealId: r.appealId, decisionId: r.decisionId, appellant: r.author,
        ground: r.ground, policyRevision: r.policyRevision,
        status: state.reversalChild.has(r.decisionId) ? 'reversed' : 'open',
      }
      state.appeals.set(r.appealId, appeal)
      state.appealsByKey.set(key, appeal)
      recordsOut.set(id, { kind: 'applied', decision })
      continue
    }
  }
  // Resolve reversal chains from their tails: reversing a reversal restores the hide.
  const activeCache = new Map()
  const isDecisionActive = (id, seen = new Set()) => {
    if (activeCache.has(id)) return activeCache.get(id)
    if (seen.has(id)) return false
    seen.add(id)
    const child = state.reversalChild.get(id)
    const active = !child || !isDecisionActive(child, seen)
    activeCache.set(id, active)
    return active
  }
  const hiddenSubjects = new Map()
  const history = []
  for (const decision of [...state.decisions.values()].sort(
    (a, b) => (a.decisionId < b.decisionId ? -1 : 1),
  )) {
    const active = isDecisionActive(decision.decisionId)
    history.push({
      decisionId: decision.decisionId, subjectId: decision.subjectId,
      reversalOf: decision.reversalOf, active,
    })
    if (!decision.reversalOf && active) {
      hiddenSubjects.set(decision.subjectId, decision)
    }
  }
  state.hiddenSubjects = hiddenSubjects
  state.history = history
  state.isHidden = (subjectId) => hiddenSubjects.has(subjectId)
  state.root = governanceRoot(profile, state)
  return { state, admissionErrors }
}

export function governanceRoot(profile, state) {
  const summary = {
    profile: profileId(profile),
    policies: [...state.policyRevisions.entries()].sort(),
    landAccess: [...state.landAccess.entries()].sort(),
    joinPolicy: [...state.joinPolicy.entries()].sort(),
    appointments: [...state.appointments.values()]
      .map((a) => [a.id, a.moderator, scopeKey(a.scope), a.revokedBy || null])
      .sort(),
    decisions: [...state.decisions.values()]
      .map((d) => [d.decisionId, d.moderator, scopeKey(d.scope), d.subjectId,
        d.reversalOf || null, state.isHidden ? state.hiddenSubjects.has(d.subjectId) : false])
      .sort(),
    appeals: [...state.appeals.values()]
      .map((a) => [a.appealId, a.decisionId, a.appellant, a.ground, a.status])
      .sort(),
    outcomes: [...state.outcomes.entries()]
      .map(([id, o]) => [id, o.kind, o.code || null, o.missing || null])
      .sort(),
  }
  return crypto.createHash('sha256').update(canonicalJson(summary)).digest('hex')
}

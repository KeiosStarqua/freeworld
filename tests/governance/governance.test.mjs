// P07 acceptance tests: FW-022, FW-023 and governance/identity/safety matrices.
// JS mirror tests are test scaffolding; contracts/legacy-world/src/v2/governance.rs Rust tests are
// checked in but uncompiled because local Rust builds are blocked.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { testIdentity } from '../fixtures/identity.mjs'
import { canonicalJson, profileId, signingDomain } from '../v2/codec.mjs'
import {
  ASSET_KINDS, ClaimBook, GOVERNANCE_VERSION, GovernanceError, InviteBook, MAX_OPEN_OFFERS_PER_PLAYER,
  NationState, PERMISSIONS, PERMISSION_SCOPES, PERMISSION_SCOPE, TradeBook, allowed,
  allowedForActor, mayRecoverOwnAsset, moderationDomain, permissionMatrix, publicationCost,
  replayGovernance, setJoinPolicy, setLandAccess, signRecord, sybilHonesty,
} from './governance.mjs'
import {
  MAX_IMPORT_BYTES, SafetyError, buildVisibilityIndex,
  containsSensitiveData, createLocalReport, createPreferences, escapeHtml, exportReport,
  filterVisible, projectItem, projectView, reasonCodesFor, redactValue, renderProjectedText,
  sanitizeMapExport, searchItems, stripPersonalFields, travelerLabel, validateMapImport,
  validateModerationDecision, writeTextNode,
} from '../../packages/safety/src/index.js'

const fixtureDir = path.resolve('tests/fixtures/v2')
const profileFixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'profile.json'), 'utf8'))
const openProfile = {
  rules_version: profileFixture.profile.rules_version,
  atlas_namespace: profileFixture.profile.atlas_namespace,
  terrain_version: profileFixture.profile.terrain_version,
  profile_type: profileFixture.profile.profile_type,
  seed: profileFixture.profile.seed,
  yield_rate: profileFixture.profile.yield_rate,
  grow: profileFixture.profile.grow,
  commons: profileFixture.profile.commons,
}
const stewarded = { ...openProfile, atlas_namespace: 'p07-stewarded', profile_type: 'stewarded' }
const writeEvidence = process.env.P07_WRITE_EVIDENCE === '1'
const evidenceDir = path.resolve('verification/evidence/P07')
if (writeEvidence) fs.mkdirSync(evidenceDir, { recursive: true })
function writeEvidenceFile(name, data) {
  if (!writeEvidence) return
  fs.writeFileSync(
    path.join(evidenceDir, name),
    typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n',
  )
}
const hexId = (label) => crypto.createHash('sha256').update(String(label)).digest('hex')

const alice = await testIdentity('p07/alice')
const bob = await testIdentity('p07/bob')
const cara = await testIdentity('p07/cara')
const dave = await testIdentity('p07/dave')
const eve = await testIdentity('p07/eve')

const nationScope = { kind: 'nation', id: 'wanderers' }
const baseContext = { founders: { wanderers: alice.pk }, operator: null }

function policyRecord(fields) {
  return {
    kind: 'policy', recordId: fields.recordId || hexId(fields.label),
    author: fields.author || alice.pk, scope: fields.scope || nationScope,
    landAccess: fields.landAccess ?? null, joinPolicy: fields.joinPolicy ?? null,
    revision: fields.revision, basis: fields.basis || [],
  }
}
function appointRecord(fields) {
  return {
    kind: 'appoint', recordId: fields.recordId || hexId(fields.label),
    author: fields.author || alice.pk, scope: fields.scope || nationScope,
    moderator: fields.moderator || dave.pk, policyRevision: fields.policyRevision || 1,
    basis: fields.basis || [],
  }
}
function revokeRecord(fields) {
  return {
    kind: 'revoke', recordId: fields.recordId || hexId(fields.label),
    author: fields.author || alice.pk, appointmentId: fields.appointmentId,
    moderator: fields.moderator || dave.pk, scope: fields.scope || nationScope,
    policyRevision: fields.policyRevision || 1, basis: fields.basis || [fields.appointmentId],
  }
}
function decisionRecord(fields) {
  return {
    kind: 'decision', decisionId: fields.decisionId || hexId(fields.label),
    author: fields.author || dave.pk, scope: fields.scope || nationScope,
    subjectId: fields.subjectId || hexId('listing/subject'), category: fields.category || 'spam',
    reasonCode: fields.reasonCode || 'repetition', policyRevision: fields.policyRevision || 1,
    reversalOf: fields.reversalOf ?? null, basis: fields.basis || [],
  }
}
function appealRecord(fields) {
  return {
    kind: 'appeal', appealId: fields.appealId || hexId(fields.label),
    author: fields.author || bob.pk, scope: fields.scope || nationScope,
    decisionId: fields.decisionId, ground: fields.ground || 'context_missing',
    policyRevision: fields.policyRevision || 1, basis: fields.basis || [fields.decisionId],
  }
}

const identityByPk = new Map([
  [alice.pk, alice], [bob.pk, bob], [cara.pk, cara], [dave.pk, dave], [eve.pk, eve],
])
async function signed(_identity, record) {
  const signer = identityByPk.get(record.author)
  if (!signer) throw new Error(`No synthetic signer for ${record.author}`)
  return signRecord(openProfile, signer, record)
}

function testStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

test('permission matrix separates four scopes and forbids moderator overreach', () => {
  const matrix = permissionMatrix()
  assert.deepEqual(Object.keys(matrix).sort(), ['appointed_moderator', 'founder', 'resident', 'visitor'])
  assert.equal(new Set(Object.values(PERMISSION_SCOPE)).size, 4)
  assert.deepEqual(Object.values(PERMISSION_SCOPES).sort(), [
    'atlas_display_policy', 'operator_admission', 'personal_preferences', 'village_building_access',
  ])
  for (const permission of ['transfer_items', 'rewrite_history', 'sign_as_player', 'confiscate_escrow', 'erase_history_bytes']) {
    for (const role of Object.keys(matrix)) assert.equal(allowed(role, permission), false, `${role}:${permission}`)
  }
  assert.equal(allowed('visitor', 'build_open_land'), true)
  assert.equal(allowed('visitor', 'build_members_land'), false)
  assert.equal(allowed('visitor', 'hide_content'), false)
  assert.equal(allowed('resident', 'build_members_land'), true)
  assert.equal(allowed('resident', 'set_land_access'), false)
  assert.equal(allowed('founder', 'set_join_policy'), true)
  assert.equal(allowed('founder', 'appoint_moderator'), true)
  assert.equal(allowed('appointed_moderator', 'hide_content'), true)
  assert.equal(allowed('appointed_moderator', 'reverse_decision'), true)
  assert.equal(allowed('appointed_moderator', 'build_members_land'), false)
  assert.equal(allowed('appointed_moderator', 'set_join_policy'), false)
  assert.equal(allowedForActor({ membership: 'resident', moderator: true }, 'hide_content'), true)
  assert.equal(allowedForActor({ membership: 'resident', moderator: true }, 'build_members_land'), true)
  assert.equal(allowedForActor({ membership: 'visitor', moderator: false }, 'hide_content'), false)
  assert.equal(publicationCost('offer'), 2)
  assert.throws(() => publicationCost('neon'), /BAD_PUBLICATION/)
  const open = sybilHonesty('open')
  assert.equal(open.deviceFingerprintUsedAsProof, false)
  assert.equal(open.humanUniquenessPromised, false)
  assert.equal(open.oneOutstandingInvitePerTarget, true)
  assert.equal(open.cappedOpenOffers, MAX_OPEN_OFFERS_PER_PLAYER)
  assert.equal(sybilHonesty('stewarded').stewardInvitedSeatQuota, true)
  assert.equal(open.selfTransfersCountForReputation, false)
  assert.equal(open.stateBearingActionsLimited, true)
  writeEvidenceFile('permissions-matrix.json', { matrix, scopes: PERMISSION_SCOPES })
})

test('FW-022 expired invite, reused invite, revoked role and former member access', async () => {
  // LandAccess and JoinPolicy are separate, and each change bumps revision.
  const nation = new NationState({ id: 'wanderers', founder: alice.pk })
  assert.equal(nation.policy.landAccess, 'open')
  assert.equal(nation.policy.joinPolicy, 'open')
  setLandAccess(nation.policy, true, 'members')
  assert.equal(nation.policy.revision, 2)
  assert.equal(nation.policy.joinPolicy, 'open')
  setJoinPolicy(nation.policy, true, 'invite')
  assert.equal(nation.policy.revision, 3)
  assert.equal(nation.policy.landAccess, 'members')
  assert.throws(() => setJoinPolicy(nation.policy, false, 'open'), (e) => e.code === 'ONLY_FOUNDER')

  const invite1 = nation.invites.issue({ id: hexId('invite1'), nation: 'wanderers', target: bob.pk })
  assert.equal(invite1.policyRevision, 3)
  // One outstanding invite per target.
  assert.throws(
    () => nation.invites.issue({ id: hexId('invite2'), nation: 'wanderers', target: bob.pk }),
    (e) => e.code === 'OUTSTANDING_INVITE_EXISTS',
  )
  // Target binding rejects another key.
  assert.throws(
    () => nation.join(eve.pk, { inviteId: invite1.id }),
    (e) => e.code === 'INVITE_WRONG_TARGET',
  )
  // Reused invite rejected after first successful consume.
  assert.equal(nation.join(bob.pk, { inviteId: invite1.id }), true)
  assert.throws(
    () => nation.invites.consume({ id: invite1.id, nation: 'wanderers', actor: bob.pk }),
    (e) => e.code === 'INVITE_REUSED',
  )
  assert.equal(nation.isActiveMember(bob.pk), true)
  assert.equal(nation.canBuildOnLand(bob.pk), true)
  assert.equal(nation.canBuildOnLand(eve.pk), false)
  assert.equal(allowed(nation.roleOf(eve.pk), 'build_members_land'), false)

  // Expired invite: policy revision bump invalidates outstanding invite.
  const invite2 = nation.invites.issue({ id: hexId('invite3'), nation: 'wanderers', target: cara.pk })
  setLandAccess(nation.policy, true, 'open')
  assert.equal(nation.policy.revision, 4)
  assert.throws(
    () => nation.invites.consume({ id: invite2.id, nation: 'wanderers', actor: cara.pk }),
    (e) => e.code === 'INVITE_EXPIRED',
  )
  assert.equal(nation.isActiveMember(cara.pk), false)

  // Former member loses future members-only access but keeps prior ownership.
  setLandAccess(nation.policy, true, 'members')
  assert.equal(nation.canEnterLand(bob.pk), true)
  nation.leave(bob.pk)
  assert.equal(nation.canEnterLand(bob.pk), false)
  assert.equal(nation.roleOf(bob.pk), 'visitor')
  for (const asset of ASSET_KINDS) {
    assert.equal(
      mayRecoverOwnAsset({ actor: bob.pk, owner: bob.pk, asset, memberStatus: 'left' }),
      true,
      asset,
    )
    assert.equal(
      mayRecoverOwnAsset({ actor: eve.pk, owner: bob.pk, asset, memberStatus: 'left' }),
      false,
      asset,
    )
  }
  assert.equal(
    mayRecoverOwnAsset({ actor: bob.pk, owner: bob.pk, asset: 'structure', memberStatus: 'left', isHall: true }),
    false,
  )
  // Removal also preserves recoverability of an open deal.
  const trades = new TradeBook()
  trades.open(hexId('listing'), { seller: bob.pk, give: 'wood', n: 3 })
  nation.members.set(cara.pk, { pk: cara.pk, status: 'active' })
  nation.removeMember(alice.pk, cara.pk)
  assert.equal(nation.canEnterLand(cara.pk), false)
  assert.throws(() => nation.removeMember(bob.pk, alice.pk), (e) => e.code === 'ONLY_FOUNDER')
  assert.equal(trades.cancel(hexId('listing'), bob.pk).n, 3)

  // Overlapping claims resolve deterministically by claim ID; first claim keeps ownership.
  const claimA = { id: '0'.repeat(64), owner: bob.pk, key: 'tile:1,2' }
  const claimB = { id: 'f'.repeat(64), owner: cara.pk, key: 'tile:1,2' }
  const claims = new ClaimBook()
  const resolved = claims.resolveOrdered([claimB, claimA])
  assert.equal(resolved.outcomes.get(claimA.id), 'applied')
  assert.equal(resolved.outcomes.get(claimB.id), 'OVERLAPPING_CLAIM')
  assert.equal(resolved.claims.get('tile:1,2').owner, bob.pk)
  const reversedOrder = new ClaimBook()
  assert.deepEqual(reversedOrder.resolveOrdered([claimA, claimB]).outcomes, resolved.outcomes)
  assert.throws(() => claims.claim({ id: hexId('other'), owner: cara.pk, key: 'tile:1,2' }), (e) => e.code === 'OVERLAPPING_CLAIM')

  // Signed governance: appointment valid at replay position, revocation ends it.
  const appoint = appointRecord({ label: 'appoint-dave', policyRevision: 1 })
  appoint.recordId = 'f'.repeat(64)
  const hideBefore = decisionRecord({ label: 'hide-before-appointment', author: dave.pk, subjectId: hexId('s1') })
  hideBefore.decisionId = '0'.repeat(64)
  const hide = decisionRecord({
    label: 'hide-after-appointment', author: dave.pk, subjectId: hexId('s2'), basis: [appoint.recordId],
  })
  const revoke = revokeRecord({
    label: 'revoke-dave', appointmentId: appoint.recordId, basis: [appoint.recordId, hide.decisionId],
  })
  const hideAfterRevoke = decisionRecord({
    label: 'hide-after-revoke', author: dave.pk, subjectId: hexId('s3'),
    basis: [revoke.recordId],
  })
  const before = await replayGovernance(
    openProfile,
    await Promise.all(
      [appoint, hideBefore].map((r) => signed(alice, r)),
    ),
    baseContext,
  )
  assert.equal(before.state.outcomes.get(appoint.recordId)?.kind, 'applied')
  assert.equal(before.state.outcomes.get(hideBefore.decisionId)?.code, 'NOT_APPOINTED')

  const packets = await Promise.all(
    [appoint, hide, revoke, hideAfterRevoke].map((r) => signed(alice, r)),
  )
  const replayed = await replayGovernance(openProfile, packets, baseContext)
  assert.equal(replayed.state.outcomes.get(hide.decisionId)?.kind, 'applied')
  assert.equal(replayed.state.outcomes.get(revoke.recordId)?.kind, 'applied')
  assert.equal(replayed.state.outcomes.get(hideAfterRevoke.decisionId)?.code, 'APPOINTMENT_REVOKED')
  assert.equal(replayed.state.isHidden(hexId('s2')), true)
  assert.equal(replayed.state.isHidden(hexId('s3')), false)

  // Expired policy revision on a moderator action is rejected.
  const policy2 = policyRecord({
    label: 'policy-2', revision: 2, landAccess: 'members', basis: [appoint.recordId],
  })
  const stale = decisionRecord({
    label: 'hide-stale-revision', author: dave.pk, subjectId: hexId('s4'), policyRevision: 1,
    basis: [policy2.recordId],
  })
  const stalePackets = await Promise.all(
    [appoint, policy2, stale].map((r) => signed(alice, r)),
  )
  const staleReplay = await replayGovernance(openProfile, stalePackets, baseContext)
  assert.equal(staleReplay.state.outcomes.get(stale.decisionId)?.code, 'POLICY_REVISION_EXPIRED')

  writeEvidenceFile('fw-022.json', {
    matrixRoles: Object.keys(permissionMatrix()),
    landAccessJoinPolicySeparate: true,
    inviteExpired: true,
    inviteReused: true,
    oneOutstandingInvitePerTarget: true,
    revokedModeratorRejected: true,
    stalePolicyRevisionRejected: true,
    formerMemberRecoveryAssets: ASSET_KINDS,
  })
})

test('FW-023 hide then cancel refunds once; personal blocks never change world root', async () => {
  const listingId = hexId('listing/fw-023')
  const seller = bob.pk
  const trades = new TradeBook()
  trades.open(listingId, { seller, give: 'wood', n: 4 })
  const rootBefore = trades.root()

  // Hide listing via signed moderator decision; visibility changes, trade state does not.
  const appoint = appointRecord({ label: 'appoint-fw023' })
  const hide = decisionRecord({
    label: 'hide-fw023', author: dave.pk, subjectId: listingId, category: 'fraud',
    reasonCode: 'scam_listing', basis: [appoint.recordId],
  })
  const packets = await Promise.all([appoint, hide].map((r) => signed(alice, r)))
  const gov = await replayGovernance(openProfile, packets, baseContext)
  assert.equal(gov.state.isHidden(listingId), true)
  assert.equal(trades.root(), rootBefore, 'hiding a listing does not touch trade root')

  const listing = { id: listingId, author: seller, title: 'Cheap crystals', kind: 'offer' }
  const prefs = createPreferences({ storage: testStorage() })
  const context = { surface: 'marketplace', preferences: prefs, moderatorHidden: gov.state.hiddenSubjects }
  const hiddenView = projectItem(listing, context)
  assert.equal(hiddenView.hidden, true)
  assert.equal(hiddenView.deleted, false)
  assert.equal(hiddenView.historicalBytesPreserved, true)
  assert.equal(hiddenView.placeholder, 'Hidden content')
  assert.equal(Object.hasOwn(hiddenView, 'title'), false)
  assert.equal(hiddenView.settlementRef, listingId)
  assert.deepEqual(searchItems([listing], 'crystals', context), [])
  for (const surface of ['miniplayer', 'journal', 'marketplace', 'mapPreview', 'notifications', 'search']) {
    const view = projectView(surface, [listing], context)[0]
    assert.equal(view.hidden, true, surface)
    assert.equal(view.placeholder, 'Hidden content', surface)
  }

  // Personal block/filter hides locally but changes no roots and is not replicated.
  prefs.block(seller)
  const rootWithBlock = trades.root()
  assert.equal(rootWithBlock, rootBefore)
  const blockedView = projectItem(listing, { surface: 'marketplace', preferences: prefs, moderatorHidden: new Set() })
  assert.equal(blockedView.hidden, true)
  assert.equal(blockedView.hiddenReason, 'blocked')
  assert.equal(prefs.replicatedState(), null)
  const replicated = stripPersonalFields({ domain: 'd', events: [], safety: prefs.snapshot(), blocked: [seller] })
  assert.deepEqual(replicated, { domain: 'd', events: [] })

  // Persisted local block survives a reload with the same storage.
  const storage = testStorage()
  createPreferences({ storage }).block(seller)
  const reloaded = createPreferences({ storage })
  assert.equal(reloaded.isBlocked(seller), true)
  assert.equal(reloaded.isBlocked(alice.pk), false)
  assert.equal(trades.root(), rootBefore)

  // Cancel works while hidden and refunds exactly once.
  const refund = trades.cancel(listingId, seller)
  assert.deepEqual(refund, { order: listingId, seller, item: 'wood', n: 4 })
  assert.equal(trades.refunds.length, 1)
  const rootAfterCancel = trades.root()
  assert.notEqual(rootAfterCancel, rootBefore)
  assert.throws(() => trades.cancel(listingId, seller), (e) => e.code === 'LISTING_ALREADY_CLOSED')
  assert.equal(trades.refunds.length, 1, 'second cancel does not double refund')
  assert.equal(trades.root(), rootAfterCancel, 'failed second cancel is a no-op')
  assert.throws(() => trades.cancel(listingId, eve.pk), (e) => e.code === 'LISTING_ALREADY_CLOSED')

  // Two players with the same display name remain distinguishable; block affects only pk.
  const sameNameA = { pk: hexId('twin-a'), name: 'Twin' }
  const sameNameB = { pk: hexId('twin-b'), name: 'Twin' }
  const labelA = travelerLabel(sameNameA)
  const labelB = travelerLabel(sameNameB)
  assert.notEqual(labelA.pk, labelB.pk)
  assert.notEqual(labelA.label, labelB.label)
  assert.equal(labelA.name, labelB.name)
  prefs.block(sameNameA.pk)
  assert.equal(prefs.isBlocked(sameNameA.pk), true)
  assert.equal(prefs.isBlocked(sameNameB.pk), false)

  writeEvidenceFile('fw-023.json', {
    hideKeptTradeRoot: true,
    hiddenPlaceholderTitleFree: true,
    routesChecked: 6,
    personalBlockChangedRoot: false,
    personalBlockPersistedAfterReload: true,
    cancelRefunds: trades.refunds.length,
    doubleCancelRejected: true,
    sameDisplayNameDistinct: labelA.label !== labelB.label,
  })
})

test('reversal and appeal history are deterministic and chain-aware', async () => {
  const appoint = appointRecord({ label: 'appoint-rev' })
  const hide = decisionRecord({
    label: 'hide-rev', author: dave.pk, subjectId: hexId('subject/rev'), basis: [appoint.recordId],
  })
  const appeal = appealRecord({
    label: 'appeal-rev', decisionId: hide.decisionId, basis: [hide.decisionId],
  })
  const reversal = decisionRecord({
    label: 'reverse-hide', author: dave.pk, subjectId: hexId('subject/rev'),
    category: 'spam', reasonCode: 'repetition', reversalOf: hide.decisionId,
    basis: [appeal.appealId],
  })
  const reReversal = decisionRecord({
    label: 'reverse-reversal', author: dave.pk, subjectId: hexId('subject/rev'),
    category: 'spam', reasonCode: 'repetition', reversalOf: reversal.decisionId,
    basis: [reversal.decisionId],
  })
  const records = [appoint, hide, appeal, reversal]
  const packets = await Promise.all(records.map((r) => signed(alice, r)))
  const state = await replayGovernance(openProfile, packets, baseContext)
  assert.equal(state.state.isHidden(hexId('subject/rev')), false)
  assert.equal(state.state.appeals.get(appeal.appealId)?.status, 'reversed')
  assert.equal(state.state.history.find((h) => h.decisionId === hide.decisionId).active, false)
  assert.equal(state.state.history.find((h) => h.decisionId === reversal.decisionId).active, true)

  // Reversing a reversal restores the hide and is recorded in history.
  const withReReversal = await Promise.all([...records, reReversal].map((r) => signed(alice, r)))
  const restored = await replayGovernance(openProfile, withReReversal, baseContext)
  assert.equal(restored.state.isHidden(hexId('subject/rev')), true)
  assert.equal(restored.state.history.find((h) => h.decisionId === hide.decisionId).active, true)
  assert.equal(restored.state.history.find((h) => h.decisionId === reversal.decisionId).active, false)

  // Appeal without decision id / duplicate appeal / reversal without appointment rejected.
  const missingDecision = appealRecord({ label: 'appeal-missing', decisionId: hexId('missing'), basis: [] })
  const nonModerator = decisionRecord({ label: 'hide-by-cara', author: cara.pk, subjectId: hexId('subject/x') })
  const dupAppeal = appealRecord({
    label: 'appeal-dup', decisionId: hide.decisionId, basis: [hide.decisionId, appeal.appealId],
  })
  const bad = await replayGovernance(
    openProfile,
    await Promise.all([appoint, hide, appeal, dupAppeal, missingDecision, nonModerator].map((r) => signed(alice, r))),
    baseContext,
  )
  assert.equal(bad.state.outcomes.get(dupAppeal.appealId)?.code, 'DUPLICATE_APPEAL')
  assert.equal(bad.state.outcomes.get(missingDecision.appealId)?.code, 'UNKNOWN_DECISION')
  assert.equal(bad.state.outcomes.get(nonModerator.decisionId)?.code, 'NOT_APPOINTED')
  assert.equal(bad.state.appeals.size, 1)
})

test('offline merge converges across arrival orders and rejects tampering', async () => {
  const policy2 = policyRecord({ label: 'policy-merge-2', revision: 2, joinPolicy: 'invite' })
  const appoint = appointRecord({
    label: 'appoint-merge', policyRevision: 2, basis: [policy2.recordId],
  })
  const hideA = decisionRecord({
    label: 'hide-merge-a', author: dave.pk, subjectId: hexId('merge/a'), policyRevision: 2,
    basis: [appoint.recordId],
  })
  const hideB = decisionRecord({
    label: 'hide-merge-b', author: dave.pk, subjectId: hexId('merge/b'), policyRevision: 2,
    basis: [appoint.recordId],
  })
  const appeal = appealRecord({
    label: 'appeal-merge', decisionId: hideA.decisionId, policyRevision: 2, basis: [hideA.decisionId],
  })
  const reversal = decisionRecord({
    label: 'reverse-merge-a', author: dave.pk, subjectId: hexId('merge/a'), policyRevision: 2,
    reversalOf: hideA.decisionId, basis: [appeal.appealId],
  })
  const records = [policy2, appoint, hideA, hideB, appeal, reversal]
  const packets = await Promise.all(records.map((r) => signed(alice, r)))
  const baseline = await replayGovernance(openProfile, packets, baseContext)
  const orders = [
    [5, 4, 3, 2, 1, 0], [2, 0, 5, 1, 4, 3], [3, 1, 4, 0, 2, 5], [0, 1, 2, 3, 4, 5, 0, 1],
  ]
  for (const order of orders) {
    const merged = await replayGovernance(openProfile, order.map((i) => packets[i]), baseContext)
    assert.equal(merged.state.root, baseline.state.root)
    assert.deepEqual(merged.state.history, baseline.state.history)
    assert.equal(merged.state.isHidden(hexId('merge/a')), false)
    assert.equal(merged.state.isHidden(hexId('merge/b')), true)
    assert.equal(merged.state.outcomes.get(reversal.decisionId)?.kind, 'applied')
  }
  // Missing dependency stays pending; tampered signature is an admission error only.
  const orphan = await signed(
    alice,
    decisionRecord({ label: 'orphan', author: dave.pk, subjectId: hexId('merge/c'), basis: [hexId('missing-dep')] }),
  )
  const pending = await replayGovernance(openProfile, [orphan], baseContext)
  assert.equal(pending.state.outcomes.get(hexId('orphan'))?.kind, 'pending')
  assert.deepEqual(pending.state.outcomes.get(hexId('orphan'))?.missing, [hexId('missing-dep')])
  const tampered = { m: packets[1].m, s: '0'.repeat(128) }
  const tamperedResult = await replayGovernance(openProfile, [tampered, ...packets], baseContext)
  assert.equal(tamperedResult.admissionErrors.length, 1)
  assert.equal(tamperedResult.state.root, baseline.state.root)
  // Reversal client filter matches governance visibility.
  const visibility = buildVisibilityIndex(
    records.filter((r) => r.kind === 'decision').map((r) => ({
      version: GOVERNANCE_VERSION, decisionId: r.decisionId, moderator: r.author, scope: r.scope,
      subjectId: r.subjectId, category: r.category, reasonCode: r.reasonCode,
      policyRevision: r.policyRevision, reversalOf: r.reversalOf,
    })),
  )
  assert.equal(visibility.isHidden(hexId('merge/b'), { scope: nationScope }), true)
  assert.equal(visibility.isHidden(hexId('merge/a'), { scope: nationScope }), false)
  assert.equal(visibility.isHidden(hexId('merge/b')), false, 'nation hide is not global')
})

test('export redaction, map whitelist, import limits and untrusted text escaping', () => {
  const report = createLocalReport({
    version: 1, reporterPk: alice.pk, category: 'fraud', reasonCode: 'scam_listing',
    subjectId: hexId('listing/report'), details: 'contact me at player@example.com or use cookie=session=abc',
  })
  const redacted = exportReport(report)
  assert.equal(redacted.includes('player@example.com'), false)
  assert.equal(redacted.includes('session=abc'), false)
  assert.equal(redacted.includes(alice.pk), false)
  assert.equal(redacted.includes('details'), false)
  const parsed = JSON.parse(redacted)
  assert.deepEqual(parsed, {
    version: 1, category: 'fraud', reasonCode: 'scam_listing',
    subjectId: hexId('listing/report'), redacted: true,
  })
  assert.equal(containsSensitiveData(redacted), false)
  const full = createLocalReport({
    version: 1, reporterPk: alice.pk, category: 'harassment', reasonCode: 'threats',
    subjectId: hexId('subject/report'), details: 'local note',
  })
  assert.equal(exportReport(full, { redact: false, includeDetails: true }).includes('local note'), true)
  const redactedValue = redactValue({
    privateKey: 'abc', traveler: { data: 'x' }, cookie: 'sid', session: 's',
    nested: { email: 'a@b.co', ok: 'visible' }, list: ['x', '10.0.0.1'],
  })
  assert.equal(JSON.stringify(redactedValue).includes('privateKey'), false)
  assert.equal(JSON.stringify(redactedValue).includes('traveler'), false)
  assert.equal(JSON.stringify(redactedValue).includes('a@b.co'), false)
  assert.equal(redactedValue.nested.ok, 'visible')
  assert.equal(report.reasonCode, 'scam_listing')
  assert.deepEqual(reasonCodesFor('spam').includes('repetition'), true)

  const v1Body = JSON.stringify(['freeworld/v1/test', alice.pk, 'haven', '0', { Name: 'Ok' }])
  const map = {
    domain: 'freeworld/v1/test',
    events: [{ m: v1Body, s: 'a'.repeat(128), extra: 'drop' }],
    traveler: { v: 1, data: 'ciphertext' },
    privateKey: 'secret',
    cookie: 'session=abc',
    report: { details: 'private' },
    telemetry: { clicks: 3 },
  }
  const clean = sanitizeMapExport(map)
  const cleanObj = JSON.parse(clean)
  assert.deepEqual(Object.keys(cleanObj).sort(), ['domain', 'events'])
  assert.deepEqual(Object.keys(cleanObj.events[0]).sort(), ['m', 's'])
  for (const banned of ['traveler', 'privateKey', 'cookie', 'report', 'telemetry', 'session=abc']) {
    assert.equal(clean.includes(banned), false, banned)
  }
  assert.equal(containsSensitiveData(clean), false)
  const imported = validateMapImport(clean, { domain: 'freeworld/v1/test' })
  assert.equal(imported.events.length, 1)
  assert.throws(() => validateMapImport(clean, { domain: 'freeworld/v1/other' }), (e) => e.code === 'BAD_DOMAIN')
  assert.throws(
    () => validateMapImport(JSON.stringify({ domain: 'freeworld/v1/test', events: [], extra: 1 })),
    (e) => e.code === 'BAD_SCHEMA',
  )
  const controlBody = JSON.stringify(['freeworld/v1/test', alice.pk, 'haven', '0', { Name: 'Bad\u0001' }])
  assert.throws(
    () => validateMapImport(JSON.stringify({ domain: 'freeworld/v1/test', events: [{ m: controlBody, s: 'a'.repeat(128) }] })),
    (e) => e.code === 'CONTROL_CHARS',
  )
  assert.throws(() => validateMapImport('{'), (e) => e.code === 'BAD_JSON')
  assert.throws(() => validateMapImport(' '.repeat(MAX_IMPORT_BYTES + 1)), (e) => e.code === 'TOO_LARGE')
  assert.throws(() => validateMapImport(JSON.stringify({ domain: 'freeworld/v1/test', events: [{ m: '{"a":1}', s: 'a'.repeat(128) }] })), (e) => e.code === 'BAD_EVENT')

  // Untrusted output: text nodes/escaping + control rejection + bounds.
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
  const doc = { createTextNode: (text) => ({ textNode: text }) }
  const node = writeTextNode(doc, '<img onerror=x>')
  assert.equal(node.textNode, '<img onerror=x>')
  assert.equal(typeof node.innerHTML, 'undefined')
  assert.throws(() => escapeHtml('bad\u0007'), (e) => e.code === 'CONTROL_CHARS')
  assert.throws(() => escapeHtml('bad\u0085'), (e) => e.code === 'CONTROL_CHARS')
  assert.throws(() => projectItem({ id: 'x', title: 'too\u0000' }, { surface: 'search' }), (e) => e instanceof SafetyError)
  assert.throws(() => travelerLabel({ pk: 'short', name: 'X' }), (e) => e.code === 'BAD_ID')
  assert.throws(() => validateModerationDecision({
    version: 1, decisionId: hexId('d'), moderator: dave.pk, scope: 'atlas', subjectId: 's',
    category: 'spam', reasonCode: 'repetition', policyRevision: 1, reversalOf: null, note: 'free text',
  }), (e) => e.code === 'BAD_DECISION')
  assert.equal(renderProjectedText(doc, { id: 'z', title: 'Hi' }, { surface: 'journal' }).textNode, 'Hi')
  const placeholder = renderProjectedText(doc, { id: 'z', title: 'Hi', category: 'offer' }, { surface: 'journal', preferences: (() => {
    const p = createPreferences({ storage: testStorage() }); p.hideCategory('offer'); return p
  })() })
  assert.equal(placeholder.textNode, 'Hidden content')
  assert.equal(filterVisible([{ id: 'a', category: 'offer', title: 'T' }], { preferences: (() => {
    const p = createPreferences({ storage: testStorage() }); p.hideCategory('offer'); return p
  })() }).length, 0)

  writeEvidenceFile('report-export.json', {
    defaultRedacted: parsed,
    mapExportKeys: Object.keys(cleanObj),
    sensitiveDataInMapExport: containsSensitiveData(clean),
    importErrorCodes: ['BAD_DOMAIN', 'BAD_SCHEMA', 'CONTROL_CHARS', 'BAD_JSON', 'TOO_LARGE', 'BAD_EVENT'],
  })
})

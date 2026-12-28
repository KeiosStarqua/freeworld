// Pure deterministic P10 cooperative encounter state machine (test/client
// mirror of contracts/legacy-world/src/v2/encounter.rs). Durable authority remains Rust; rewards
// are issued only through a P08 economy adapter with typed signed receipts.
import {
  ACTIONS, ASSIST_BONUS, ENCOUNTER_FORMAT_VERSION, MAX_PARTY, MAX_TURNS,
  MEND_HEAL, PHASES, PLAYER_ATTACK, PLAYER_MAX_HP, THREAT_GAIN,
  EncounterError,
} from './constants.ts'
import {
  encounterId as deriveEncounterId, guardDamage, rewardId, strikeDamage,
} from './content.ts'
import type {
  Action, ChoiceAction, CloseResult, ContinueCheck, CreateEncounterOptions, DeadlineAnnouncement,
  DeadlineGuardResult, EncounterEconomy, EncounterJournalEntry, EncounterManifest, EncounterMember,
  EncounterRegistry, EncounterSnapshot, EncounterState, EncounterTelegraph, EnemyAction, ExitResult,
  MendResult, PeacefulDuplicateResult, PeacefulResult, RejoinResult, RewardReceipt, StrikeResult,
  SubmitChoiceResult, SurrenderResult, TurnOutcome, WithdrawResult,
} from './types.ts'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}
function isHex64(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
}
function activeMembers(enc: EncounterState): EncounterMember[] {
  return Object.keys(enc.members).sort()
    .map((actor) => enc.members[actor])
    .filter((m) => m.status === 'active')
}
function sortedMemberIds(enc: EncounterState): string[] {
  return Object.keys(enc.members).sort()
}
function requireMember(enc: EncounterState, actor: string): EncounterMember {
  const member = enc.members[actor]
  if (!member) throw new EncounterError('NOT_MEMBER')
  return member
}
function requireActiveMember(enc: EncounterState, actor: string): EncounterMember {
  const member = requireMember(enc, actor)
  if (member.status !== 'active') throw new EncounterError('NOT_ACTIVE')
  return member
}
function opponentOf(enc: EncounterState, registry: EncounterRegistry) {
  return registry.opponents[enc.manifest.opponentId]
}
function stageOf(enc: EncounterState, registry: EncounterRegistry) {
  return opponentOf(enc, registry).stages[enc.enemyStage]
}
function computeTelegraph(enc: EncounterState, registry: EncounterRegistry): EncounterTelegraph {
  const opponent = opponentOf(enc, registry)
  const stage = opponent.stages[enc.enemyStage]
  const moveId = stage.pattern[(enc.turn - 1) % stage.pattern.length]
  const tele = opponent.telegraphs.find((t) => t.id === moveId)!
  const candidates = activeMembers(enc)
    .slice()
    .sort((a, b) => b.threat - a.threat || (a.actor < b.actor ? -1 : a.actor > b.actor ? 1 : 0))
  const target = candidates.length ? candidates[0].actor : null
  return {
    turn: enc.turn,
    stage: enc.enemyStage,
    code: tele.code,
    text: tele.text,
    icon: tele.icon,
    damage: tele.damage,
    target,
  }
}

export function createEncounter(registry: EncounterRegistry, opts: CreateEncounterOptions): EncounterState {
  const {
    profileId, seed, realm, site, generation, encounterDef,
    participants, profileType = 'open', deadlineTick = null,
  } = opts || ({} as Partial<CreateEncounterOptions>)
  if (typeof profileId !== 'string' || profileId.length === 0 || profileId.length > 128) {
    throw new EncounterError('BAD_PROFILE')
  }
  if (!Number.isSafeInteger(seed) || (seed as number) < 0 || (seed as number) > 0xffffffff) {
    throw new EncounterError('BAD_CONTENT', 'seed')
  }
  const def = registry.encounters[encounterDef as string]
  if (!def) throw new EncounterError('UNKNOWN_CONTENT')
  if (def.realm !== realm) throw new EncounterError('WRONG_REALM')
  if (def.site !== site) throw new EncounterError('BAD_SITE')
  if (!Number.isSafeInteger(generation) || (generation as number) < 0) {
    throw new EncounterError('BAD_CONTENT', 'generation')
  }
  if (!['open', 'stewarded'].includes(profileType)) {
    throw new EncounterError('BAD_PROFILE')
  }
  if (!Array.isArray(participants) || participants.length < 1 || participants.length > MAX_PARTY) {
    throw new EncounterError('BAD_PARTY')
  }
  const ordered = [...participants].sort()
  for (const actor of ordered) {
    if (!isHex64(actor)) throw new EncounterError('BAD_PARTICIPANT')
  }
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i] === ordered[i - 1]) throw new EncounterError('DUPLICATE_PARTICIPANT')
  }
  const opponent = registry.opponents[def.opponent]
  const id = deriveEncounterId(profileId, realm, site, generation as number)
  const manifest: EncounterManifest = {
    formatVersion: ENCOUNTER_FORMAT_VERSION,
    encounterId: id,
    profileId,
    seed,
    realm,
    site,
    generation,
    contentVersion: registry.contentVersion,
    encounterDef,
    name: def.name,
    difficulty: def.difficulty,
    opponentId: def.opponent,
    opponentName: opponent.name,
    opponentKind: opponent.kind,
    storyId: def.storyId,
    stages: opponent.stages.map((s) => ({
      id: s.id, name: s.name, maxHp: s.maxHp, armor: s.armor, pattern: [...s.pattern],
    })),
    participants: ordered.map((actor) => ({
      actor, maxHp: PLAYER_MAX_HP, attack: PLAYER_ATTACK, threat: 0,
    })),
    dropTable: def.dropTable.map((d) => ({ ...d })),
    peaceful: { steps: [...def.peaceful.steps], storyId: def.peaceful.storyId },
    tutorial: [...def.tutorial],
  }
  const members: Record<string, EncounterMember> = {}
  for (const actor of ordered) {
    members[actor] = {
      actor,
      hp: PLAYER_MAX_HP,
      maxHp: PLAYER_MAX_HP,
      attack: PLAYER_ATTACK,
      threat: 0,
      status: 'active',
      chosen: null,
      absent: false,
      guarding: false,
      deadlineGuard: false,
      rewardedSlots: [],
    }
  }
  return {
    formatVersion: ENCOUNTER_FORMAT_VERSION,
    id,
    profileId,
    profileType,
    seed,
    realm,
    site,
    generation,
    contentVersion: registry.contentVersion,
    encounterDef,
    manifest,
    phase: 'dormant',
    turn: 0,
    enemyStage: 0,
    enemyHp: opponent.stages[0].maxHp,
    enemyArmor: opponent.stages[0].armor,
    telegraph: null,
    members,
    continueRequired: false,
    continueVotes: {},
    storyGranted: false,
    won: false,
    peaceful: false,
    lastResolved: null,
    closedReason: null,
    deadlineTick,
    deadlineGuards: {},
    peacefulSteps: [],
  }
}

export function getManifest(enc: EncounterState): EncounterManifest {
  return clone(enc.manifest)
}

export function enterEncounter(enc: EncounterState, registry: EncounterRegistry): EncounterTelegraph {
  if (enc.phase !== 'dormant') throw new EncounterError('BAD_PHASE')
  enc.turn = 1
  enc.phase = 'telegraph'
  const telegraph = computeTelegraph(enc, registry)
  enc.telegraph = telegraph
  return clone(telegraph)
}

export function beginCollect(enc: EncounterState): 'collect' {
  if (enc.phase !== 'telegraph') throw new EncounterError('BAD_PHASE')
  enc.phase = 'collect'
  return 'collect'
}

export function submitChoice(enc: EncounterState, actor: string, turn: number, action: Action): SubmitChoiceResult {
  if (enc.phase !== 'collect') throw new EncounterError('BAD_PHASE')
  if (!(ACTIONS as readonly unknown[]).includes(action)) throw new EncounterError('BAD_ACTION')
  if (!Number.isSafeInteger(turn) || turn !== enc.turn) throw new EncounterError('STALE_TURN')
  if (enc.continueRequired) throw new EncounterError('VOTE_REQUIRED')
  const member = requireActiveMember(enc, actor)
  if (member.absent) throw new EncounterError('ABSENT')
  if (action === 'retreat') {
    const result = withdraw(enc, actor)
    return { action: 'retreat', duplicate: false, withdraw: result }
  }
  if (member.chosen === action) return { action, duplicate: true }
  if (member.chosen !== null) throw new EncounterError('CHOICE_CONFLICT')
  member.chosen = action
  return { action, duplicate: false }
}

export function markAbsent(enc: EncounterState, actor: string): EncounterMember {
  if (['closed', 'reward', 'retreat', 'dormant'].includes(enc.phase)) {
    throw new EncounterError('BAD_PHASE')
  }
  const member = requireActiveMember(enc, actor)
  member.absent = true
  return member
}

export function markPresent(enc: EncounterState, actor: string): EncounterMember {
  if (['closed', 'retreat', 'dormant'].includes(enc.phase)) {
    throw new EncounterError('BAD_PHASE')
  }
  const member = requireActiveMember(enc, actor)
  member.absent = false
  if (member.deadlineGuard) {
    member.deadlineGuard = false
    member.chosen = null
    delete enc.deadlineGuards[actor]
  }
  return member
}

export function announceDeadline(
  enc: EncounterState, economy: EncounterEconomy, tick: unknown, deadlineTick: number,
): DeadlineAnnouncement {
  if (!Number.isSafeInteger(deadlineTick) || deadlineTick < 0) {
    throw new EncounterError('BAD_DEADLINE')
  }
  let tickIndex: number
  try {
    tickIndex = economy.verifyOperatorTick(tick)
  } catch (err) {
    throw new EncounterError((err as { code?: string }).code || 'INVALID_TICK')
  }
  if (deadlineTick <= tickIndex) throw new EncounterError('BAD_DEADLINE')
  enc.deadlineTick = deadlineTick
  return { deadlineTick, announcedAt: tickIndex }
}

export function applyDeadlineGuard(enc: EncounterState, economy: EncounterEconomy, tick: unknown): DeadlineGuardResult {
  if (enc.deadlineTick === null) throw new EncounterError('NO_DEADLINE')
  let tickIndex: number
  try {
    tickIndex = economy.verifyOperatorTick(tick)
  } catch (err) {
    throw new EncounterError((err as { code?: string }).code || 'INVALID_TICK')
  }
  if (tickIndex < enc.deadlineTick) throw new EncounterError('TICK_BEFORE_DEADLINE')
  if (enc.phase !== 'collect') throw new EncounterError('BAD_PHASE')
  const assigned: string[] = []
  for (const actor of sortedMemberIds(enc)) {
    const m = enc.members[actor]
    if (m.status !== 'active') continue
    if (!m.absent) continue
    if (m.chosen === null) {
      m.chosen = 'guard'
      m.deadlineGuard = true
      enc.deadlineGuards[actor] = true
      assigned.push(actor)
    }
  }
  return { tick: tickIndex, assigned }
}

function checkContinueVotes(enc: EncounterState): ContinueCheck {
  const actives = activeMembers(enc)
  if (actives.length === 0) {
    enc.continueRequired = false
    enc.phase = 'retreat'
    enc.closedReason = 'withdrawn'
    enc.telegraph = null
    return { continued: false, phase: 'retreat' }
  }
  const present = actives.filter((m) => !m.absent)
  if (present.length !== actives.length) {
    return { continued: false, pending: true, phase: enc.phase }
  }
  const votes = present.map((m) => enc.continueVotes[m.actor])
  if (votes.some((v) => v === undefined)) {
    return { continued: false, pending: true, phase: enc.phase }
  }
  if (votes.every((v) => v === true)) {
    enc.continueRequired = false
    enc.continueVotes = {}
    return { continued: true, phase: enc.phase }
  }
  enc.continueRequired = false
  enc.continueVotes = {}
  enc.phase = 'retreat'
  enc.closedReason = 'vote_declined'
  enc.won = false
  enc.telegraph = null
  return { continued: false, phase: 'retreat' }
}

export function voteContinue(enc: EncounterState, actor: string, yes: boolean): ContinueCheck {
  if (!enc.continueRequired) throw new EncounterError('VOTE_NOT_REQUIRED')
  const member = requireActiveMember(enc, actor)
  if (member.absent) throw new EncounterError('ABSENT')
  const existing = enc.continueVotes[actor]
  if (existing !== undefined && existing !== yes) throw new EncounterError('VOTE_CONFLICT')
  enc.continueVotes[actor] = yes
  return checkContinueVotes(enc)
}

export function withdraw(enc: EncounterState, actor: string): WithdrawResult {
  if (!['telegraph', 'collect'].includes(enc.phase)) throw new EncounterError('BAD_PHASE')
  const member = requireActiveMember(enc, actor)
  member.status = 'retreated'
  member.chosen = null
  member.guarding = false
  member.deadlineGuard = false
  delete enc.deadlineGuards[actor]
  delete enc.continueVotes[actor]
  const actives = activeMembers(enc)
  if (actives.length === 0) {
    enc.continueRequired = false
    enc.phase = 'retreat'
    enc.closedReason = 'withdrawn'
    enc.telegraph = null
    return { continued: false, phase: 'retreat', continueRequired: false }
  }
  if (enc.profileType === 'open') {
    enc.continueRequired = true
    enc.continueVotes = {}
    return { continued: false, pending: true, phase: enc.phase, continueRequired: true }
  }
  return { continued: true, phase: enc.phase, continueRequired: false }
}

export function exitEncounter(enc: EncounterState, actor: string): ExitResult {
  if (!['telegraph', 'collect', 'resolve'].includes(enc.phase)) {
    throw new EncounterError('BAD_PHASE')
  }
  const member = requireActiveMember(enc, actor)
  member.status = 'exited'
  member.chosen = null
  member.guarding = false
  member.absent = false
  member.deadlineGuard = false
  delete enc.deadlineGuards[actor]
  delete enc.continueVotes[actor]
  const actives = activeMembers(enc)
  if (actives.length === 0) {
    enc.continueRequired = false
    enc.continueVotes = {}
    enc.phase = 'retreat'
    enc.closedReason = 'abandoned'
    enc.won = false
    enc.telegraph = null
    return { phase: 'retreat', remaining: 0, closedReason: 'abandoned' }
  }
  if (enc.continueRequired) {
    const outcome = checkContinueVotes(enc)
    return { ...outcome, remaining: activeMembers(enc).length }
  }
  return { phase: enc.phase, remaining: actives.length }
}

export function resolveTurn(enc: EncounterState, turn: number, registry: EncounterRegistry): TurnOutcome {
  if (enc.lastResolved && enc.lastResolved.turn === turn) {
    return clone(enc.lastResolved)
  }
  if (enc.phase !== 'collect') throw new EncounterError('BAD_PHASE')
  if (!Number.isSafeInteger(turn) || turn !== enc.turn) throw new EncounterError('STALE_TURN')
  if (enc.continueRequired) throw new EncounterError('VOTE_REQUIRED')
  const actives = activeMembers(enc)
  if (actives.length === 0) throw new EncounterError('BAD_PHASE')
  for (const m of actives) {
    if (m.absent && !m.deadlineGuard) throw new EncounterError('ABSENT_BLOCKS')
  }
  for (const m of actives) {
    if (m.chosen === null) throw new EncounterError('PENDING_CHOICES')
  }
  enc.phase = 'resolve'
  const guarded: string[] = []
  // Fixed order: Guard, Mend, Assist, Strikes, enemy action, status decay.
  for (const m of actives) {
    if (m.chosen === 'guard') {
      m.guarding = true
      guarded.push(m.actor)
      m.threat += THREAT_GAIN.guard
    }
  }
  const mends: MendResult[] = []
  for (const m of actives) {
    if (m.chosen !== 'mend') continue
    const sortedByHp = activeMembers(enc).slice().sort((a, b) =>
      a.hp - b.hp || (a.actor < b.actor ? -1 : a.actor > b.actor ? 1 : 0))
    const target = sortedByHp[0]
    const before = target.hp
    target.hp = Math.min(target.maxHp, target.hp + MEND_HEAL)
    mends.push({ actor: m.actor, target: target.actor, healed: target.hp - before })
    m.threat += THREAT_GAIN.mend
  }
  const assistMembers = actives.filter((m) => m.chosen === 'assist')
  const assistBonus = assistMembers.length > 0 ? ASSIST_BONUS : 0
  for (const m of assistMembers) m.threat += THREAT_GAIN.assist

  const opponent = opponentOf(enc, registry)
  const strikes: StrikeResult[] = []
  let damageDealt = 0
  let stageAdvanced = false
  let enemyDefeated = false
  for (const m of actives) {
    if (m.chosen !== 'strike') continue
    if (enemyDefeated) continue
    m.threat += THREAT_GAIN.strike
    const armor = opponent.stages[enc.enemyStage].armor
    const dmg = strikeDamage(m.attack, assistBonus, armor)
    const before = enc.enemyHp
    enc.enemyHp = Math.max(0, enc.enemyHp - dmg)
    const dealt = before - enc.enemyHp
    damageDealt += dealt
    strikes.push({ actor: m.actor, rawDamage: dmg, dealt, enemyHp: enc.enemyHp, stage: enc.enemyStage })
    if (enc.enemyHp === 0) {
      if (enc.enemyStage + 1 < opponent.stages.length) {
        enc.enemyStage += 1
        enc.enemyHp = opponent.stages[enc.enemyStage].maxHp
        enc.enemyArmor = opponent.stages[enc.enemyStage].armor
        stageAdvanced = true
      } else {
        enemyDefeated = true
        enc.won = true
        enc.storyGranted = true
        enc.phase = 'reward'
        enc.closedReason = null
        enc.telegraph = null
      }
    }
  }
  const memberHp: Record<string, number> = {}
  for (const actor of sortedMemberIds(enc)) memberHp[actor] = enc.members[actor].hp

  let outcome: TurnOutcome
  if (enemyDefeated) {
    for (const m of actives) { m.guarding = false }
    const choices: Record<string, ChoiceAction | null> = {}
    for (const m of actives) choices[m.actor] = m.chosen
    for (const m of actives) m.chosen = null
    outcome = {
      turn,
      phase: 'reward',
      won: true,
      enemyDefeated: true,
      stageAdvanced,
      damageDealt,
      strikes,
      mends,
      guarded,
      assistBonus,
      enemyAction: null,
      nextTurn: null,
      telegraph: null,
      memberHp,
      storyGranted: true,
      choices,
    }
    enc.lastResolved = clone(outcome)
    return outcome
  }

  let enemyAction: EnemyAction | null = null
  const tele = enc.telegraph
  if (tele && tele.damage > 0) {
    let target: EncounterMember | null | undefined = tele.target === null ? undefined : enc.members[tele.target]
    if (!target || target.status !== 'active') {
      const sorted = activeMembers(enc).slice().sort((a, b) =>
        b.threat - a.threat || (a.actor < b.actor ? -1 : a.actor > b.actor ? 1 : 0))
      target = sorted[0] || null
    }
    if (target) {
      const rawDamage = tele.damage
      const dmg = target.guarding ? guardDamage(rawDamage) : rawDamage
      target.hp = Math.max(0, target.hp - dmg)
      enemyAction = {
        target: target.actor,
        telegraphCode: tele.code,
        rawDamage,
        damage: dmg,
        guarded: target.guarding,
        targetHp: target.hp,
      }
    }
  } else if (tele) {
    enemyAction = {
      target: null, telegraphCode: tele.code, rawDamage: 0, damage: 0, guarded: false,
    }
  }
  for (const actor of sortedMemberIds(enc)) memberHp[actor] = enc.members[actor].hp
  // Status decay: clear guard + choices.
  for (const m of activeMembers(enc)) { m.guarding = false }
  const choices: Record<string, ChoiceAction | null> = {}
  for (const m of actives) choices[m.actor] = m.chosen
  for (const m of actives) m.chosen = null
  for (const actor of Object.keys(enc.deadlineGuards)) {
    enc.members[actor].deadlineGuard = false
  }
  enc.deadlineGuards = {}

  const allDown = activeMembers(enc).every((m) => m.hp === 0)
  if (allDown) {
    enc.phase = 'retreat'
    enc.closedReason = 'defeated'
    enc.won = false
    enc.telegraph = null
    outcome = {
      turn, phase: 'retreat', won: false, enemyDefeated: false, stageAdvanced,
      damageDealt, strikes, mends, guarded, assistBonus, enemyAction,
      nextTurn: null, telegraph: null, memberHp, storyGranted: enc.storyGranted,
      choices, closedReason: 'defeated',
    }
  } else if (enc.turn >= MAX_TURNS) {
    enc.phase = 'retreat'
    enc.closedReason = 'turn_cap'
    enc.won = false
    enc.telegraph = null
    outcome = {
      turn, phase: 'retreat', won: false, enemyDefeated: false, stageAdvanced,
      damageDealt, strikes, mends, guarded, assistBonus, enemyAction,
      nextTurn: null, telegraph: null, memberHp, storyGranted: enc.storyGranted,
      choices, closedReason: 'turn_cap',
    }
  } else {
    enc.turn += 1
    enc.phase = 'telegraph'
    const next = computeTelegraph(enc, registry)
    enc.telegraph = next
    outcome = {
      turn, phase: 'telegraph', won: false, enemyDefeated: false, stageAdvanced,
      damageDealt, strikes, mends, guarded, assistBonus, enemyAction,
      nextTurn: enc.turn, telegraph: clone(next), memberHp,
      storyGranted: enc.storyGranted, choices,
    }
  }
  enc.lastResolved = clone(outcome)
  return outcome
}

export function resolvePeaceful(
  enc: EncounterState, registry: EncounterRegistry, actor: string, steps: readonly unknown[],
): PeacefulDuplicateResult | PeacefulResult {
  const def = registry.encounters[enc.encounterDef]
  if (!Array.isArray(steps) || steps.some((s) => typeof s !== 'string')) {
    throw new EncounterError('BAD_PEACEFUL_STEPS')
  }
  if (steps.length !== def.peaceful.steps.length ||
      steps.some((s, i) => s !== def.peaceful.steps[i])) {
    throw new EncounterError('BAD_PEACEFUL_STEPS')
  }
  if (enc.peaceful && enc.won && enc.phase === 'reward') {
    if (enc.peacefulSteps.length === steps.length &&
        enc.peacefulSteps.every((s, i) => s === steps[i])) {
      return { duplicate: true, phase: 'reward', peaceful: true, storyId: def.peaceful.storyId }
    }
    throw new EncounterError('BAD_PEACEFUL_STEPS')
  }
  if (enc.phase !== 'dormant') throw new EncounterError('BAD_PHASE')
  const member = requireActiveMember(enc, actor)
  if (member.absent) throw new EncounterError('ABSENT')
  enc.peaceful = true
  enc.won = true
  enc.storyGranted = true
  enc.phase = 'reward'
  enc.turn = 0
  enc.closedReason = null
  enc.telegraph = null
  enc.peacefulSteps = [...steps]
  return {
    duplicate: false,
    phase: 'reward',
    peaceful: true,
    storyId: def.peaceful.storyId,
    lines: def.peaceful.lines.map((l) => ({ ...l })),
  }
}

export function surrenderActor(enc: EncounterState, actor: string): SurrenderResult {
  if (enc.phase === 'closed') return { phase: 'closed', surrendered: false }
  const member = requireMember(enc, actor)
  if (member.status !== 'active') throw new EncounterError('NOT_ACTIVE')
  member.status = 'exited'
  member.chosen = null
  member.guarding = false
  member.absent = false
  member.deadlineGuard = false
  delete enc.deadlineGuards[actor]
  delete enc.continueVotes[actor]
  const actives = activeMembers(enc)
  if (actives.length === 0) {
    enc.phase = 'retreat'
    enc.closedReason = 'surrender'
    enc.won = false
    enc.telegraph = null
    enc.continueRequired = false
    return { phase: 'retreat', surrendered: true, closedReason: 'surrender' }
  }
  return { phase: enc.phase, surrendered: true }
}

export function closeEncounter(enc: EncounterState): CloseResult {
  if (enc.phase === 'closed') return { phase: 'closed', duplicate: true }
  if (!['reward', 'retreat'].includes(enc.phase)) throw new EncounterError('BAD_PHASE')
  enc.phase = 'closed'
  enc.telegraph = null
  enc.continueRequired = false
  return { phase: 'closed', duplicate: false, won: enc.won, peaceful: enc.peaceful }
}

export function expectedReward(
  enc: EncounterState, actor: string, slot: string, economy: EncounterEconomy,
): RewardReceipt {
  if (!enc.won || enc.peaceful || enc.phase !== 'reward') {
    throw new EncounterError('NO_REWARD')
  }
  const member = requireMember(enc, actor)
  if (member.status !== 'active') throw new EncounterError('NOT_ACTIVE')
  const drop = enc.manifest.dropTable.find((d) => d.slot === slot)
  if (!drop) throw new EncounterError('UNKNOWN_SLOT')
  if (member.rewardedSlots.includes(slot)) throw new EncounterError('ALREADY_REWARDED')
  const group = economy.realmGroup(enc.realm)
  if (!group) throw new EncounterError('UNKNOWN_REALM')
  return {
    source: drop.source,
    receiptId: rewardId(enc.id, actor, slot),
    group,
    realm: enc.realm,
    actor,
    asset: drop.asset,
    amount: drop.amount,
  }
}

export function claimReward(
  enc: EncounterState, economy: EncounterEconomy, actor: string, slot: string, receipt: RewardReceipt,
): unknown {
  const expected = expectedReward(enc, actor, slot, economy)
  if (!receipt || typeof receipt !== 'object') throw new EncounterError('REWARD_MISMATCH')
  for (const key of ['source', 'receiptId', 'group', 'realm', 'actor', 'asset', 'amount']) {
    if (receipt[key as keyof RewardReceipt] !== expected[key as keyof RewardReceipt]) throw new EncounterError('REWARD_MISMATCH', key)
  }
  let grant: unknown
  try {
    grant = economy.grantSourceReward(receipt)
  } catch (err) {
    throw new EncounterError((err as { code?: string }).code || 'ECONOMY_DENIED')
  }
  const member = enc.members[actor]
  member.rewardedSlots.push(slot)
  member.rewardedSlots.sort()
  return grant
}

export function journalEntry(enc: EncounterState, registry: EncounterRegistry): EncounterJournalEntry | null {
  if (!enc.storyGranted) return null
  const def = registry.encounters[enc.encounterDef]
  const text = enc.peaceful
    ? def.peaceful.lines[0].text
    : `Completed ${def.name} with ${activeMembers(enc).map((m) => m.actor).length || Object.keys(enc.members).length} traveler(s).`
  return {
    id: `encounter:${enc.id}`,
    kind: 'encounter',
    encounterId: enc.id,
    storyId: enc.manifest.storyId,
    title: def.name,
    text,
    peaceful: enc.peaceful,
    won: enc.won,
  }
}

export function snapshotFields(): (keyof EncounterSnapshot)[] {
  return [
    'id', 'profileId', 'seed', 'realm', 'site', 'generation', 'contentVersion',
    'encounterDef', 'phase', 'turn', 'enemyStage', 'enemyHp', 'enemyArmor',
    'telegraph', 'members', 'continueRequired', 'continueVotes', 'storyGranted',
    'won', 'peaceful', 'lastResolved', 'closedReason', 'deadlineTick',
    'deadlineGuards', 'peacefulSteps', 'manifest',
  ]
}

export function snapshotEncounter(enc: EncounterState): EncounterSnapshot {
  const out: Record<string, unknown> = {}
  for (const field of snapshotFields()) out[field] = clone(enc[field])
  return out as unknown as EncounterSnapshot
}

export function restoreEncounter(data: EncounterSnapshot | EncounterState): EncounterState {
  const enc = clone(data) as EncounterState
  if (!(PHASES as readonly unknown[]).includes(enc.phase)) throw new EncounterError('BAD_PHASE')
  return enc
}

export class EncounterBook {
  encounters: Record<string, EncounterState> = {}
  activeByActor: Record<string, string> = {}

  start(registry: EncounterRegistry, opts: CreateEncounterOptions): string {
    const enc = createEncounter(registry, opts)
    for (const actor of Object.keys(enc.members)) {
      if (this.activeByActor[actor]) throw new EncounterError('PARALLEL_RUN')
    }
    if (this.encounters[enc.id]) throw new EncounterError('DUPLICATE_RUN')
    this.encounters[enc.id] = enc
    for (const actor of Object.keys(enc.members)) this.activeByActor[actor] = enc.id
    return enc.id
  }

  require(id: string): EncounterState {
    const enc = this.encounters[id]
    if (!enc) throw new EncounterError('UNKNOWN_ENCOUNTER')
    return enc
  }

  get(id: string): EncounterState | null {
    return this.encounters[id] || null
  }

  activeFor(actor: string): string | null {
    return this.activeByActor[actor] || null
  }

  cleanup(id: string): void {
    const enc = this.require(id)
    if (['retreat', 'closed'].includes(enc.phase)) {
      for (const actor of Object.keys(this.activeByActor)) {
        if (this.activeByActor[actor] === id) delete this.activeByActor[actor]
      }
      return
    }
    for (const actor of Object.keys(enc.members)) {
      if (enc.members[actor].status !== 'active' && this.activeByActor[actor] === id) {
        delete this.activeByActor[actor]
      }
    }
  }

  enter(id: string, registry: EncounterRegistry): EncounterTelegraph {
    return enterEncounter(this.require(id), registry)
  }

  beginCollect(id: string): 'collect' {
    return beginCollect(this.require(id))
  }

  submitChoice(id: string, actor: string, turn: number, action: Action): SubmitChoiceResult {
    return submitChoice(this.require(id), actor, turn, action)
  }

  markAbsent(id: string, actor: string): EncounterMember {
    return markAbsent(this.require(id), actor)
  }

  markPresent(id: string, actor: string): EncounterMember {
    return markPresent(this.require(id), actor)
  }

  rejoin(actor: string, id: string): RejoinResult {
    if (this.activeByActor[actor] !== id) throw new EncounterError('NOT_ACTIVE')
    const member = this.markPresent(id, actor)
    return { encounterId: id, absent: member.absent, turn: this.require(id).turn }
  }

  announceDeadline(id: string, economy: EncounterEconomy, tick: unknown, deadlineTick: number): DeadlineAnnouncement {
    return announceDeadline(this.require(id), economy, tick, deadlineTick)
  }

  applyDeadlineGuard(id: string, economy: EncounterEconomy, tick: unknown): DeadlineGuardResult {
    return applyDeadlineGuard(this.require(id), economy, tick)
  }

  voteContinue(id: string, actor: string, yes: boolean): ContinueCheck {
    const enc = this.require(id)
    const out = voteContinue(enc, actor, yes)
    this.cleanup(id)
    return out
  }

  withdraw(id: string, actor: string): WithdrawResult {
    const enc = this.require(id)
    const out = withdraw(enc, actor)
    this.cleanup(id)
    return out
  }

  exit(id: string, actor: string): ExitResult {
    const enc = this.require(id)
    const out = exitEncounter(enc, actor)
    this.cleanup(id)
    return out
  }

  resolveTurn(id: string, turn: number, registry: EncounterRegistry): TurnOutcome {
    const enc = this.require(id)
    const out = resolveTurn(enc, turn, registry)
    this.cleanup(id)
    return out
  }

  resolvePeaceful(id: string, registry: EncounterRegistry, actor: string, steps: readonly unknown[]): PeacefulDuplicateResult | PeacefulResult {
    const enc = this.require(id)
    return resolvePeaceful(enc, registry, actor, steps)
  }

  claimReward(id: string, economy: EncounterEconomy, actor: string, slot: string, receipt: RewardReceipt): unknown {
    return claimReward(this.require(id), economy, actor, slot, receipt)
  }

  surrenderActor(id: string, actor: string): SurrenderResult {
    const out = surrenderActor(this.require(id), actor)
    this.cleanup(id)
    return out
  }

  travelSurrender(actor: string, destRealm: string): string | null {
    const id = this.activeByActor[actor]
    if (!id) return null
    const enc = this.require(id)
    if (enc.realm === destRealm) return null
    surrenderActor(enc, actor)
    this.cleanup(id)
    return id
  }

  close(id: string): CloseResult {
    const enc = this.require(id)
    const out = closeEncounter(enc)
    this.cleanup(id)
    return out
  }
}

// Client-side, pure encounter view models for P13: controls, keyboard focus,
// accessible text alternatives to color telegraphs, concise tutorial, fail /
// retry hints, journal entries and P07 visibility projection. No render loop
// and no durable authority here.
import { ACTION_KEY_HINTS, ACTION_LABELS, ACTIONS } from './constants.ts'
import { journalEntry } from './engine.ts'
import { rewardId } from './content.ts'
import { projectItem } from '../../safety/src/index.ts'
import type { ContentItem, ProjectedItem, ProjectionOptions } from '../../safety/src/index.ts'
import type {
  Action, ClaimRequest, ClaimableReward, ControlDisabledReason, ControlView, EncounterJournalEntry,
  EncounterRegistry, EncounterState, EncounterView, MemberView, NpcDef,
} from './types.ts'

function sortedMembers(enc: EncounterState): MemberView[] {
  return Object.keys(enc.members).sort().map((actor) => {
    const m = enc.members[actor]
    return {
      actor,
      shortId: actor.slice(0, 8),
      hp: m.hp,
      maxHp: m.maxHp,
      status: m.status,
      threat: m.threat,
      chosen: m.chosen,
      absent: m.absent,
      guarding: m.guarding,
      deadlineGuard: m.deadlineGuard,
      rewardedSlots: [...m.rewardedSlots],
    }
  })
}

export function createEncounterView(
  enc: EncounterState, registry: EncounterRegistry, { actor = null }: { actor?: string | null } = {},
): EncounterView {
  const def = registry.encounters[enc.encounterDef]
  const members = sortedMembers(enc)
  const own = actor ? enc.members[actor] || null : null
  const controls: ControlView[] = ACTIONS.map((action) => {
    let disabledReason: ControlDisabledReason | null = null
    if (enc.phase !== 'collect') disabledReason = 'NOT_COLLECTING'
    else if (enc.continueRequired) disabledReason = 'CONTINUE_VOTE_REQUIRED'
    else if (actor && !own) disabledReason = 'NOT_MEMBER'
    else if (actor && own && own.status !== 'active') disabledReason = 'NOT_ACTIVE'
    else if (actor && own && own.absent) disabledReason = 'ABSENT'
    else if (actor && own && own.chosen !== null) {
      disabledReason = own.chosen === action ? 'ALREADY_CHOSEN_SAME' : 'ALREADY_CHOSEN_OTHER'
    }
    return {
      action,
      label: ACTION_LABELS[action],
      keyHint: ACTION_KEY_HINTS[action],
      disabled: disabledReason !== null,
      disabledReason,
    }
  })
  const telegraph = enc.telegraph ? {
    ...enc.telegraph,
    ariaLabel: `${enc.telegraph.code}: ${enc.telegraph.text} Incoming damage ${enc.telegraph.damage}.` +
      (enc.telegraph.target ? ` Target ${enc.telegraph.target.slice(0, 8)}.` : ''),
    textAlternative: `${enc.telegraph.code} — ${enc.telegraph.text} (damage ${enc.telegraph.damage}; icon ${enc.telegraph.icon})`,
  } : null
  const tutorial = def ? [...def.tutorial] : []
  const retryable = ['retreat', 'closed'].includes(enc.phase) && !enc.won
  const journal = journalEntry(enc, registry)
  const claimable: ClaimableReward[] = []
  if (enc.phase === 'reward' && enc.won && !enc.peaceful) {
    for (const member of members) {
      if (member.status !== 'active') continue
      for (const drop of enc.manifest.dropTable) {
        if (!member.rewardedSlots.includes(drop.slot)) {
          claimable.push({
            actor: member.actor,
            slot: drop.slot,
            asset: drop.asset,
            amount: drop.amount,
            source: drop.source,
            rewardId: rewardId(enc.id, member.actor, drop.slot),
          })
        }
      }
    }
  }
  return {
    id: enc.id,
    phase: enc.phase,
    turn: enc.turn,
    turnCap: 20,
    encounterName: def ? def.name : enc.encounterDef,
    difficulty: enc.manifest.difficulty,
    enemy: {
      id: enc.manifest.opponentId,
      name: enc.manifest.opponentName,
      stage: enc.enemyStage,
      stages: enc.manifest.stages.length,
      stageName: enc.manifest.stages[enc.enemyStage].name,
      hp: enc.enemyHp,
      maxHp: enc.manifest.stages[enc.enemyStage].maxHp,
      armor: enc.enemyArmor,
    },
    telegraph,
    members,
    controls,
    keyboardFocusOrder: controls.map((c) => c.action),
    continueRequired: enc.continueRequired,
    continueVotes: { ...enc.continueVotes },
    tutorial,
    failRetry: {
      canRetry: retryable,
      reason: enc.closedReason,
      hint: retryable
        ? 'Form a new run under a new generation; committed spends are not refunded.'
        : null,
    },
    storyId: enc.storyGranted ? enc.manifest.storyId : null,
    journal,
    claimable,
    phaseSequence: ['dormant', 'telegraph', 'collect', 'resolve', 'reward', 'retreat', 'closed'],
  }
}

export function projectEncounterJournal(
  enc: EncounterState, registry: EncounterRegistry, options: ProjectionOptions = {},
): ProjectedItem | null {
  const entry = journalEntry(enc, registry)
  if (!entry) return null
  // EncounterJournalEntry has no index signature; projectItem only reads identity/label fields.
  return projectItem(entry as unknown as ContentItem, {
    surface: options.surface || 'journal',
    preferences: options.preferences || null,
    moderatorHidden: options.moderatorHidden || null,
    kind: 'encounter',
  })
}

export function projectEncounterItem<T extends ContentItem>(item: T, options: ProjectionOptions = {}): ProjectedItem<T> {
  return projectItem(item, {
    surface: options.surface || 'mapPreview',
    preferences: options.preferences || null,
    moderatorHidden: options.moderatorHidden || null,
    kind: options.kind || 'encounter',
  })
}

export function projectNpcList(registry: EncounterRegistry, realm: string, options: ProjectionOptions = {}): ProjectedItem[] {
  return Object.values(registry.npcs)
    .filter((npc) => npc.realm === realm)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((npc) => projectItem({
      id: `npc:${npc.id}`,
      kind: 'npc',
      name: npc.name,
      title: npc.name,
      role: npc.role,
      storyId: npc.storyId,
      pointsToEncounter: npc.pointsToEncounter || null,
    }, {
      surface: options.surface || 'mapPreview',
      preferences: options.preferences || null,
      moderatorHidden: options.moderatorHidden || null,
      kind: 'npc',
    }))
}

export function buildClaimRequest(enc: EncounterState, actor: string, slot: string, group: string): ClaimRequest | null {
  const member = enc.members[actor]
  if (!member || member.status !== 'active') return null
  const drop = enc.manifest.dropTable.find((d) => d.slot === slot)
  if (!drop) return null
  if (member.rewardedSlots.includes(slot)) return null
  if (!enc.won || enc.peaceful || enc.phase !== 'reward') return null
  return {
    encounterId: enc.id,
    actor,
    slot,
    receipt: {
      source: drop.source,
      receiptId: rewardId(enc.id, actor, slot),
      group,
      realm: enc.realm,
      actor,
      asset: drop.asset,
      amount: drop.amount,
    },
  }
}

export function simulateFramePolling(
  enc: EncounterState, registry: EncounterRegistry, frames: number, { actor = null }: { actor?: string | null } = {},
): EncounterView | null {
  // Client animation frames only read projections; engine state is untouched.
  let last: EncounterView | null = null
  for (let i = 0; i < frames; i++) last = createEncounterView(enc, registry, { actor })
  return last
}

// P10 encounter constants. Balance defaults are proposed and pinned by
// tests/encounters/golden-vectors.json; changes require new golden vectors.

export const ENCOUNTER_FORMAT_VERSION = 1
export const CONTENT_SCHEMA = 'freeworld.encounters.content.v1'
export const MAX_CONTENT_BYTES = 65536
export const MAX_PARTY = 4
export const PLAYER_MAX_HP = 12
export const PLAYER_ATTACK = 5
export const ENEMY_ARMOR = 2
export const ENEMY_DAMAGE = 5
export const ASSIST_BONUS = 2
export const MEND_HEAL = 3
export const MAX_TURNS = 20
export const MAX_STAGES = 4
export const MAX_REWARD_SLOTS = 4
export const MAX_TEXT_CHARS = 160
export const MAX_TUTORIAL_STEPS = 8
export const MAX_PEACEFUL_STEPS = 6
export const NPC_FALLBACK_RADIUS = 6

export const ACTIONS = Object.freeze(['strike', 'guard', 'mend', 'assist', 'retreat'])
export const ACTION_LABELS = Object.freeze({
  strike: 'Strike',
  guard: 'Guard',
  mend: 'Mend',
  assist: 'Assist',
  retreat: 'Retreat',
})
export const ACTION_KEY_HINTS = Object.freeze({
  strike: '1', guard: '2', mend: '3', assist: '4', retreat: '5',
})
export const PHASES = Object.freeze([
  'dormant', 'telegraph', 'collect', 'resolve', 'reward', 'retreat', 'closed',
])
export const MEMBER_STATUSES = Object.freeze(['active', 'retreated', 'exited'])
export const NATIVE_ASSETS = Object.freeze([
  'wood', 'fiber', 'stone', 'seed', 'grain', 'crystal', 'water',
])
export const REWARD_SOURCES = Object.freeze(['loot', 'quest'])
export const THREAT_GAIN = Object.freeze({
  strike: 3, guard: 1, mend: 1, assist: 1, retreat: 0,
})

export const ENCOUNTER_STATE_FIELDS = Object.freeze([
  'id', 'profileId', 'seed', 'realm', 'site', 'generation', 'contentVersion',
  'encounterDef', 'phase', 'turn', 'enemyStage', 'enemyHp', 'enemyArmor',
  'telegraph', 'members', 'continueRequired', 'continueVotes', 'storyGranted',
  'won', 'peaceful', 'lastResolved', 'closedReason', 'deadlineTick',
  'deadlineGuards', 'peacefulSteps',
])

export class EncounterError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'EncounterError'
    this.code = code
    this.detail = detail
  }
}

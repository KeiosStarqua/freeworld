// P13 explicit UI state machines. No DOM or engine code here: main.js renders
// from these states and packages/ui/src/adapter.ts is the single action entry point.

export const JOURNEY_STATES = Object.freeze(['choosing', 'confirming', 'playing', 'failed'] as const)

export type JourneyStatus = (typeof JOURNEY_STATES)[number]
export type ProfileKind = 'solo' | 'shared' | (string & {})
export type JourneyLocale = 'en' | 'vi' | (string & {})

export interface JourneyState {
  status: JourneyStatus
  profileKind: ProfileKind
  profileId: string
  trust: string
  privacy: string
  durability: string
  visibility: string
  locale: JourneyLocale
  confirmedProfile: boolean
  error: string | null
}

export type JourneyOptions = Partial<Omit<JourneyState, 'status' | 'confirmedProfile' | 'error'>>

/** Keys SET_STATUS may write. */
export type JourneyStatusKey = 'durability' | 'visibility' | 'privacy' | 'trust' | 'locale'

export type JourneyEvent =
  | {
      type: 'SELECT_PROFILE'
      profileKind?: ProfileKind
      profileId?: string
      trust?: string
      privacy?: string
      visibility?: string
    }
  | { type: 'SET_STATUS'; key?: JourneyStatusKey | (string & {}); value?: string }
  | {
      type: 'UPDATE_STATUS'
      trust?: string
      privacy?: string
      durability?: string
      visibility?: string
    }
  | { type: 'CONFIRM_PROFILE' }
  | { type: 'ENTER_FAILED'; error?: string }
  | { type: 'REOPEN' }
  | { type: 'LOCALE'; locale: JourneyLocale }

export function createJourneyState({
  profileKind = 'solo',
  profileId = 'local',
  trust = 'open',
  privacy = 'local',
  durability = 'persistent',
  visibility = 'private',
  locale = 'en',
}: JourneyOptions = {}): JourneyState {
  return {
    status: 'choosing',
    profileKind,
    profileId,
    trust,
    privacy,
    durability,
    visibility,
    locale,
    confirmedProfile: false,
    error: null,
  }
}

// Reducer only decodes machine events; text is produced by strings.js.
export function journeyReduce(state: JourneyState, event: JourneyEvent = {} as JourneyEvent): JourneyState {
  switch (event.type) {
    case 'SELECT_PROFILE': {
      if (state.status === 'playing') return { ...state, status: 'choosing' }
      const profileKind = event.profileKind || state.profileKind
      const profileId = event.profileId ?? state.profileId
      return {
        ...state,
        status: 'confirming',
        profileKind,
        profileId,
        trust: event.trust ?? (profileKind === 'shared' ? 'open' : state.trust),
        privacy: event.privacy ?? (profileKind === 'shared' ? 'public' : 'local'),
        visibility: event.visibility ?? (profileKind === 'shared' ? 'public' : 'private'),
        confirmedProfile: false,
      }
    }
    case 'SET_STATUS': {
      if (event.key && ['durability', 'visibility', 'privacy', 'trust', 'locale'].includes(event.key))
        return { ...state, [event.key]: event.value } as JourneyState
      return state
    }
    case 'UPDATE_STATUS':
      return {
        ...state,
        trust: event.trust ?? state.trust,
        privacy: event.privacy ?? state.privacy,
        durability: event.durability ?? state.durability,
        visibility: event.visibility ?? state.visibility,
      }
    case 'CONFIRM_PROFILE': {
      if (state.status !== 'confirming' && state.status !== 'choosing') return state
      return { ...state, status: 'playing', confirmedProfile: true, error: null }
    }
    case 'ENTER_FAILED':
      return { ...state, status: 'failed', error: event.error || 'ENTER_FAILED' }
    case 'REOPEN':
      return { ...state, status: 'choosing', confirmedProfile: false }
    case 'LOCALE':
      return { ...state, locale: event.locale }
    default:
      return state
  }
}

export function canSpend(journey: JourneyState | null | undefined): boolean {
  return !!journey && journey.status === 'playing' && journey.confirmedProfile
}

export const IDENTITY_STATES = Object.freeze(['unconfirmed', 'confirmed', 'mismatch'] as const)

export type IdentityStatus = (typeof IDENTITY_STATES)[number]

export interface IdentityGate {
  status: IdentityStatus
  profileId: string
  pk: string | null
}

export function createIdentityGate(profileId = 'local'): IdentityGate {
  return { status: 'unconfirmed', profileId, pk: null }
}

// Restored identities must be explicitly confirmed against the selected
// profile before any spend is enabled. Any profile switch resets the gate.
export function confirmIdentity(
  gate: IdentityGate,
  { pk, profileId = gate.profileId }: { pk?: string | null; profileId?: string } = {},
): IdentityGate {
  if (!pk || typeof pk !== 'string') return { ...gate, status: 'mismatch', pk: null }
  if (profileId !== gate.profileId)
    return { ...gate, status: 'mismatch', pk, profileId }
  return { ...gate, status: 'confirmed', pk, profileId }
}

export function resetIdentityGate(gate: IdentityGate, profileId: string = gate.profileId): IdentityGate {
  return { status: 'unconfirmed', profileId, pk: null }
}

export function spendingAllowed(gate: IdentityGate | null | undefined, journey: JourneyState | null | undefined): boolean {
  return canSpend(journey) && gate?.status === 'confirmed'
}

// Pending selection epochs cancel stale click targets after a teleport.
export interface SelectionToken {
  epoch: number
  kind: string
  value: unknown
}

export class SelectionGuard {
  epoch: number
  pending: Map<object, SelectionToken>
  constructor() {
    this.epoch = 0
    this.pending = new Map()
  }
  token(kind: string, value: unknown): SelectionToken {
    return { epoch: this.epoch, kind, value }
  }
  remember(
    intent: { type?: string },
    token: SelectionToken = this.token(intent.type || 'intent', intent),
  ): SelectionToken {
    this.pending.set(intent, token)
    return token
  }
  teleport(): number {
    this.epoch += 1
    this.pending.clear()
    return this.epoch
  }
  isCurrent(token: SelectionToken | null | undefined): boolean {
    return !!token && token.epoch === this.epoch
  }
}

export interface DraftStore {
  set(key: string, value: string): void
  get(key: string): string
  delete(key: string): void
  snapshot(): Record<string, string>
  clear(): void
  readonly size: number
}

export function createDraftStore(): DraftStore {
  const drafts = new Map<string, string>()
  return {
    set(key, value) {
      drafts.set(key, value)
    },
    get(key) {
      return drafts.get(key) ?? ''
    },
    delete(key) {
      drafts.delete(key)
    },
    snapshot() {
      return Object.fromEntries(drafts)
    },
    clear() {
      drafts.clear()
    },
    get size() {
      return drafts.size
    },
  }
}

// Profile switches reset pending camera, peer labels, draft offers and
// selection so nothing from the old profile leaks into the new one.
export interface ProfileScopedUi {
  pendingCamera: null
  peerLabels: Map<string, string>
  draftOffer: { give: string; n: string; want: string; count: string; title: string }
  selectedListingId: null
  selectedTarget: null
  corrections: never[]
  stagedRestore: null
  journalFocusId: null
  mapCursor: null
  encounterPreview: null
  pendingImport: null
}

export function resetProfileScopedUi(
  state: { selection?: { teleport?: () => unknown } | null; drafts?: { clear?: () => void } | null } = {},
): ProfileScopedUi {
  const selection = state.selection
  if (selection?.teleport) selection.teleport()
  state.drafts?.clear?.()
  return {
    pendingCamera: null,
    peerLabels: new Map(),
    draftOffer: { give: '', n: '', want: '', count: '', title: '' },
    selectedListingId: null,
    selectedTarget: null,
    corrections: [],
    stagedRestore: null,
    journalFocusId: null,
    mapCursor: null,
    encounterPreview: null,
    pendingImport: null,
  }
}

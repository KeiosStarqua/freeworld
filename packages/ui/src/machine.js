// P13 explicit UI state machines. No DOM or engine code here: main.js renders
// from these states and packages/ui/src/adapter.js is the single action entry point.

export const JOURNEY_STATES = Object.freeze([
  'choosing',
  'confirming',
  'playing',
  'failed',
])

export function createJourneyState({
  profileKind = 'solo',
  profileId = 'local',
  trust = 'open',
  privacy = 'local',
  durability = 'persistent',
  visibility = 'private',
  locale = 'en',
} = {}) {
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
export function journeyReduce(state, event = {}) {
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
        return { ...state, [event.key]: event.value }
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

export function canSpend(journey) {
  return !!journey && journey.status === 'playing' && journey.confirmedProfile
}

export const IDENTITY_STATES = Object.freeze(['unconfirmed', 'confirmed', 'mismatch'])

export function createIdentityGate(profileId = 'local') {
  return { status: 'unconfirmed', profileId, pk: null }
}

// Restored identities must be explicitly confirmed against the selected
// profile before any spend is enabled. Any profile switch resets the gate.
export function confirmIdentity(gate, { pk, profileId = gate.profileId } = {}) {
  if (!pk || typeof pk !== 'string') return { ...gate, status: 'mismatch', pk: null }
  if (profileId !== gate.profileId)
    return { ...gate, status: 'mismatch', pk, profileId }
  return { ...gate, status: 'confirmed', pk, profileId }
}

export function resetIdentityGate(gate, profileId = gate.profileId) {
  return { status: 'unconfirmed', profileId, pk: null }
}

export function spendingAllowed(gate, journey) {
  return canSpend(journey) && gate?.status === 'confirmed'
}

// Pending selection epochs cancel stale click targets after a teleport.
export class SelectionGuard {
  constructor() {
    this.epoch = 0
    this.pending = new Map()
  }
  token(kind, value) {
    return { epoch: this.epoch, kind, value }
  }
  remember(intent, token = this.token(intent.type || 'intent', intent)) {
    this.pending.set(intent, token)
    return token
  }
  teleport() {
    this.epoch += 1
    this.pending.clear()
    return this.epoch
  }
  isCurrent(token) {
    return !!token && token.epoch === this.epoch
  }
}

export function createDraftStore() {
  const drafts = new Map()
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
export function resetProfileScopedUi(state = {}) {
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

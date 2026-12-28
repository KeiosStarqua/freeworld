// Pure selectors over RuntimeState. No DOM, no engine calls, no mutations;
// callers (React hooks or the legacy DOM view) can use these directly:
//   const hud = useStore(runtime.store, selectHud)
import {
  NEXT_GOALS,
  CATEGORIES,
  LOCALES,
  backupReminder,
  encountersForRealm,
  firstSessionSteps,
  inventoryProjection,
  marketPostingState,
  npcProjection,
  projectListings,
  projectProgression,
  reasonCodesFor,
  spendingAllowed,
  toolSummaries,
  t,
  translateError,
  travelerLabel,
  projectItem,
  gridLookup,
} from './ui.ts'
import seasonsRaw from '../../../content/seasons/registry.json' with { type: 'json' }
import type { StringKey } from '@freeworld/ui'
import type { RuntimeState, RuntimePlayer, RuntimeRealm } from './types.ts'

export { CATEGORIES, LOCALES, NEXT_GOALS, reasonCodesFor, toolSummaries, firstSessionSteps, encountersForRealm, gridLookup }

export const RESOURCES = [
  'Open ground',
  'Pine',
  'Stone',
  'Wild flax',
  'Crystal',
  'Oak',
] as const

export const ITEM_DESCRIPTIONS: Readonly<Record<string, string>> = Object.freeze({
  axe: 'Adds 2 wood to each tree harvest.',
  pick: 'Adds 2 to stone and crystal yields.',
  bread: 'Trade it or use it for community designs.',
  lantern: 'Use it to light a beacon.',
  plank: 'Two planks per craft.',
  cloth: 'Used in tents, mills and halls.',
  hut: 'Automatically marks your home.',
  hall: 'Permanent village center. Claims 9 × 9 tiles.',
  farm: 'Water to grow grain and seeds.',
  grove: 'Renewable wood and seeds.',
  bridge: 'Walk across water at full speed.',
  portal: 'A public route to another realm.',
  mill: 'Adds 2 to farm and grove harvests within four tiles.',
  fence: 'Mark the edge of your garden.',
  path: 'Lay a stone trail.',
  tent: 'Pitch a canvas shelter.',
  beacon: 'Build a glowing landmark.',
})

const tr = (state: RuntimeState, key: string, params: Record<string, unknown> = {}): string =>
  t(state.locale, key as StringKey, params)

export function errorText(state: RuntimeState, error: unknown, params: Record<string, unknown> = {}): string {
  return translateError(state.locale, error, params)
}

export const selectGame = (state: RuntimeState) => state.view?.game ?? null
export const selectView = (state: RuntimeState) => state.view
export const selectRealm = (state: RuntimeState) => state.realm
export const selectBook = (state: RuntimeState) => state.book
export const selectPk = (state: RuntimeState) => state.session.pk
export const selectShared = (state: RuntimeState) => state.session.shared
export const selectPresenceEnabled = (state: RuntimeState) => state.session.presenceEnabled

export function selectMe(state: RuntimeState): RuntimePlayer {
  const pk = state.session.pk
  return (state.view?.game.players[pk] as RuntimePlayer | undefined) || {
    realm: 'haven',
    bag: {},
    homes: {},
    memberships: {},
  }
}

export function selectWorld(state: RuntimeState): RuntimeRealm | null {
  const realm = state.realm
  return ((state.view?.game.realms[realm] as RuntimeRealm | undefined) || null)
}

export function selectPlayerName(state: RuntimeState, pk: string): string {
  const player = state.view?.game.players[pk]
  return player?.name || 'Scout ' + String(pk).slice(0, 5)
}

/** Rebuild the LocalPreferences-compatible filter object from the snapshot. */
export function prefsFor(state: RuntimeState) {
  const muted = new Set(state.prefs.muted)
  const blocked = new Set(state.prefs.blocked)
  const hidden = new Set(state.prefs.hiddenCategories)
  return {
    isMuted: (pk: unknown) => typeof pk === 'string' && muted.has(pk),
    isBlocked: (pk: unknown) => typeof pk === 'string' && blocked.has(pk),
    isCategoryHidden: (cat: unknown) => typeof cat === 'string' && hidden.has(cat),
    filterReason: ({ author, category }: { author?: unknown; category?: unknown } = {}) =>
      typeof author === 'string' && blocked.has(author)
        ? 'blocked'
        : typeof author === 'string' && muted.has(author)
          ? 'muted'
          : typeof category === 'string' && hidden.has(category)
            ? 'category'
            : null,
  }
}

/** Raw display label for a public key, safety-filtered (no HTML escaping). */
export function selectWho(state: RuntimeState, pk: string): string {
  const raw = selectPlayerName(state, pk)
  const prefs = prefsFor(state)
  const projected = projectItem(
    { id: pk, name: raw, pk },
    { surface: 'mapPreview', preferences: prefs, kind: 'traveler' },
  ) as { hidden?: boolean }
  if (projected.hidden) return tr(state, 'safety.placeholder')
  try {
    return travelerLabel({ pk, name: raw }).label
  } catch {
    return raw
  }
}

export function selectPlainItem(state: RuntimeState, k: string): string {
  const designs = state.view?.game.designs || {}
  return (designs[k]?.name || k[0].toUpperCase() + k.slice(1)) + (designs[k] ? ' · ' + k.slice(0, 4) : '')
}

export function selectItemText(state: RuntimeState, k: string, n: number): string {
  return n + ' × ' + selectPlainItem(state, k)
}

export function selectHave(state: RuntimeState, k: string): number {
  return (selectMe(state).bag || {})[k] || 0
}

export function selectWorldName(state: RuntimeState, id: string): string {
  return state.view?.game.realms[id]?.name || id
}

export interface PromptModel {
  kind: 'walk' | 'enter' | 'harvest' | 'water' | 'inspect' | 'gather' | 'build'
  label: string
  target: [number, number] | null
  action: unknown
  openTab: string | null
  buildingKind: string | null
}

export function selectPrompt(state: RuntimeState): PromptModel {
  const info = state.rendererInfo
  if (!info) {
    return { kind: 'walk', label: tr(state, 'prompt.walkCloser'), target: null, action: null, openTab: null, buildingKind: null }
  }
  const tgt = info.target
  const world = selectWorld(state)
  const b = world?.buildings?.[String(tgt)]
  const k = b?.kind
  if (info.distance > 2.22) {
    return { kind: 'walk', label: tr(state, 'prompt.walkCloser'), target: tgt, action: null, openTab: null, buildingKind: null }
  }
  if (k === 'portal') {
    return {
      kind: 'enter',
      label: tr(state, 'prompt.enter', { name: selectWorldName(state, String(b?.label || '')) }),
      target: tgt,
      action: { Travel: tgt },
      openTab: null,
      buildingKind: k,
    }
  }
  if ((k === 'farm' || k === 'grove') && b?.by === state.session.pk) {
    const ready = (b.growth ?? 0) >= (world?.grow ?? 0)
    return {
      kind: ready ? 'harvest' : 'water',
      label: ready
        ? tr(state, 'prompt.harvest', { kind: k })
        : tr(state, 'prompt.water', { kind: k, growth: b.growth, need: world?.grow }),
      target: tgt,
      action: { [ready ? 'Reap' : 'Tend']: tgt },
      openTab: null,
      buildingKind: k,
    }
  }
  if (b) {
    return {
      kind: 'inspect',
      label: tr(state, 'prompt.inspect', { name: selectPlainItem(state, k || '') }),
      target: tgt,
      action: null,
      openTab: 'Build',
      buildingKind: k || null,
    }
  }
  if (info.resource) {
    return {
      kind: 'gather',
      label: tr(state, 'prompt.gather', { resource: RESOURCES[info.resource].toLowerCase() }),
      target: tgt,
      action: { Gather: tgt },
      openTab: null,
      buildingKind: null,
    }
  }
  return {
    kind: 'build',
    label: info.height <= 0 ? tr(state, 'prompt.buildBridge') : tr(state, 'prompt.buildHere'),
    target: tgt,
    action: null,
    openTab: 'Build',
    buildingKind: null,
  }
}

export function selectCompass(yaw: number): { leftPct: number; label: string }[] {
  const out: { leftPct: number; label: string }[] = []
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
  for (let n = -8; n <= 40; n++) {
    const diff = n * 11.25 - yaw
    if (Math.abs(diff) < 69) {
      out.push({
        leftPct: 50 + diff * 0.8,
        label: n % 4 === 0 ? names[(n / 4 + 8) % 8] : '·',
      })
    }
  }
  return out
}

export interface GoalModel {
  step: string
  alternative?: {
    kind: string
    resource?: string
    tile?: { x: number; z: number }
    distance?: number
  }
  steps?: { code: string; done: boolean; active: boolean }[]
  [key: string]: unknown
}

export interface HudModel {
  realmName: string
  modeText: string
  isFreenet: boolean
  coords: string
  bearing: string
  compass: { leftPct: number; label: string }[]
  promptLabel: string
  promptKey: string
  note: string
  task: { title: string; text: string; complete: boolean } | null
}

export function selectHud(state: RuntimeState): HudModel {
  const info = state.rendererInfo
  const world = selectWorld(state)
  const pos = info?.pos || [0, 0]
  const yaw = info?.yaw ?? 0
  const peers = info?.peers || []
  const mode = state.session.mode
  const prompt = selectPrompt(state)
  let task: HudModel['task'] = null
  const goal = state.goal as GoalModel | null
  if (!state.taskDismissed && goal) {
    if (goal.step === 'complete') {
      const next = NEXT_GOALS.find((g) => g.code === state.goalState.nextGoal)
      task = {
        title: tr(state, 'goals.title'),
        text: next ? tr(state, next.titleKey) : tr(state, 'goals.complete'),
        complete: true,
      }
    } else {
      let text: string
      if (goal.step === 'gather_wood') {
        if (goal.alternative?.kind === 'nearest_resource')
          text = tr(state, 'goals.alternativeNearest', {
            resource: goal.alternative.resource,
            x: goal.alternative.tile?.x,
            z: goal.alternative.tile?.z,
            distance: goal.alternative.distance,
          })
        else if (goal.alternative?.kind === 'renewable_starter')
          text = tr(state, 'goals.alternativeRenewable')
        else text = tr(state, 'goals.stepGatherWood')
      } else if (goal.step === 'craft_planks') {
        text = tr(state, 'goals.stepCraftPlanks')
      } else {
        text = tr(state, 'goals.stepBuildHut')
      }
      task = { title: tr(state, 'goals.title'), text, complete: false }
    }
  }
  const targetKey = String(info?.target ?? '')
  const notes = (world?.notes || {}) as Record<string, unknown>
  const noteEntry = notes[targetKey]
  const note = Array.isArray(noteEntry) && typeof noteEntry[1] === 'string' ? (noteEntry[1] as string) : ''
  const key = state.keymap.bindings.interact?.[0] || 'KeyE'
  const keyLabel = key.startsWith('Key') ? key.slice(3) : key.replace('Arrow', '')
  return {
    realmName: world?.name || '',
    modeText: '· ' + mode + (peers.length ? ' +' + peers.length : ''),
    isFreenet: mode === 'Freenet',
    coords: Math.round(pos[0]) + ' , ' + Math.round(pos[1]),
    bearing: yaw + '°',
    compass: selectCompass(yaw),
    promptLabel: prompt.label,
    promptKey: keyLabel,
    note,
    task,
  }
}

export function selectCorrections(state: RuntimeState) {
  const dismissed = new Set(state.correctionDismissed)
  return state.corrections.filter((c) => !dismissed.has(c.id))
}

export function selectActiveCorrection(state: RuntimeState) {
  const active = selectCorrections(state)
  return active.length ? active[active.length - 1] : null
}

export interface TravelerRow {
  pk: string
  x: number
  z: number
  label: string
  hidden: boolean
  blocked: boolean
  muted: boolean
}

export function selectTravelers(state: RuntimeState): TravelerRow[] {
  const prefs = prefsFor(state)
  return (state.rendererInfo?.travelers || []).map(([pk, x, z]) => {
    const rawName = selectPlayerName(state, pk)
    const projected = projectItem(
      { id: pk, name: rawName, pk },
      { surface: 'mapPreview', preferences: prefs, kind: 'traveler' },
    ) as { hidden?: boolean }
    return {
      pk,
      x,
      z,
      hidden: !!projected.hidden,
      label: projected.hidden ? tr(state, 'safety.placeholder') : selectWho(state, pk),
      blocked: prefs.isBlocked(pk),
      muted: prefs.isMuted(pk),
    }
  })
}

export function selectInventory(state: RuntimeState) {
  const pending = state.outboxRecords.filter((r) => r.state !== 'ObservedInState')
  return inventoryProjection({
    game: selectGame(state) as never,
    pk: state.session.pk,
    confirmedBag: state.confirmedBag,
    pending,
    shared: state.session.shared,
  }) as {
    rows: { item: string; confirmed: number; predicted: number; differs: boolean; parked: number }[]
    parkedRows: { item: string; count: number }[]
    hasParked: boolean
    showPredicted: boolean
  }
}

export function selectMarket(state: RuntimeState) {
  const world = selectWorld(state)
  const prefs = prefsFor(state)
  const pk = state.session.pk
  const listingView = projectListings({
    world: world as never,
    preferences: prefs as never,
    selectedListingId: state.adapter.selectedListingId,
  }) as {
    listings: ({ hidden?: boolean; id: string; settlementRef: string; [k: string]: unknown })[]
    selected: string | null
    selectedGone: boolean
  }
  const trades = world?.trades || {}
  const postings: Record<string, { buy: { enabled: boolean; code: string }; cancel: { enabled: boolean; code: string } }> = {}
  for (const listing of listingView.listings) {
    postings[listing.id] = marketPostingState({
      world: world as never,
      listingId: listing.id,
      pk,
      preferences: prefs as never,
    }) as { buy: { enabled: boolean; code: string }; cancel: { enabled: boolean; code: string } }
  }
  return { listings: listingView.listings, selected: listingView.selected, selectedGone: listingView.selectedGone, trades, postings }
}

export function selectProgression(state: RuntimeState) {
  const pk = state.session.pk
  const history = ((selectGame(state)?.history || []) as never[]).filter(
    (entry) => (entry as unknown as [string, string])[1] === pk,
  )
  return projectProgression({ history: history as never, registry: seasonsRaw as never }) as unknown as {
    level: { level: number; xp: number; max: boolean; nextThreshold: number; toNext: number; currentThreshold: number }
    breakdown: Record<string, number>
    paths: { titleKey: StringKey }[]
    quests: { id: string; status: string; complete: boolean; recovery?: string }[]
    seasonId: string
    objectivesDone: number
    objectivesRequired: number
    objectives: { id: string; done: boolean }[]
    projects: {
      title: string
      summary: string
      memorialCount: number
      stages: { id: string; targets: { amount: number; asset: string; remaining: number }[] }[]
    }[]
    unlocks: { unlocked: boolean; level: number; kind: string; id: string }[]
    [key: string]: unknown
  }
}

export function selectSync(state: RuntimeState) {
  return {
    pending: state.pendingCount,
    failures: state.failures,
    presence: {
      available: !!state.session.presenceAvailable && state.session.shared,
      enabled: state.session.presenceEnabled,
      disclosure: state.session.presenceDisclosure,
    },
    mode: state.session.mode,
    shared: state.session.shared,
    temporary: state.session.temporary,
    key: state.session.key,
    profileKind: state.profileKind,
  }
}

export function selectStart(state: RuntimeState) {
  const shared = !!state.session.shared
  const temp = !!state.session.temporary
  const presence = state.session.presenceEnabled
  const key = state.session.key || ''
  return {
    shared,
    temp,
    profileKind: state.profileKind,
    presenceEnabled: presence,
    profileText:
      state.profileKind === 'reed'
        ? tr(state, 'journey.profileReed')
        : shared
          ? tr(state, 'journey.profileShared', { key: key.slice(0, 12) })
          : tr(state, 'journey.profileSolo'),
    privacyText: shared ? tr(state, 'journey.privacyShared') : tr(state, 'journey.privacySolo'),
    durabilityText: temp ? tr(state, 'journey.durableTemporary') : tr(state, 'journey.durablePersistent'),
    visibilityText: !shared
      ? tr(state, 'journey.visibleSolo')
      : presence
        ? tr(state, 'journey.visibleShared')
        : tr(state, 'journey.visiblePresenceOff'),
  }
}

export function selectConsent(state: RuntimeState) {
  if (spendingAllowed(state.gate, state.journey)) return null
  const newPk = state.pendingRestorePk || state.session.pk
  return {
    body: tr(state, 'safety.consentBody', {
      newPk: String(newPk).slice(0, 16),
      profile: state.profileKind + ' · ' + state.session.key.slice(0, 12),
    }),
    current: tr(state, 'safety.consentCurrent', { pk: state.session.pk.slice(0, 16) }),
  }
}

export function selectSafety(state: RuntimeState) {
  return {
    muted: [...state.prefs.muted],
    blocked: [...state.prefs.blocked],
    categories: CATEGORIES as readonly string[],
  }
}

export function selectChatLabel(state: RuntimeState, entry: { own?: boolean; author: string; name?: string }): string {
  if (entry.own) return tr(state, 'chat.you')
  try {
    return travelerLabel({ pk: entry.author, name: entry.name }).label
  } catch {
    return 'Scout ' + String(entry.author).slice(0, 5)
  }
}

export function selectEncounters(state: RuntimeState) {
  const registry = state.encounterRegistry as Parameters<typeof encountersForRealm>[0] | null
  const realm = state.realm
  return {
    registry,
    list: registry ? encountersForRealm(registry, realm) : [],
    view: state.encounter.view,
    journal: state.encounter.journal,
    activeId: state.encounter.activeId,
  }
}

export function selectEncountersNpcs(state: RuntimeState) {
  const registry = state.encounterRegistry as Parameters<typeof encountersForRealm>[0] | null
  if (!registry) return []
  return npcProjection(registry, state.realm, { surface: 'mapPreview', preferences: prefsFor(state) }) as {
    hidden?: boolean; name: string; settlementRef: string; role: string
  }[]
}

export function selectWhoLabel(state: RuntimeState, pk: string): string {
  return selectWho(state, pk)
}

export function selectPeerRows(state: RuntimeState): TravelerRow[] {
  const prefs = prefsFor(state)
  const peers = state.rendererInfo?.peers || []
  return peers.map((pk) => {
    const rawName = selectPlayerName(state, pk)
    const projected = projectItem(
      { id: pk, name: rawName, pk },
      { surface: 'mapPreview', preferences: prefs, kind: 'traveler' },
    ) as { hidden?: boolean }
    return {
      pk,
      x: 0,
      z: 0,
      hidden: !!projected.hidden,
      label: projected.hidden ? tr(state, 'safety.placeholder') : selectWho(state, pk),
      blocked: prefs.isBlocked(pk),
      muted: prefs.isMuted(pk),
    }
  })
}

export interface JournalRow {
  id: string
  by: string
  world: string
  label: string
  hidden: boolean
  settlementRef: string
  reason: string
}

export function selectJournalRows(state: RuntimeState): JournalRow[] {
  const prefs = prefsFor(state)
  const history = selectGame(state)?.history || []
  return history
    .slice()
    .reverse()
    .map(([id, by, w, label]) => {
      const projected = projectItem(
        { id, title: label, by, category: 'journal' },
        { surface: 'journal', preferences: prefs, kind: 'journal' },
      ) as { hidden?: boolean; settlementRef?: string; reason?: string }
      return {
        id,
        by,
        world: String(w),
        label: String(label),
        hidden: !!projected.hidden,
        settlementRef: projected.settlementRef || id,
        reason: projected.reason || '',
      }
    })
}

export function selectBackupReminder(state: RuntimeState): string {
  if (!state.session.temporary) return ''
  return backupReminder({ volatileStorage: true }) || tr(state, 'traveler.backupReminder')
}

export function selectViewSummary(state: RuntimeState) {
  const game = selectGame(state)
  const world = selectWorld(state)
  return {
    realms: game ? Object.keys(game.realms) : [],
    history: game?.history?.length || 0,
    buildings: world ? Object.values(world.buildings || {}).length : 0,
  }
}

export function selectInteractionKey(state: RuntimeState): string {
  const key = state.keymap.bindings.interact?.[0] || 'KeyE'
  return key.startsWith('Key') ? key.slice(3) : key.replace('Arrow', '')
}

export function selectTr(state: RuntimeState) {
  return (key: string, params: Record<string, unknown> = {}) => tr(state, key, params)
}

export { tr, errorText as selectErrorText }

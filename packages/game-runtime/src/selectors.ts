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
import skillsRaw from '../../../content/gameplay-v1/skills.json' with { type: 'json' }
import questsRaw from '../../../content/gameplay-v1/quests.json' with { type: 'json' }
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
  bread: 'Trade it or use it for community designs. Eat for 20 hunger.',
  berries: 'Eat for 8 hunger.',
  stew: 'Eat for 35 hunger.',
  bandage: 'Use to restore health.',
  water: 'Needed to tend crops and drink.',
  seed: 'Plant on a farm for grain.',
  grain: 'Mill or cook into bread.',
  fiber: 'Craft into cloth or plant a grove.',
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
  tent: 'Pitch a canvas shelter. Rest here with a ration.',
  campfire: 'Cook and rest here with a ration.',
  beacon: 'Build a glowing landmark.',
  stone_axe: 'Tool: +2 wood per tree harvest.',
  stone_pick: 'Tool: +2 stone and crystal yields.',
  copper_axe: 'Copper tool: efficient wood gathering.',
  copper_pick: 'Copper tool: efficient stone and crystal gathering.',
  iron_axe: 'Iron tool: advanced wood gathering.',
  iron_pick: 'Iron tool: advanced stone and crystal gathering.',
  crystal_axe: 'Crystal tool: master wood gathering.',
  crystal_pick: 'Crystal tool: master stone and crystal gathering.',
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
  task: {
    title: string
    text: string
    complete: boolean
    step: string
    done: number
    total: number
    panel: string | null
    cta: string
  } | null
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
    const steps = Array.isArray(goal.steps) ? goal.steps : []
    const done = steps.filter((s) => s.done).length
    const total = steps.length || 3
    if (goal.step === 'complete') {
      const next = NEXT_GOALS.find((g) => g.code === state.goalState.nextGoal)
      task = {
        title: tr(state, 'goals.title'),
        text: next ? tr(state, next.titleKey) : tr(state, 'goals.complete'),
        complete: true,
        step: goal.step,
        done,
        total,
        panel: 'Guide',
        cta: tr(state, 'goals.chooseNext'),
      }
    } else {
      let text: string
      const woodTried =
        Number((goal as { stats?: { woodGathered?: number } }).stats?.woodGathered ?? 0) > 0 ||
        (state.view?.game.players[state.session.pk]?.bag?.wood ?? 0) > 0
      if (goal.step === 'gather_wood') {
        // Fresh spawns show the plain instruction; scarcity hints only after a real attempt.
        if (woodTried && goal.alternative?.kind === 'nearest_resource')
          text = tr(state, 'goals.alternativeNearest', {
            resource: goal.alternative.resource,
            x: goal.alternative.tile?.x,
            z: goal.alternative.tile?.z,
            distance: goal.alternative.distance,
          })
        else if (woodTried && goal.alternative?.kind === 'renewable_starter')
          text = tr(state, 'goals.alternativeRenewable')
        else text = tr(state, 'goals.stepGatherWood')
      } else if (goal.step === 'craft_planks') {
        text = tr(state, 'goals.stepCraftPlanks')
      } else {
        text = tr(state, 'goals.stepBuildHut')
      }
      const panel =
        goal.step === 'craft_planks' ? 'Craft' : goal.step === 'build_hut' ? 'Build' : 'Guide'
      const cta =
        panel === 'Craft'
          ? tr(state, 'goals.openCraft')
          : panel === 'Build'
            ? tr(state, 'goals.openBuild')
            : tr(state, 'goals.openGuide')
      task = { title: tr(state, 'goals.title'), text, complete: false, step: goal.step, done, total, panel, cta }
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

// ---- survival, equipment, skills and quests projections -------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const clampPercent = (value: number): number => Math.max(0, Math.min(100, value))

const clampStat = (value: unknown): number => {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(100, Math.round(n)))
}

const humanizeId = (raw: string): string =>
  raw
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (c) => c.toUpperCase())

export interface SurvivalStatView {
  id: 'hp' | 'hunger' | 'stamina'
  labelKey: StringKey
  value: number
  max: number
  pct: number
  low: boolean
}

export interface SurvivalWarning {
  code: 'downed' | 'low_hp' | 'hungry' | 'starving' | 'low_stamina'
  key: StringKey
  severity: 'danger' | 'warn'
}

export interface SurvivalModel {
  present: boolean
  hp: number
  hunger: number
  stamina: number
  max: number
  stats: SurvivalStatView[]
  status: string
  downed: boolean
  effortCounter: number
  spawnAnchor: { realm: string; x: number; z: number } | null
  warnings: SurvivalWarning[]
}

const SURVIVAL_MAX = 100

export function selectSurvival(state: RuntimeState): SurvivalModel {
  const raw = selectMe(state).survival
  if (!isRecord(raw)) {
    return {
      present: false,
      hp: 0,
      hunger: 0,
      stamina: 0,
      max: SURVIVAL_MAX,
      stats: [],
      status: '',
      downed: false,
      effortCounter: 0,
      spawnAnchor: null,
      warnings: [],
    }
  }
  const hp = clampStat(raw.hp)
  const hunger = clampStat(raw.hunger)
  const stamina = clampStat(raw.stamina)
  const status = typeof raw.status === 'string' ? raw.status : hp <= 0 ? 'Downed' : 'Alive'
  const downed = status.toLowerCase() === 'downed' || hp <= 0
  const warnings: SurvivalWarning[] = []
  if (downed) warnings.push({ code: 'downed', key: 'survival.downed', severity: 'danger' })
  if (!downed && hp <= 25)
    warnings.push({ code: 'low_hp', key: 'survival.warnLowHp', severity: hp <= 10 ? 'danger' : 'warn' })
  if (hunger <= 0) warnings.push({ code: 'starving', key: 'survival.warnStarving', severity: 'danger' })
  else if (hunger <= 25) warnings.push({ code: 'hungry', key: 'survival.warnHungry', severity: 'warn' })
  if (stamina <= 20) warnings.push({ code: 'low_stamina', key: 'survival.warnLowStamina', severity: 'warn' })
  const stats: SurvivalStatView[] = [
    { id: 'hp', labelKey: 'survival.hp', value: hp, max: SURVIVAL_MAX, pct: clampPercent(hp), low: hp <= 25 },
    {
      id: 'hunger',
      labelKey: 'survival.hunger',
      value: hunger,
      max: SURVIVAL_MAX,
      pct: clampPercent(hunger),
      low: hunger <= 25,
    },
    {
      id: 'stamina',
      labelKey: 'survival.stamina',
      value: stamina,
      max: SURVIVAL_MAX,
      pct: clampPercent(stamina),
      low: stamina <= 20,
    },
  ]
  const anchorRaw = isRecord(raw.spawn_anchor) ? raw.spawn_anchor : null
  const spawnAnchor = anchorRaw
    ? {
        realm: typeof anchorRaw.realm === 'string' ? anchorRaw.realm : '',
        x: Math.round(Number(anchorRaw.x) || 0),
        z: Math.round(Number(anchorRaw.z) || 0),
      }
    : null
  const effort = Number(raw.effort_counter)
  return {
    present: true,
    hp,
    hunger,
    stamina,
    max: SURVIVAL_MAX,
    stats,
    status,
    downed,
    effortCounter: Number.isFinite(effort) ? Math.max(0, Math.floor(effort)) : 0,
    spawnAnchor,
    warnings,
  }
}

interface SkillMilestoneDef {
  id?: string
  level?: number
}

interface SkillDef {
  id?: string
  name?: string
  milestones?: SkillMilestoneDef[]
}

interface SkillRegistryFile {
  maxLevel?: number
  xpThresholds?: number[]
  skills?: SkillDef[]
}

const skillRegistry = skillsRaw as SkillRegistryFile

export interface SkillView {
  id: string
  name: string
  xp: number
  level: number
  maxLevel: number
  max: boolean
  currentThreshold: number
  nextThreshold: number | null
  toNext: number
  pct: number
  milestones: { id: string; level: number; unlocked: boolean }[]
}

export interface SkillsModel {
  present: boolean
  skills: SkillView[]
}

const normalizeSkillId = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase()

export function selectSkills(state: RuntimeState): SkillsModel {
  const progress = selectMe(state).progress
  if (!isRecord(progress)) return { present: false, skills: [] }
  const rawSkills = isRecord(progress.skills) ? progress.skills : {}
  const thresholds = Array.isArray(skillRegistry.xpThresholds)
    ? skillRegistry.xpThresholds.filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0)
    : []
  const table = thresholds.length ? thresholds : [0]
  const maxLevel =
    typeof skillRegistry.maxLevel === 'number' && skillRegistry.maxLevel > 0
      ? skillRegistry.maxLevel
      : Math.max(1, table.length)
  const thresholdAt = (level: number): number => table[Math.max(0, Math.min(table.length - 1, level - 1))] ?? 0
  const registry = Array.isArray(skillRegistry.skills) ? skillRegistry.skills : []
  const entryById = new Map<string, Record<string, unknown>>()
  for (const [key, value] of Object.entries(rawSkills)) {
    if (!isRecord(value)) continue
    const id = normalizeSkillId(value.skill_id ?? key) || normalizeSkillId(key)
    if (id) entryById.set(id, value)
  }
  const ids = [
    ...registry.map((skill) => normalizeSkillId(skill.id)).filter(Boolean),
    ...[...entryById.keys()].filter((id) => !registry.some((skill) => normalizeSkillId(skill.id) === id)),
  ]
  const seen = new Set<string>()
  const skills: SkillView[] = []
  for (const id of ids) {
    if (!id || seen.has(id)) continue
    seen.add(id)
    const def = registry.find((skill) => normalizeSkillId(skill.id) === id)
    const raw = entryById.get(id)
    const xpRaw = Number(raw?.xp)
    const xp = Number.isFinite(xpRaw) ? Math.max(0, Math.floor(xpRaw)) : 0
    let level = 1
    for (let l = 2; l <= maxLevel; l++) {
      if (xp >= thresholdAt(l)) level = l
      else break
    }
    const isMax = level >= maxLevel
    const currentThreshold = thresholdAt(level)
    const nextThreshold = isMax ? null : thresholdAt(level + 1)
    const toNext = nextThreshold == null ? 0 : Math.max(0, nextThreshold - xp)
    const pct =
      nextThreshold == null
        ? 100
        : clampPercent(((xp - currentThreshold) / Math.max(1, nextThreshold - currentThreshold)) * 100)
    const unlockedRaw = raw?.unlocked_milestones
    const unlockedSet = new Set<string>(
      Array.isArray(unlockedRaw)
        ? unlockedRaw.filter((v): v is string => typeof v === 'string')
        : isRecord(unlockedRaw)
          ? Object.keys(unlockedRaw)
          : [],
    )
    const milestones = (def?.milestones ?? [])
      .filter((m): m is { id?: string; level?: number } => isRecord(m))
      .map((m) => {
        const milestoneId = String(m.id ?? '')
        const milestoneLevel = Math.max(1, Math.round(Number(m.level) || 1))
        return {
          id: milestoneId,
          level: milestoneLevel,
          unlocked: unlockedSet.has(milestoneId) || level >= milestoneLevel,
        }
      })
    skills.push({
      id,
      name: def?.name || humanizeId(id),
      xp,
      level,
      maxLevel,
      max: isMax,
      currentThreshold,
      nextThreshold,
      toNext,
      pct,
      milestones,
    })
  }
  return { present: true, skills }
}

interface QuestObjectiveDef {
  id?: string
  kind?: string
  target?: string
  count?: number
}

interface QuestDef {
  id?: string
  title?: string
  prerequisites?: string[]
  objectives?: QuestObjectiveDef[]
}

const questRegistry = ((questsRaw as { quests?: QuestDef[] }).quests || []).filter(
  (quest): quest is QuestDef & { id: string } => isRecord(quest) && typeof quest.id === 'string',
)

export interface QuestObjectiveView {
  id: string
  label: string
  progress: number
  count: number
  done: boolean
}

export interface QuestView {
  id: string
  title: string
  status: 'active' | 'available' | 'completed'
  objectives: QuestObjectiveView[]
  completed: boolean
  claimed: boolean
  canAccept: boolean
  canClaim: boolean
}

export interface QuestsModel {
  present: boolean
  active: QuestView[]
  available: QuestView[]
  completed: { id: string; title: string }[]
  unlocked: string[]
}

export function selectQuests(state: RuntimeState): QuestsModel {
  const progress = selectMe(state).progress
  if (!isRecord(progress)) return { present: false, active: [], available: [], completed: [], unlocked: [] }
  const defs = new Map(questRegistry.map((quest) => [quest.id, quest]))
  const completedRaw = progress.completed_quests
  const completedIds: string[] = (
    Array.isArray(completedRaw)
      ? completedRaw.filter((id): id is string => typeof id === 'string')
      : isRecord(completedRaw)
        ? Object.keys(completedRaw)
        : []
  ).filter(Boolean)
  const completedSet = new Set(completedIds)
  const titleFor = (id: string): string => defs.get(id)?.title || humanizeId(id)
  const activeRaw = progress.active_quests
  const activeEntries: [string, unknown][] = Array.isArray(activeRaw)
    ? activeRaw.flatMap((value): [string, unknown][] => {
        if (typeof value === 'string') return [[value, {}]]
        if (isRecord(value) && typeof value.quest_id === 'string') return [[value.quest_id, value]]
        return []
      })
    : isRecord(activeRaw)
      ? Object.entries(activeRaw)
      : []
  const activeIds = new Set<string>()
  const active: QuestView[] = []
  for (const [key, value] of activeEntries) {
    const entry = isRecord(value) ? value : {}
    const id = typeof entry.quest_id === 'string' && entry.quest_id ? entry.quest_id : key
    if (!id) continue
    activeIds.add(id)
    const def = defs.get(id)
    const counters = isRecord(entry.objective_counters) ? entry.objective_counters : {}
    const requirements = isRecord(entry.objective_requirements) ? entry.objective_requirements : {}
    const defObjectives = new Map<string, QuestObjectiveDef>()
    for (const objective of def?.objectives || []) {
      if (isRecord(objective) && typeof objective.id === 'string') defObjectives.set(objective.id, objective)
    }
    const objectiveIds: string[] = []
    for (const objectiveId of defObjectives.keys()) objectiveIds.push(objectiveId)
    for (const objectiveId of Object.keys(counters)) if (!objectiveIds.includes(objectiveId)) objectiveIds.push(objectiveId)
    for (const objectiveId of Object.keys(requirements))
      if (!objectiveIds.includes(objectiveId)) objectiveIds.push(objectiveId)
    const objectives: QuestObjectiveView[] = objectiveIds.map((objectiveId) => {
      const defObjective = defObjectives.get(objectiveId)
      const countRaw = Number(requirements[objectiveId])
      const count = Number.isFinite(countRaw) && countRaw > 0 ? Math.round(countRaw) : Math.max(1, Number(defObjective?.count) || 1)
      const progressRaw = Number(counters[objectiveId])
      const value = Number.isFinite(progressRaw) ? Math.max(0, Math.min(count, Math.floor(progressRaw))) : 0
      return {
        id: objectiveId,
        label: humanizeId(objectiveId),
        progress: value,
        count,
        done: value >= count,
      }
    })
    const completed = entry.completed === true || (objectives.length > 0 && objectives.every((o) => o.done))
    const claimed = entry.claimed === true
    active.push({
      id,
      title: titleFor(id),
      status: 'active',
      objectives,
      completed,
      claimed,
      canAccept: false,
      canClaim: completed && !claimed,
    })
  }
  const available: QuestView[] = []
  for (const def of questRegistry) {
    const id = def.id
    if (activeIds.has(id) || completedSet.has(id)) continue
    const prerequisites = Array.isArray(def.prerequisites)
      ? def.prerequisites.filter((p): p is string => typeof p === 'string')
      : []
    if (!prerequisites.every((prereq) => completedSet.has(prereq))) continue
    available.push({
      id,
      title: def.title || humanizeId(id),
      status: 'available',
      objectives: [],
      completed: false,
      claimed: false,
      canAccept: true,
      canClaim: false,
    })
  }
  const unlockedRaw = progress.unlocked
  const unlocked = Array.isArray(unlockedRaw)
    ? unlockedRaw.filter((v): v is string => typeof v === 'string')
    : isRecord(unlockedRaw)
      ? Object.keys(unlockedRaw)
      : []
  return {
    present: true,
    active,
    available,
    completed: completedIds.map((id) => ({ id, title: titleFor(id) })),
    unlocked,
  }
}

export interface DurabilityView {
  value: number
  max: number | null
  pct: number | null
}

export interface EquippedItemView {
  slot: string
  item: string
  label: string
  durability: DurabilityView | null
}

export interface EquipmentModel {
  present: boolean
  equipped: EquippedItemView[]
  carried: EquippedItemView[]
  durabilityByItem: Record<string, DurabilityView>
}

const toDurability = (raw: unknown): DurabilityView | null => {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { value: Math.max(0, Math.round(raw)), max: null, pct: null }
  }
  if (!isRecord(raw)) return null
  const valueRaw = Number(raw.durability ?? raw.current ?? raw.value)
  if (!Number.isFinite(valueRaw)) return null
  const value = Math.max(0, Math.round(valueRaw))
  const maxRaw = Number(raw.durability_max ?? raw.max_durability ?? raw.maxDurability ?? raw.max)
  const max = Number.isFinite(maxRaw) && maxRaw > 0 ? Math.round(maxRaw) : null
  return { value, max, pct: max == null ? null : clampPercent((value / max) * 100) }
}

export function selectEquipment(state: RuntimeState): EquipmentModel {
  const player = selectMe(state) as Record<string, unknown>
  const inventory = isRecord(player.inventory) ? player.inventory : null
  const uniqueRaw = isRecord(inventory?.unique_items)
    ? inventory.unique_items
    : isRecord(player.unique_items)
      ? player.unique_items
      : {}
  const unique: Record<string, unknown> = { ...uniqueRaw }
  if (inventory && isRecord(inventory.slots)) {
    for (const stack of Object.values(inventory.slots)) {
      if (isRecord(stack) && typeof stack.instance_id === 'string' && typeof stack.item_id === 'string') {
        if (!isRecord(unique[stack.instance_id])) {
          unique[stack.instance_id] = {
            instance_id: stack.instance_id,
            item_id: stack.item_id,
            durability: stack.durability,
          }
        }
      }
    }
  }
  const durabilityMap = isRecord(player.durability) ? player.durability : {}
  const durabilityByItem: Record<string, DurabilityView> = {}
  const resolveRef = (ref: unknown, slot: string): EquippedItemView | null => {
    let instanceId: string | null = null
    let itemId = ''
    let durability: DurabilityView | null = null
    if (typeof ref === 'string') {
      const record = unique[ref]
      if (isRecord(record)) {
        instanceId = ref
        itemId = typeof record.item_id === 'string' ? record.item_id : ref
        durability = toDurability(record)
      } else itemId = ref
    } else if (isRecord(ref)) {
      instanceId = typeof ref.instance_id === 'string' ? ref.instance_id : null
      const record = instanceId && isRecord(unique[instanceId]) ? unique[instanceId] : null
      itemId =
        typeof ref.item_id === 'string'
          ? ref.item_id
          : typeof ref.item === 'string'
            ? ref.item
            : isRecord(record) && typeof record.item_id === 'string'
              ? record.item_id
              : ''
      durability =
        toDurability(ref) ?? (isRecord(record) ? toDurability(record) : null)
    }
    if (!itemId) return null
    if (!durability && instanceId) {
      const record = unique[instanceId]
      if (isRecord(record)) durability = toDurability(record)
    }
    if (!durability) durability = toDurability(durabilityMap[itemId])
    if (durability) durabilityByItem[itemId] = durability
    return { slot, item: itemId, label: humanizeId(itemId), durability }
  }
  const equipmentRaw = isRecord(inventory?.equipment)
    ? inventory.equipment
    : isRecord(player.equipment)
      ? player.equipment
      : null
  const equipped: EquippedItemView[] = []
  const equippedInstances = new Set<string>()
  if (equipmentRaw) {
    for (const [slot, ref] of Object.entries(equipmentRaw)) {
      const row = resolveRef(ref, humanizeId(slot))
      if (!row) continue
      equipped.push(row)
      if (typeof ref === 'string' && isRecord(unique[ref])) equippedInstances.add(ref)
      else if (isRecord(ref) && typeof ref.instance_id === 'string') equippedInstances.add(ref.instance_id)
    }
  }
  const carried: EquippedItemView[] = []
  for (const [instanceId, record] of Object.entries(unique)) {
    if (equippedInstances.has(instanceId) || !isRecord(record)) continue
    const row = resolveRef(record, '')
    if (!row) continue
    carried.push({ ...row, slot: typeof record.instance_id === 'string' ? record.instance_id : instanceId })
  }
  for (const [itemId, value] of Object.entries(durabilityMap)) {
    if (durabilityByItem[itemId]) continue
    const durability = toDurability(value)
    if (durability) durabilityByItem[itemId] = durability
  }
  const present =
    equipmentRaw != null ||
    Object.keys(unique).length > 0 ||
    Object.keys(durabilityByItem).length > 0
  return { present, equipped, carried, durabilityByItem }
}

export { tr, errorText as selectErrorText }

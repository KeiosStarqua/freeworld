import { session } from '../../../packages/world-client/src/store.js'
import { createScene } from '../../../packages/renderer-three/src/scene.js'
import { newIdentity } from '../../../packages/wasm-bindings/src/core.js'
import { tabs, icon } from './icons.js'
import { styles } from '../../../packages/renderer-three/src/art.js'
import {
  loadKeymap,
  saveKeymap,
  prefersReducedMotion,
} from '../../../packages/renderer-three/src/render/accessibility.js'
import {
  CATEGORIES,
  createLocalReport,
  createPreferences,
  exportReport,
  projectItem,
  reasonCodesFor,
  travelerLabel,
  validateMapImport,
} from '../../../packages/safety/src/index.js'
import { backupReminder } from '../../../packages/identity/src/passport.js'
import { ChatError, MAX_CHAT_CHARS, chatReportInput } from '../../../packages/chat-client/src/index.js'
import {
  LOCALES,
  normalizeLocale,
  t,
  translateError,
} from '../../../packages/ui/src/strings.js'
import {
  SelectionGuard,
  confirmIdentity,
  createDraftStore,
  createIdentityGate,
  createJourneyState,
  journeyReduce,
  resetProfileScopedUi,
  spendingAllowed,
} from '../../../packages/ui/src/machine.js'
import {
  NEXT_GOALS,
  chooseNextGoal,
  createGoalState,
  dismissGoal,
  gridLookup,
  starterGoalModel,
} from '../../../packages/ui/src/goals.js'
import { detectCorrections } from '../../../packages/ui/src/corrections.js'
import {
  inventoryProjection,
  marketPostingState,
  projectListings,
  toolSummaries,
} from '../../../packages/ui/src/economy.js'
import {
  firstSessionSteps,
  projectProgression,
} from '../../../packages/ui/src/progression.js'
import {
  EncounterPreview,
  encountersForRealm,
  loadEncounterRegistry,
  npcProjection,
} from '../../../packages/ui/src/encounters.js'
import { createActionAdapter } from '../../../packages/ui/src/adapter.js'
import seasonsRaw from '../../../content/seasons/registry.json' with { type: 'json' }
import encountersRaw from '../../../content/encounters/registry.json' with { type: 'json' }
import reedRaw from '../../../examples/Reed-Landing.json' with { type: 'json' }

const $ = (id) => document.getElementById(id)
const esc = (v) =>
  String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
const title = (k) => k[0].toUpperCase() + k.slice(1)
const entries = Object.entries
const resources = [
  'Open ground',
  'Pine',
  'Stone',
  'Wild flax',
  'Crystal',
  'Oak',
]
const descriptions = {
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
}

function safeStorage() {
  try {
    return localStorage
  } catch {
    return null
  }
}
function readStored(key, fallback = null) {
  try {
    const v = safeStorage()?.getItem(key)
    return v === null || v === undefined ? fallback : v
  } catch {
    return fallback
  }
}
function writeStored(key, value) {
  try {
    safeStorage()?.setItem(key, value)
    return true
  } catch {
    return false
  }
}
const query = new URLSearchParams(typeof location !== 'undefined' ? location.search : '')
const FW_TEST = query.has('fwtest')
const DENY_STORAGE = query.get('denyStorage') === '1'
let locale = normalizeLocale(query.get('lang') || readStored('fw-locale', 'en'))
const tr = (key, params = {}) => t(locale, key, params)
const errText = (error, params = {}) => translateError(locale, error, params)

let toastTimer,
  game,
  view,
  scene,
  store,
  book,
  world,
  me,
  realm,
  tab = '',
  sound = false,
  ctx,
  lastPrompt,
  lastPeers = '',
  taskDismissed = false,
  keymap,
  rebinding = ''
let prefs
let journey = createJourneyState({ locale })
let gate = createIdentityGate('local')
const selection = new SelectionGuard()
const drafts = createDraftStore()
let goalState = createGoalState()
let actionsAdapter
let actionsById = new Map()
let corrections = []
let correctionDismissed = new Set()
let profileKind = 'solo'
let startOpen = false
let reportDraft = null
let encounterPreview = null
let lastOutboxPending = 0
let confirmedBagCache = null
let previousView = null
let pendingRestorePk = null
let reducedMotion = readStored('fw-reduced-motion') === 'on' || prefersReducedMotion()
const presenceEnabled = () => readStored('fw-presence', 'on') !== 'off'
let encounterRegistry = null
const gridCache = new Map()
let lastLiveMessage = ''

try {
  encounterRegistry = loadEncounterRegistry(encountersRaw)
} catch (error) {
  console.warn('Encounter content unavailable', error)
}

function notice(msg, hold = false) {
  const toast = $('toast')
  if (!toast) return
  toast.textContent = msg
  announce(msg)
  clearTimeout(toastTimer)
  if (!hold) toastTimer = setTimeout(() => (toast.textContent = ''), 3400)
}

function announce(msg, alarm = false) {
  const box = $(alarm ? 'liveAlert' : 'live')
  if (!box || msg === lastLiveMessage) return
  lastLiveMessage = msg
  box.textContent = ''
  setTimeout(() => {
    box.textContent = msg
  }, 20)
}

function chime() {
  if (!sound) return
  ctx ??= new AudioContext()
  for (const [i, hz] of [523, 784, 1046].entries()) {
    const o = ctx.createOscillator(),
      g = ctx.createGain(),
      start = ctx.currentTime + i * 0.07
    o.frequency.value = hz
    g.gain.setValueAtTime(0.045, start)
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.41)
    o.connect(g)
    g.connect(ctx.destination)
    o.start(start)
    o.stop(start + 0.42)
  }
}

const who = (pk) => {
  const raw = game?.players?.[pk]?.name || 'Scout ' + String(pk).slice(0, 5)
  if (prefs) {
    const projected = projectItem(
      { id: pk, name: raw, pk },
      { surface: 'mapPreview', preferences: prefs, kind: 'traveler' },
    )
    if (projected.hidden) return esc(tr('safety.placeholder'))
    try {
      return esc(travelerLabel({ pk, name: raw }).label)
    } catch {
      return esc(raw)
    }
  }
  return esc(raw)
}
const plainItem = (k) =>
  (game?.designs?.[k]?.name || title(k)) +
  (game?.designs?.[k] ? ' · ' + k.slice(0, 4) : '')
const item = (k) => esc(plainItem(k))
const amount = (k, n) => n + ' × ' + item(k)
const have = (k) => me?.bag?.[k] || 0
const marker = () => me?.homes?.[realm]

function outboxRecords() {
  try {
    return store?.outbox?.outstanding?.() || []
  } catch {
    return []
  }
}
function pendingCount() {
  return outboxRecords().filter((r) => r.state !== 'ObservedInState').length
}
function failuresList() {
  try {
    return store?.failures || []
  } catch {
    return []
  }
}
function temporaryLabel() {
  return tr('sync.temporaryPersistent')
}

function gridForRealm() {
  if (!world || !store) return null
  const seed = world.seed
  if (gridCache.has(seed)) return gridCache.get(seed)
  try {
    const raw = store.engine('grid', { seed })
    const lookup = gridLookup(raw)
    gridCache.set(seed, lookup)
    return lookup
  } catch {
    return null
  }
}

function profileResetState() {
  const fresh = resetProfileScopedUi({ selection, drafts })
  Object.assign(fresh, {
    selectedListingId: null,
  })
  actionsAdapter?.resetProfileScoped?.()
  actionsById = actionsAdapter?.getActionsById?.() || new Map()
  corrections = []
  correctionDismissed = new Set()
  goalState = createGoalState()
  reportDraft = null
  encounterPreview = null
  confirmedBagCache = null
  previousView = null
  lastOutboxPending = 0
  pendingRestorePk = null
  selection.teleport()
  gridCache.clear()
}

function update(next) {
  const before = realm,
    oldTip = view?.tip,
    oldPeers = lastPeers,
    oldCount = game?.history.length
  previousView = view
  view = next
  game = view.game
  me = game.players[store.pk] || {
    realm: 'haven',
    bag: {},
    homes: {},
    memberships: {},
  }
  realm = me.realm
  world = game.realms[realm]
  if (!scene) return
  let spawn
  if (!before)
    try {
      spawn = JSON.parse(
        localStorage.getItem('fw-pos-' + store.pk + '-' + realm),
      )
    } catch {}
  scene?.set(view, realm, store.pk, spawn)
  lastPeers = Object.keys(view.visitors)
    .filter((k) => k !== store.pk && view.visitors[k][1] === realm)
    .sort()
    .join(',')
  if (before && before !== realm) {
    selection.teleport()
    encounterPreview = null
    close()
    notice('Welcome to ' + world.name)
  }
  // Corrections from comparing old/new outcomes by ID (never by label text).
  if (previousView?.game && game && actionsAdapter) {
    const found = detectCorrections(previousView, view, {
      pk: store.pk,
      realm,
      actionsById: adapterActionsById(),
      prevListings: previousView.game.realms?.[realm]?.trades || null,
    })
    for (const c of found) {
      if (corrections.some((x) => x.id === c.id)) continue
      corrections.push({
        ...c,
        message: tr(c.messageKey, c.params || {}),
      })
      correctionDismissed.delete(c.id)
    }
    if (found.length && !tab)
      announce(found.map((c) => tr(c.messageKey, c.params || {})).join(' '), true)
  }
  // Confirmed bag snapshot only advances when no local action waits for sync.
  const pending = pendingCount()
  if (!store.shared || pending === 0) confirmedBagCache = { ...(me.bag || {}) }
  else if (!confirmedBagCache) confirmedBagCache = { ...(me.bag || {}) }
  if (store.shared && pending !== lastOutboxPending) {
    if (pending > 0) announce(tr('sync.unsent', { n: pending }))
    else announce(tr('sync.synced'))
  }
  lastOutboxPending = pending
  syncChrome()
  hud()
  renderCorrection()
  if (
    tab &&
    (oldTip !== view.tip ||
      oldCount !== game.history.length ||
      (oldPeers !== lastPeers && ['Map', 'Pack'].includes(tab)))
  )
    render()
}

function adapterActionsById() {
  return actionsAdapter?.getActionsById?.() || actionsById
}

function syncChrome() {
  const passport = $('passport')
  if (passport) {
    passport.hidden = !store?.temporary
    passport.textContent = tr('sync.temporaryPersistent')
  }
  if (startOpen) renderStart()
}

function check() {
  const { target, distance } = scene.info()
  if (distance > 2.22) {
    const err = Error('Move closer to this tile first')
    err.code = 'MOVE_CLOSER'
    throw err
  }
  return target
}

async function doAction(a, exit = false, options = {}) {
  const res = await actionsAdapter.act(a, { ...options, exit })
  if (res.ok) chime()
  return res
}

function prompt() {
  const { target: t, resource: r, height: h, distance: d } = scene.info()
  const b = world.buildings[t],
    k = b?.kind
  if (d > 2.22) return [tr('prompt.walkCloser'), () => scene.go(...t)]
  if (k === 'portal')
    return [
      tr('prompt.enter', { name: worldName(b.label) }),
      () => doAction({ Travel: t }),
    ]
  if ((k === 'farm' || k === 'grove') && b.by === store.pk) {
    const ready = b.growth >= world.grow
    return [
      ready
        ? tr('prompt.harvest', { kind: k })
        : tr('prompt.water', { kind: k, growth: b.growth, need: world.grow }),
      () => doAction({ [ready ? 'Reap' : 'Tend']: t }),
    ]
  }
  if (b) return [tr('prompt.inspect', { name: item(k) }), () => open('Build')]
  if (r)
    return [
      tr('prompt.gather', { resource: resources[r].toLowerCase() }),
      () => doAction({ Gather: t }),
    ]
  return [
    h <= 0 ? tr('prompt.buildBridge') : tr('prompt.buildHere'),
    () => open('Build'),
  ]
}

function goalProjection() {
  if (!game || !world || !store) return null
  const { pos } = scene?.info?.() || { pos: [0, 8] }
  const resourceAt = gridForRealm()
  return starterGoalModel({
    bag: me?.bag || {},
    realm,
    homes: me?.homes || {},
    buildings: world.buildings || {},
    history: game.history || [],
    pk: store.pk,
    position: { x: Math.round(pos[0]), z: Math.round(pos[1]) },
    resourceAt,
    cleared: Array.isArray(world.cleared)
      ? world.cleared
      : Object.keys(world.cleared || {}),
  })
}

function hud() {
  const { pos, target, yaw, peers } = scene.info()
  $('realm').textContent = world.name
  $('mode').textContent =
    '· ' + store.mode + (peers.length ? ' +' + peers.length : '')
  $('dot').style.background = store.mode === 'Freenet' ? '#79dcb1' : '#eab968'
  $('coords').textContent = Math.round(pos[0]) + ' , ' + Math.round(pos[1])
  $('bearing').textContent = yaw + '°'
  let s = ''
  for (let n = -8; n <= 40; n++) {
    const diff = n * 11.25 - yaw
    if (Math.abs(diff) < 69)
      s +=
        '<span style="left:' +
        (50 + diff * 0.8) +
        '%">' +
        (n % 4 === 0
          ? ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][(n / 4 + 8) % 8]
          : '·') +
        '</span>'
  }
  if ($('strip').dataset.yaw !== String(yaw)) {
    $('strip').innerHTML = s
    $('strip').dataset.yaw = yaw
  }
  const [label] = prompt()
  if (label !== lastPrompt) {
    const key = keymap?.codesFor?.('interact')?.[0] || 'KeyE'
    const keyLabel = key.startsWith('Key') ? key.slice(3) : key.replace('Arrow', '')
    $('act').innerHTML = '<kbd>' + esc(keyLabel) + '</kbd>' + esc(label)
    lastPrompt = label
  }
  $('note').textContent = world.notes[target]?.[1] || ''
  const goal = goalProjection()
  let task = ''
  if (!taskDismissed && goal) {
    if (goal.step === 'complete') {
      const next = NEXT_GOALS.find((g) => g.code === goalState.nextGoal)
      task =
        '<b>' +
        esc(tr('goals.title')) +
        '</b>' +
        esc(next ? tr(next.titleKey) : tr('goals.complete'))
    } else {
      let text = ''
      if (goal.step === 'gather_wood') {
        if (goal.alternative?.kind === 'nearest_resource')
          text = tr('goals.alternativeNearest', {
            resource: goal.alternative.resource,
            x: goal.alternative.tile.x,
            z: goal.alternative.tile.z,
            distance: goal.alternative.distance,
          })
        else if (goal.alternative?.kind === 'renewable_starter')
          text = tr('goals.alternativeRenewable')
        else if (goal.alternative?.kind === 'nearby_wood')
          text = tr('goals.stepGatherWood')
        else text = tr('goals.stepGatherWood')
      } else if (goal.step === 'craft_planks') {
        text = tr('goals.stepCraftPlanks')
      } else {
        text = tr('goals.stepBuildHut')
      }
      task = '<b>' + esc(tr('goals.title')) + '</b>' + esc(text)
    }
  }
  if ($('task').innerHTML !== task) $('task').innerHTML = task
  if (tab === 'Map') drawTravelers()
}

let activeCorrectionId = null

function activeCorrections() {
  return corrections.filter((c) => !correctionDismissed.has(c.id))
}

function renderCorrection() {
  const box = $('correction')
  if (!box) return
  const active = activeCorrections()
  if (!active.length) {
    box.hidden = true
    box.innerHTML = ''
    activeCorrectionId = null
    return
  }
  box.hidden = false
  const c = active[active.length - 1]
  activeCorrectionId = c.id
  let html =
    '<b>' +
    esc(tr('correction.title')) +
    '</b><div>' +
    esc(c.message || tr(c.messageKey, c.params || {})) +
    '</div>'
  if (c.changes?.length) {
    html +=
      '<small>' +
      esc(tr('correction.changes')) +
      ': ' +
      c.changes
        .map((ch) =>
          esc(
            tr('correction.bagDelta', {
              item: ch.item,
              before: ch.before,
              after: ch.after,
            }),
          ),
        )
        .join(' · ') +
      '</small>'
  }
  html += '<div class="correction-actions">'
  html +=
    '<button data-corr="journal" class="alt">' +
    esc(tr('correction.journalLink')) +
    '</button>'
  if (c.retry?.action)
    html += '<button data-corr="retry">' + esc(tr('correction.retry')) + '</button>'
  html += '<button data-corr="dismiss" class="alt">' + esc(tr('correction.dismiss')) + '</button>'
  html += '</div>'
  html += '<small>' + esc(tr('correction.draftKept')) + '</small>'
  box.innerHTML = html
}

function travelerHtml() {
  const { travelers } = scene.info()
  return (
    travelers
      .map(([k, x, z]) => {
        const rawName = game.players[k]?.name || 'Scout ' + k.slice(0, 5)
        const projected = projectItem(
          { id: k, name: rawName, pk: k },
          { surface: 'mapPreview', preferences: prefs, kind: 'traveler' },
        )
        const label = projected.hidden
          ? esc(tr('safety.placeholder'))
          : who(k)
        const actions =
          '<button class="alt" data-peer="' +
          esc(k) +
          '">Walk</button>' +
          (prefs?.isBlocked(k)
            ? '<button class="alt" data-unblock="' + esc(k) + '">' + esc(tr('safety.unblock')) + '</button>'
            : '<button class="alt" data-block="' + esc(k) + '">' + esc(tr('safety.block')) + '</button>') +
          (prefs?.isMuted(k)
            ? '<button class="alt" data-unmute="' + esc(k) + '">' + esc(tr('safety.unmute')) + '</button>'
            : '<button class="alt" data-mute="' + esc(k) + '">' + esc(tr('safety.mute')) + '</button>')
        return row(label, Math.round(x) + ', ' + Math.round(z), actions)
      })
      .join('') || '<p>' + esc(tr('map.noTravelers')) + '</p>'
  )
}
function drawTravelers() {
  const box = $('travelers'),
    html = travelerHtml()
  if (box && box.dataset.html !== html) {
    box.innerHTML = html
    box.dataset.html = html
  }
}
function worldName(id) {
  return esc(game.realms[id]?.name || id)
}
function open(t) {
  tab = t
  scene.stop()
  $('panel').hidden = false
  $('heading').textContent = t
  document
    .querySelectorAll('#bar button')
    .forEach((b) => b.classList.toggle('active', b.dataset.tab === t))
  $('page').scrollTop = 0
  render()
}
function close() {
  tab = ''
  $('panel').hidden = true
  document
    .querySelectorAll('#bar button')
    .forEach((b) => b.classList.remove('active'))
}
const h = (t) => '<h2>' + esc(t) + '</h2>'
const row = (a, b, c = '') =>
  '<div class="row"><div><b>' +
  a +
  '</b><small>' +
  b +
  '</small></div>' +
  c +
  '</div>'
const buttons = (...s) => '<div class="buttons">' + s.join('') + '</div>'
const input = (label, id, placeholder, max = 24, value = '') =>
  '<label>' +
  esc(label) +
  '<input id="' +
  id +
  '" maxlength="' +
  max +
  '" placeholder="' +
  esc(placeholder) +
  '" value="' +
  esc(value) +
  '" autocomplete="off"></label>'
const pair = (a, b) => '<div class="pair">' + a + b + '</div>'
const num = (label, id, def, min = 1, max = 999) =>
  '<label>' +
  esc(label) +
  '<input type="number" id="' +
  id +
  '" min="' +
  min +
  '" max="' +
  max +
  '" value="' +
  def +
  '"></label>'
const select = (label, id, options) =>
  '<label>' +
  esc(label) +
  '<select id="' +
  id +
  '">' +
  options
    .map(([v, text]) => '<option value="' + esc(v) + '">' + esc(text) + '</option>')
    .join('') +
  '</select></label>'
const val = (id) => ($(id)?.value || '').trim()
const count = (id) => {
  if (!$(id).checkValidity() || !val(id)) {
    const e = Error('Check the number range')
    e.code = 'NUMBER_RANGE'
    throw e
  }
  return Number(val(id))
}
const prices = (cost) =>
  cost.map(([k, n]) => item(k) + ' ' + have(k) + '/' + n).join(' · ')
let commands = []
function button(label, fn, style = '') {
  return (
    '<button class="' +
    style +
    '" data-do="' +
    (commands.push(fn) - 1) +
    '">' +
    label +
    '</button>'
  )
}
function disabledButton(label, style = '') {
  return '<button disabled class="' + style + '">' + label + '</button>'
}
const jump = (key, label = key) => button(label, () => open(key), 'alt')

let journalFocusId = null

function captureFormDrafts() {
  const page = $('page')
  if (!page) return
  page
    .querySelectorAll('input[id],select[id],textarea[id]')
    .forEach((el) => {
      if (
        ['passphrase', 'restore', 'file', 'reportExport'].includes(el.id) ||
        el.type === 'file' ||
        el.type === 'password'
      )
        return
      drafts.set('form:' + el.id, el.value)
    })
}

function restoreFormDrafts() {
  const page = $('page')
  if (!page) return
  page
    .querySelectorAll('input[id],select[id],textarea[id]')
    .forEach((el) => {
      if (
        ['passphrase', 'restore', 'file', 'reportExport'].includes(el.id) ||
        el.type === 'file' ||
        el.type === 'password'
      )
        return
      const saved = drafts.get('form:' + el.id)
      if (saved !== '' || drafts.snapshot()['form:' + el.id] !== undefined)
        el.value = saved
    })
}

function consentBlock() {
  if (spendingAllowed(gate, journey)) return ''
  const newPk = pendingRestorePk || store.pk
  return (
    h(tr('safety.consentTitle')) +
    '<p>' +
    esc(
      tr('safety.consentBody', {
        newPk: String(newPk).slice(0, 16),
        profile: profileKind + ' · ' + store.key.slice(0, 12),
      }),
    ) +
    '</p>' +
    '<p><small>' +
    esc(tr('safety.consentCurrent', { pk: store.pk.slice(0, 16) })) +
    '</small></p>' +
    buttons(
      button(tr('safety.consentConfirm'), () => {
        gate = confirmIdentity(gate, {
          pk: store.pk,
          profileId: gate.profileId,
        })
        pendingRestorePk = null
        notice(tr('safety.consentConfirmed'))
        render()
        syncChrome()
      }),
    )
  )
}

function localeSelect(id = 'locale') {
  return (
    '<label>' +
    esc(tr('locale.label')) +
    '<select id="' +
    id +
    '">' +
    LOCALES.map(
      (loc) =>
        '<option value="' +
        loc +
        '"' +
        (loc === locale ? ' selected' : '') +
        '>' +
        esc(tr('locale.' + loc)) +
        '</option>',
    ).join('') +
    '</select></label>'
  )
}

function syncSection() {
  const pending = pendingCount()
  const failures = failuresList()
  const presence = store.presence
  const presenceOn = presence ? presence.enabled : false
  let out =
    h(tr('sync.title')) +
    row(
      tr('sync.mode'),
      profileKind +
        ' · ' +
        (store.shared ? 'shared atlas' : 'solo') +
        ' · ' +
        store.key.slice(0, 10),
    ) +
    row(
      tr('sync.saveState'),
      store.temporary ? tr('state.temporary') : tr('state.durable'),
      store.temporary
        ? button(tr('sync.backup'), () => open('Traveler'))
        : '',
    ) +
    row(
      tr('sync.outbox'),
      pending ? tr('state.pendingSync', { n: pending }) : tr('sync.none'),
      store.shared
        ? button(
            tr('sync.reconcile'),
            () => {
              store.reconcile('manual', { force: true }).catch((e) => notice(errText(e)))
            },
            'alt',
          )
        : '',
    )
  if (failures.length)
    out +=
      row(
        tr('sync.failures'),
        failures
          .slice(0, 12)
          .map((f) => esc(f.code || f.lastError || f.state || f.id))
          .join(' · '),
      )
  if (presence && store.shared) {
    out +=
      row(
        tr('sync.presence'),
        presenceOn ? tr('sync.presenceOn') : tr('sync.presenceOff'),
        button(
          presenceOn ? tr('sync.presenceOptOut') : tr('sync.presenceOptIn'),
          () => {
            if (presenceOn) {
              presence.optOut()
              writeStored('fw-presence', 'off')
            } else {
              presence.optIn()
              writeStored('fw-presence', 'on')
            }
            presence.resumed = false
            if (presenceOn === false) presence.resume?.().catch(() => {})
            notice(presence.disclosure)
            render()
            syncChrome()
          },
          'alt',
        ),
      ) +
      '<p><small>' +
      esc(tr('sync.presenceDisclosure')) +
      '</small></p>'
  }
  return out
}

function safetySection() {
  const muted = [...(prefs?.muted || [])]
  const blocked = [...(prefs?.blocked || [])]
  const categories = CATEGORIES
  const currentCategory = val('reportCategory') || categories[0]
  const reasons = reasonCodesFor(currentCategory)
  let out =
    h(tr('safety.title')) +
    '<p><small>' +
    esc(tr('safety.localOnly')) +
    '</small></p>' +
    row(
      tr('safety.mutedList'),
      muted.length
        ? muted
            .map(
              (pk) =>
                esc(pk.slice(0, 10)) +
                ' <button class="alt" data-unmute="' +
                esc(pk) +
                '">' +
                esc(tr('safety.unmute')) +
                '</button>',
            )
            .join(' · ')
        : tr('sync.none'),
    ) +
    row(
      tr('safety.blockedList'),
      blocked.length
        ? blocked
            .map(
              (pk) =>
                esc(pk.slice(0, 10)) +
                ' <button class="alt" data-unblock="' +
                esc(pk) +
                '">' +
                esc(tr('safety.unblock')) +
                '</button>',
            )
            .join(' · ')
        : tr('sync.none'),
    ) +
    h(tr('safety.reportTitle')) +
    input(
      tr('safety.reportSubject'),
      'reportSubject',
      tr('safety.reportSubjectPlaceholder'),
      128,
    ) +
    select(
      tr('safety.reportCategory'),
      'reportCategory',
      categories.map((c) => [c, c]),
    ) +
    select(
      tr('safety.reportReason'),
      'reportReason',
      reasons.map((r) => [r, r]),
    ) +
    input(tr('safety.reportDetails'), 'reportDetails', '', 280) +
    buttons(
      button(tr('safety.reportCreate'), () => {
        try {
          reportDraft = createLocalReport({
            version: 1,
            reporterPk: store.pk,
            category: val('reportCategory'),
            reasonCode: val('reportReason'),
            subjectId: val('reportSubject'),
            details: val('reportDetails'),
          })
          notice(tr('safety.reportCreated'))
          render()
        } catch {
          const e = Error('Fill in the report fields correctly.')
          e.code = 'REPORT_FIELDS'
          throw e
        }
      }),
      reportDraft
        ? button(
            tr('safety.reportExport'),
            () => {
              saveFile(
                exportReport(reportDraft),
                'FreeWorld-report.json',
              )
              notice(tr('safety.reportExported'))
            },
            'alt',
          )
        : disabledButton(tr('safety.reportExport'), 'alt'),
    ) +
    '<p><small>' +
    esc(reportDraft ? JSON.stringify(reportDraft) : tr('safety.reportNone')) +
    '</small></p>'
  return out
}

function writerNote() {
  return ''
}

function renderStart() {
  const el = $('start')
  if (!el) return
  if (!startOpen) {
    el.hidden = true
    return
  }
  el.hidden = false
  const shared = !!store?.shared
  const temp = !!store?.temporary
  const durability = temp ? 'temporary' : 'persistent'
  const visibility =
    !shared
      ? 'private'
      : presenceEnabled()
        ? 'public'
        : 'presence-off'
  const profileText =
    profileKind === 'reed'
      ? tr('journey.profileReed')
      : shared
        ? tr('journey.profileShared', { key: (store?.key || '').slice(0, 12) })
        : tr('journey.profileSolo')
  const privacyText = shared ? tr('journey.privacyShared') : tr('journey.privacySolo')
  const durabilityText =
    durability === 'temporary'
      ? tr('journey.durableTemporary')
      : tr('journey.durablePersistent')
  const visibilityText = !shared
    ? tr('journey.visibleSolo')
    : presenceEnabled()
      ? tr('journey.visibleShared')
      : tr('journey.visiblePresenceOff')
  el.innerHTML =
    '<div class="start-card">' +
    '<h1>' +
    esc(tr('journey.title')) +
    '</h1>' +
    '<p>' +
    esc(tr('journey.subtitle')) +
    '</p>' +
    '<div class="start-grid">' +
    '<div class="start-row"><b>' +
    esc(tr('journey.profile')) +
    '</b><span>' +
    esc(profileText) +
    '</span></div>' +
    '<div class="start-row"><b>' +
    esc(tr('journey.trust')) +
    '</b><span>' +
    esc(tr('journey.trustOpen')) +
    '</span></div>' +
    '<div class="start-row"><b>' +
    esc(tr('journey.privacy')) +
    '</b><span>' +
    esc(privacyText) +
    '</span></div>' +
    '<div class="start-row"><b>' +
    esc(tr('journey.durability')) +
    '</b><span>' +
    esc(durabilityText) +
    '</span></div>' +
    '<div class="start-row"><b>' +
    esc(tr('journey.visibility')) +
    '</b><span>' +
    esc(visibilityText) +
    '</span></div>' +
    '</div>' +
    '<p><small>' +
    esc(tr('journey.trustStewardedUnsupported')) +
    '</small></p>' +
    localeSelect('startLocale') +
    '<div class="start-actions">' +
    '<button class="primary" data-start="solo">' +
    esc(tr('journey.continueSolo')) +
    '</button>' +
    '<button class="' +
    (shared ? 'primary' : 'alt') +
    '" data-start="shared">' +
    esc(tr('journey.openShared')) +
    '</button>' +
    '<button class="alt" data-start="restore">' +
    esc(tr('journey.restore')) +
    '</button>' +
    '<button class="alt" data-start="reed">' +
    esc(tr('journey.reed')) +
    '</button>' +
    '</div>' +
    '</div>'
  const loc = $('startLocale')
  if (loc) loc.onchange = (e) => setLocale(e.target.value)
}

function setLocale(next) {
  locale = normalizeLocale(next)
  writeStored('fw-locale', locale)
  journey = journeyReduce(journey, { type: 'LOCALE', locale })
  if (tab) render()
  if (startOpen) renderStart()
  if (game) {
    lastPrompt = null
    hud()
  }
}

function closeStart() {
  startOpen = false
  if ($('start')) $('start').hidden = true
}

function openStart() {
  startOpen = true
  renderStart()
}

function render() {
  if (!store || !game) return
  captureFormDrafts()
  const scroll = $('page').scrollTop,
    pk = store.pk,
    { target: t, pos, resource: r, height: y, peers } = scene.info()
  const b = world.buildings[t],
    membership = me.memberships[realm],
    home = marker()
  const realmList = entries(game.realms)
    .filter(([id]) => id !== realm)
    .map(([id, w]) => [id, w.name + ' · ' + id.slice(0, 5)])
  const invItems = [
    'wood',
    'stone',
    'fiber',
    'grain',
    'seed',
    'crystal',
    ...Object.keys(book.craft),
    ...Object.keys(game.designs),
  ]
  const items = invItems.map((k) => [k, plainItem(k)])
  commands = []
  let out = ''
  const renderEpochToken = selection.token('tile', t)
  switch (tab) {
    case 'Traveler': {
      const staged = actionsAdapter?.state?.stagedRestore
      out =
        h(tr('traveler.title')) +
        '<p>' +
        esc(tr('traveler.intro')) +
        '</p>' +
        '<p><small>' +
        esc(tr('traveler.notice')) +
        '</small></p>' +
        '<p><small>' +
        esc(tr('traveler.active', { pk })) +
        '</small></p>' +
        '<label>' +
        esc(tr('traveler.passphrase')) +
        '<input type="password" autocomplete="off" id="passphrase" minlength="12" placeholder="' +
        esc(tr('traveler.passphrasePlaceholder')) +
        '"></label>' +
        buttons(
          button(tr('traveler.save'), async () => {
            const file = await actionsAdapter.backupTraveler($('passphrase').value)
            if (!file.ok) return
            saveFile(file.file, 'FreeWorld-' + pk.slice(0, 8) + '.traveler')
            $('passphrase').value = ''
            notice(tr('traveler.savedNotice'))
          }),
          button(tr('traveler.restore'), () => $('restore').click(), 'alt'),
        ) +
        '<input type="file" id="restore" hidden>' +
        '<p><small>' +
        esc(tr('traveler.filePrompt')) +
        '</small></p>' +
        '<p><small>' +
        esc(tr('traveler.independent')) +
        '</small></p>' +
        (store.temporary
          ? '<p><small>' +
            esc(backupReminder({ volatileStorage: true }) || tr('traveler.backupReminder')) +
            '</small></p>'
          : '') +
        (staged
          ? h(tr('traveler.stagedTitle')) +
            row(tr('traveler.stagedNew'), esc(staged.newPk)) +
            row(tr('traveler.stagedCurrent'), esc(staged.currentPk)) +
            row(
              tr('traveler.stagedClaims'),
              esc(String(staged.outstandingClaims?.length ?? 0)),
            ) +
            buttons(
              button(tr('traveler.stagedConfirm'), async () => {
                const res = await actionsAdapter.confirmRestore({
                  confirmFn: (msg) => confirm(msg),
                })
                if (res.ok && res.committed) open('Pack')
                else render()
              }),
              button(
                tr('traveler.stagedCancel'),
                () => {
                  actionsAdapter.cancelRestore()
                  render()
                },
                'alt',
              ),
            )
          : '') +
        consentBlock()
      break
    }
    case 'Profile': {
      const q = scene.getQuality()
      const stats = scene.stats()
      const keyRows = Object.entries(keymap.bindings)
        .map(([action]) =>
          row(
            action.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
            esc(keymap.codesFor(action).join(' / ')),
            button(
              'Rebind',
              () => {
                rebinding = action
                notice('Press a key for ' + action + ' (Esc cancels)')
              },
              'alt',
            ),
          ),
        )
        .join('')
      const qualityNames = [
        'high',
        'shadow-512',
        'shadow-256',
        'dpr-1.25',
        'dpr-1.0',
        'foliage-low',
      ]
      out =
        h('Your traveler') +
        input('Display name', 'nick', 'Scout', 20, me.name || '') +
        buttons(
          button('Save name', () => {
            if (!val('nick')) {
              const e = Error('Enter a name first')
              e.code = 'NAME_EMPTY'
              throw e
            }
            return doAction({ Name: val('nick') })
          }),
        ) +
        '<p><small>Other travelers see this name on the map. Public player ID · ' +
        esc(pk) +
        '</small></p>' +
        h('Settings') +
        row('Sound', 'Chimes when actions succeed.', '') +
        buttons(
          button(sound ? 'Turn sound off' : 'Turn sound on', () => {
            toggleSound()
            render()
          }),
          jump('Traveler', 'Save or restore traveler'),
          jump('Guide', 'Field guide'),
        ) +
        h('Controls') +
        row(
          'Movement',
          'WASD / arrow keys, Shift to run, Space to jump, remappable keys.',
          '',
        ) +
        keyRows +
        buttons(
          button(
            'Reset keys',
            () => {
              keymap = loadKeymap.call?.(null) || keymap
              keymap.reset()
              saveKeymap(safeStorage(), keymap)
              scene.setKeymap(keymap)
              render()
            },
            'alt',
          ),
        ) +
        h('Graphics') +
        row(
          'Rendering quality',
          q.manual ? 'Manual · ' + q.name : 'Auto · ' + q.name,
          button(
            'Change quality',
            () => {
              const current = scene.getQuality()
              const next = current.manual
                ? null
                : qualityNames[
                    Math.min(
                      qualityNames.length - 1,
                      (current.level + 1) % qualityNames.length,
                    )
                  ]
              scene.setQuality(next)
              render()
            },
            'alt',
          ),
        ) +
        row(
          'Reduced motion',
          reducedMotion ? 'On' : 'Off',
          button(
            reducedMotion ? 'Turn off' : 'Turn on',
            () => {
              reducedMotion = !reducedMotion
              writeStored('fw-reduced-motion', reducedMotion ? 'on' : 'off')
              scene.setReducedMotion(reducedMotion)
              render()
            },
            'alt',
          ),
        ) +
        consentBlock() +
        row(
          'Rendering stats',
          'Chunks ' +
            (stats.chunks?.chunks ?? 0) +
            ' · meshes ' +
            (stats.chunks?.meshCount ?? 0) +
            ' · quality ' +
            (stats.quality?.name || 'auto') +
            (stats.frame?.p95 != null
              ? ' · p95 ' + Number(stats.frame.p95).toFixed(1) + ' ms'
              : '') +
            ' · reduced motion ' +
            (stats.reducedMotion ? 'on' : 'off'),
        ) +
        localeSelect('locale') +
        syncSection() +
        h('Play from the beginning') +
        buttons(button(tr('journey.title'), () => openStart(), 'alt')) +
        safetySection()
      break
    }
    case 'Pack': {
      const pending = outboxRecords().filter((r) => r.state !== 'ObservedInState')
      const inv = inventoryProjection({
        game,
        pk,
        confirmedBag: confirmedBagCache,
        pending,
        shared: store.shared,
      })
      const rows = inv.rows
        .map((entryItem) => {
          const desc = descriptions[entryItem.item] || ''
          const countText =
            entryItem.differs
              ? esc(tr('state.predicted')) +
                ' ' +
                entryItem.predicted +
                ' · ' +
                esc(tr('state.confirmed')) +
                ' ' +
                entryItem.confirmed
              : String(entryItem.predicted)
          return row(
            esc(item(entryItem.item)),
            desc,
            countText,
          )
        })
        .join('')
      const parked = inv.hasParked
        ? inv.parkedRows
            .map((p) => row(esc(item(p.item)), tr('economy.parkedNotice'), String(p.count)))
            .join('')
        : '<p><small>' + esc(tr('economy.parkedNone')) + '</small></p>'
      out =
        buttons(jump('Traveler', 'Save or restore traveler')) +
        consentBlock() +
        h(tr('economy.inventory')) +
        (inv.showPredicted
          ? '<p><small>' + esc(tr('economy.predictedHint')) + '</small></p>'
          : '') +
        (rows ||
          '<p>Your pack is empty. Select a nearby tree or rock and press E.</p>') +
        '<p><small>' +
        esc(tr('economy.tools')) +
        ': ' +
        toolSummaries()
          .map((t) => esc(t.item) + ' +' + (t.bonus?.bonus ?? 0))
          .join(' · ') +
        '</small></p>' +
        h(tr('economy.parked')) +
        parked +
        buttons(jump('Craft'), jump('Market'), jump('Workshop')) +
        h(tr('economy.movement')) +
        row(tr('economy.movement'), esc(tr('economy.movementValue'))) +
        '<p><small>' +
        esc(tr('economy.actionCost')) +
        '</small></p>' +
        row(tr('economy.availableActions'), esc(lastPrompt || prompt()[0])) +
        row(tr('economy.phase'), esc(store.mode)) +
        syncSection() +
        h('Your traveler') +
        row(who(pk), 'Public player ID · ' + pk.slice(0, 10)) +
        buttons(jump('Profile', 'Settings and profile')) +
        h('Nearby travelers') +
        (peers
          .map((k) => {
            const rawName = game.players[k]?.name || 'Scout ' + k.slice(0, 5)
            const projected = projectItem(
              { id: k, name: rawName, pk: k },
              { surface: 'mapPreview', preferences: prefs, kind: 'traveler' },
            )
            return row(
              projected.hidden ? esc(tr('safety.placeholder')) : who(k),
              k.slice(0, 10),
              '<button class="alt" data-mute="' +
                esc(k) +
                '">' +
                esc(tr('safety.mute')) +
                '</button>' +
                '<button class="alt" data-block="' +
                esc(k) +
                '">' +
                esc(tr('safety.block')) +
                '</button>',
            )
          })
          .join('') || '<p>No other travelers in sight.</p>')
      break
    }
    case 'Craft':
      out =
        h('Field recipes') +
        '<p>Each ingredient shows what you have and what you need. Tools work automatically.</p>'
      for (const [k, cost] of entries(book.craft))
        out += row(
          item(k) + (k === 'plank' ? ' × 2' : ''),
          prices(cost) + '<br>' + (descriptions[k] || ''),
          button('Craft', () => doAction({ Craft: k })),
        )
      out +=
        h('Community designs') + buttons(jump('Workshop', 'Create a recipe'))
      for (const [k, d] of entries(game.designs))
        out += row(
          item(k),
          prices([[d.material, d.amount]]) +
            ' · ' +
            styles[d.style] +
            ' by ' +
            who(d.by),
          button('Craft', () => doAction({ Craft: k })),
        )
      break
    case 'Build':
      out =
        h('Selected tile · ' + t.join(', ')) +
        '<p>Tap the terrain to change your selection. Build within two tiles.</p>'
      if (b) {
        out += row(
          item(b.kind),
          who(b.by) +
            (b.kind === 'portal'
              ? ' → ' + worldName(b.label)
              : ' ' + esc(b.label)),
        )
        if (
          ['grove', 'farm', 'portal'].includes(b.kind) &&
          (b.by === pk || b.kind === 'portal')
        )
          out += buttons(button(prompt()[0], prompt()[1]))
        if (b.by === pk && b.kind !== 'hall')
          out += button(
            'Dismantle without refund',
            () => {
              check()
              if (confirm('Remove this structure permanently?'))
                doAction({ Remove: t }, false, { selectionToken: renderEpochToken })
            },
            'alt',
          )
      } else if (r)
        out += buttons(
          button('Gather ' + resources[r], () => {
            check()
            doAction({ Gather: t }, false, { selectionToken: renderEpochToken })
          }),
        )
      else {
        for (const [k, cost] of entries(book.build)) {
          if (y <= 0 && k !== 'bridge') continue
          if (k === 'hall')
            out +=
              h('Establish a village') +
              input('Village name', 'town', 'Pine Harbor')
          if (k === 'portal')
            out +=
              h('Connect worlds') +
              select('Destination', 'destination', realmList)
          out += row(
            item(k),
            prices(cost) + '<br>' + (descriptions[k] || ''),
            button('Build', () => {
              check()
              doAction(
                {
                  Build: [
                    ...t,
                    k,
                    k === 'portal'
                      ? val('destination')
                      : k === 'hall'
                        ? val('town')
                        : '',
                  ],
                },
                true,
                { selectionToken: renderEpochToken },
              )
            }),
          )
        }
        for (const [k, d] of entries(game.designs))
          if (have(k))
            out += row(
              item(k),
              styles[d.style] + ' · ' + have(k) + ' owned',
              button('Place', () => {
                check()
                doAction({ Build: [...t, k, ''] }, true, {
                  selectionToken: renderEpochToken,
                })
              }),
            )
      }
      out +=
        h('Leave a field note') +
        input(
          'Visible to visitors',
          'message',
          'Follow the river north',
          80,
          world.notes[t]?.[1] || '',
        ) +
        button('Post note', () => {
          check()
          doAction({ Note: [...t, val('message')] }, true, {
            selectionToken: renderEpochToken,
          })
        }) +
        '<p><small>' +
        esc(tr('economy.actionCost')) +
        '</small></p>'
      break
    case 'Village': {
      const halls = Object.values(world.buildings).filter(
        (b) => b.kind === 'hall',
      )
      out =
        h('Land and membership') +
        (world.commons
          ? '<p>All land in this realm is common ground.</p>'
          : '<p>A hall reserves a 9 × 9 area. Its founder can create a nation and open the land to visitors. Anyone can join one nation here.</p>') +
        buttons(jump('Build', 'Build a hall'))
      for (const v of halls) {
        const n = world.nations[v.by],
          mine = v.by === pk
        out += row(
          esc(v.label),
          who(v.by) +
            ' · ' +
            (n ? esc(n.name) : 'Independent village') +
            ' · ' +
            v.x +
            ', ' +
            v.z,
          button('Walk', () => {
            close()
            actionsAdapter.teleport(() => scene.go(v.x, v.z))
          }),
        )
        if (n) {
          out +=
            '<small>' +
            (membership === v.by ? 'Your nation · ' : '') +
            (n.closed ? 'Member land' : 'Open land') +
            ' · ' +
            Object.values(game.players).filter(
              (p) => p.memberships[realm] === v.by,
            ).length +
            ' members</small>'
          if (mine)
            out += buttons(
              button(n.closed ? 'Open land' : 'Reserve for members', () =>
                doAction({ Law: !n.closed }),
              ),
            )
          else if (!membership)
            out += buttons(
              button('Join nation', () => doAction({ Join: v.by })),
            )
          else if (membership === v.by)
            out += buttons(button('Leave nation', () => doAction('Leave')))
        } else if (mine)
          out +=
            input('Name your nation', 'nation', 'The Isles') +
            button('Found nation', () => doAction({ Nation: val('nation') }))
      }
      break
    }
    case 'Market': {
      const listingView = projectListings({
        world,
        preferences: prefs,
        selectedListingId: actionsAdapter?.state?.selectedListingId,
      })
      out =
        h('Barter and quests') +
        '<p>Offered items are reserved until someone accepts or you cancel. Add a title to post a delivery quest.</p>' +
        pair(select('You offer', 'give', items), num('Quantity', 'n', 1)) +
        pair(
          select('You want', 'want', items.slice(1).concat(items.slice(0, 1))),
          num('Quantity', 'count', 1),
        ) +
        input('Optional quest title', 'quest', 'Stone for the harbor', 48) +
        button('Post listing', () =>
          doAction({
            Offer: [
              val('give'),
              count('n'),
              val('want'),
              count('count'),
              val('quest'),
            ],
          }),
        ) +
        '<p><small>' +
        esc(tr('economy.v2Note')) +
        '</small></p>' +
        h('Open listings')
      const rows = listingView.listings
        .map((listing) => {
          const trade = world.trades[listing.id]
          const stateBuy = marketPostingState({
            world,
            listingId: listing.id,
            pk,
            preferences: prefs,
          })
          const selected =
            listingView.selected === listing.id ? ' · selected' : ''
          if (listing.hidden) {
            return row(
              esc(tr('economy.hiddenListing', { ref: listing.settlementRef.slice(0, 8) })),
              esc(tr('economy.orderHidden')) + selected,
              trade?.by === pk
                ? button(
                    'Cancel',
                    () => actionsAdapter.cancelListing(listing.id),
                    'alt',
                  )
                : '',
            )
          }
          const titleText = esc(trade.title) || 'Trade by ' + who(trade.by)
          return row(
            titleText + esc(selected),
            'Deliver ' +
              amount(trade.want, trade.count) +
              ' · Get ' +
              amount(trade.give, trade.n) +
              ' · ' +
              esc(listing.id.slice(0, 8)) +
              ' · ' +
              esc(tr('economy.orderOpen')),
            trade.by === pk
              ? button(
                  'Cancel',
                  () => actionsAdapter.cancelListing(listing.id),
                  'alt',
                )
              : stateBuy.buy.enabled
                ? button('Accept', () => actionsAdapter.buy(listing.id))
                : disabledButton('Accept'),
          )
        })
        .join('')
      out += rows || '<p>No open requests yet.</p>'
      if (listingView.selectedGone)
        out += '<p><small>' + esc(tr('economy.listingGone')) + '</small></p>'
      break
    }
    case 'Map': {
      out =
        '<canvas id="big" width="580" height="580" tabindex="0" aria-label="World map. Click or press Enter near a tile to walk."></canvas><small>Tap to walk. Orange marks your home, purple marks portals and cyan marks other travelers. Gold outlines show village land.</small>' +
        h(tr('map.travelers')) +
        '<div id="travelers">' +
        travelerHtml() +
        '</div>' +
        h('Home · ' + (home ? home.join(', ') : 'Unmarked')) +
        buttons(
          button('Mark current spot', () =>
            doAction({ Home: pos.map(Math.round) }),
          ),
          home
            ? button(
                'Recall home',
                () => {
                  actionsAdapter.teleport(() => scene.goHome())
                  close()
                },
                'alt',
              )
            : '',
        ) +
        h('Landmarks')
      for (const v of Object.values(world.buildings).filter((b) =>
        ['hall', 'portal', 'hut', 'beacon'].includes(b.kind),
      ))
        out += row(
          item(v.kind) +
            ' · ' +
            (v.kind === 'portal' ? worldName(v.label) : esc(v.label)),
          who(v.by) + ' at ' + v.x + ', ' + v.z,
          button('Walk', () => {
            actionsAdapter.teleport(() => scene.go(v.x, v.z))
            close()
          }),
        )
      // P10 NPCs and encounters (local preview; durable rewards disabled).
      if (encounterRegistry) {
        out +=
          h(tr('map.encounters')) +
          '<p><small>' +
          esc(tr('map.previewNote')) +
          '</small></p>'
        const npcs = npcProjection(encounterRegistry, realm, {
          surface: 'mapPreview',
          preferences: prefs,
        })
        out += npcs
          .map((npc) =>
            row(
              npc.hidden ? esc(tr('safety.placeholder')) : esc(npc.name),
              npc.hidden
                ? esc(npc.settlementRef)
                : tr('map.npcRole', { role: npc.role }),
            ),
          )
          .join('')
        if (encounterPreview?.id) {
          const v = encounterPreview.view()
          if (v) {
            out +=
              h(tr('map.localPreview') + ' · ' + v.encounterName) +
              row(
                tr('map.phase', { phase: v.phase }),
                tr('map.turn', { turn: v.turn, max: v.turnCap }) +
                  ' · ' +
                  tr('map.enemyHp') +
                  ' ' +
                  v.enemy.hp +
                  '/' +
                  v.enemy.maxHp,
              )
            if (v.telegraph)
              out +=
                row(
                  tr('map.telegraph', { code: v.telegraph.code }),
                  esc(v.telegraph.textAlternative),
                )
            for (const m of v.members)
              out += row(
                m.shortId,
                tr('map.hp', { hp: m.hp, max: m.maxHp }) +
                  ' · ' +
                  esc(m.status) +
                  (m.chosen ? ' · ' + esc(m.chosen) : ''),
              )
            out += '<p><small>' + esc(tr('map.keyboardHint')) + '</small></p>'
            out += '<div class="buttons">'
            for (const ctrl of v.controls) {
              if (ctrl.action === 'retreat' && !ctrl.disabled) {
                out += button(
                  esc(tr('map.action.retreat')),
                  () =>
                    actionsAdapter.local(() => {
                      encounterPreview.choose('retreat')
                    }),
                  'alt',
                )
                continue
              }
              if (ctrl.disabled)
                out += disabledButton(
                  esc(tr('map.action.' + ctrl.action)) +
                    ' (' +
                    esc(ctrl.disabledReason || '') +
                    ')',
                )
              else
                out += button(
                  '<kbd>' +
                    esc(ctrl.keyHint) +
                    '</kbd> ' +
                    esc(tr('map.action.' + ctrl.action)),
                  () =>
                    actionsAdapter.local(() => {
                      encounterPreview.choose(ctrl.action)
                    }),
                )
            }
            out += '</div>'
            if (v.phase === 'collect')
              out += buttons(
                button(tr('map.resolve'), () =>
                  actionsAdapter.local(() => {
                    encounterPreview.resolve()
                  }),
                ),
              )
            if (v.phase === 'reward' || v.phase === 'retreat') {
              if (v.storyId)
                out +=
                  '<p><small>' +
                  esc(
                    v.phase === 'reward'
                      ? v.journal?.peaceful
                        ? tr('map.peacefulDone', { story: v.storyId })
                        : tr('map.storyGranted', { story: v.storyId })
                      : tr('map.finished', { phase: v.phase }),
                  ) +
                  '</small></p>'
              if (!v.journal?.won && v.failRetry?.canRetry)
                out +=
                  '<p><small>' +
                  esc(v.failRetry.hint || tr('map.retryHint')) +
                  '</small></p>' +
                  buttons(
                    button(tr('map.retry'), () =>
                      actionsAdapter.local(() => encounterPreview.retry()),
                    ),
                  )
              if (v.claimable?.length)
                out +=
                  '<p><small>' +
                  esc(tr('map.rewardNote')) +
                  '</small></p>'
              out += buttons(
                button(
                  tr('map.finished', { phase: v.phase }),
                  () =>
                    actionsAdapter.local(() => {
                      encounterPreview.close()
                    }),
                  'alt',
                ),
              )
            }
            const journal = encounterPreview.journal({
              surface: 'journal',
              preferences: prefs,
            })
            if (journal)
              out +=
                row(
                  journal.hidden ? esc(tr('safety.placeholder')) : esc(journal.title),
                  journal.hidden
                    ? esc(journal.settlementRef)
                    : esc(journal.text || ''),
                )
          }
        } else {
          const list = encountersForRealm(encounterRegistry, realm)
          if (!list.length)
            out += '<p>' + esc(tr('map.noEncounters')) + '</p>'
          for (const enc of list) {
            out += row(
              esc(enc.name),
              'Difficulty ' + enc.difficulty + ' · ' + esc(enc.storyId),
              button(tr('map.start'), () =>
                actionsAdapter.local(() => {
                  if (!encounterPreview)
                    encounterPreview = new EncounterPreview({
                      registry: encounterRegistry,
                      profileId: store.pk,
                      seed: world.seed,
                      pk: store.pk,
                      realm,
                    })
                  encounterPreview.start(enc.id)
                }),
              ) +
                button(
                  tr('map.peaceful'),
                  () =>
                    actionsAdapter.local(() => {
                      if (!encounterPreview)
                        encounterPreview = new EncounterPreview({
                          registry: encounterRegistry,
                          profileId: store.pk,
                          seed: world.seed,
                          pk: store.pk,
                          realm,
                        })
                      encounterPreview.start(enc.id, { peaceful: true })
                    }),
                  'alt',
                ),
            )
          }
        }
      }
      break
    }
    case 'Worlds': {
      const pendingImport = actionsAdapter?.state?.pendingImport
      const preview = pendingImport?.preview
      out =
        h('Atlas · ' + store.mode) +
        '<small>World contract · ' +
        esc(store.key) +
        '</small><p>' +
        (store.shared
          ? 'This shared session publishes signed actions and approximate positions to your Freenet node.'
          : 'Solo save on this device. To play multiplayer, host a local node with bash play-freenet.sh, then open the URL it prints in two browser profiles.') +
        '</p>' +
        buttons(
          jump('Workshop', 'Create a world'),
          jump('Build', 'Build a portal'),
        ) +
        (realm !== 'haven'
          ? buttons(button('Return to Haven', () => doAction('Return')))
          : '') +
        '<p>Build a portal, then select it and press E. Each world has its own terrain, laws and market. Your pack travels with you.</p>' +
        '<p><small>' +
        esc(tr('worlds.mapPreview')) +
        ': ' +
        esc(
          tr('worlds.worldCount', {
            realms: Object.keys(game.realms).length,
            history: game.history.length,
            buildings: Object.values(world.buildings).length,
          }),
        ) +
        '</small></p>'
      for (const [id, w] of entries(game.realms))
        out += row(
          esc(w.name) + (id === realm ? ' · Here' : ''),
          'Seed ' +
            w.seed +
            ' · Yield ×' +
            w.yield_rate +
            ' · ' +
            w.grow +
            ' waterings · ' +
            (w.commons ? 'Common land' : 'Villages') +
            '<br>' +
            id.slice(0, 8),
        )
      out +=
        h('Share a map') +
        '<p>Export signed history without keys or live positions. Merging keeps both histories. Conflicting actions can change which claims succeed.</p>' +
        buttons(
          button(tr('worlds.mapExport'), download),
          button(tr('worlds.mapImport'), () => $('file').click(), 'alt'),
        ) +
        '<input type="file" id="file" accept=".json" hidden>'
      if (pendingImport && preview) {
        out +=
          h(tr('worlds.importPreview')) +
          '<p><small>' +
          esc(
            tr('worlds.importPreviewSummary', {
              events: preview.eventCount,
              durable: preview.durableCount,
              presence: preview.presenceExcluded,
              applied: preview.estimatedChanges?.appliedDelta ?? 0,
              rejected: preview.estimatedChanges?.rejectedDelta ?? 0,
            }),
          ) +
          '</small></p>' +
          buttons(
            button(tr('worlds.confirmMerge'), async () => {
              const res = await actionsAdapter.confirmImport({
                confirmFn: (msg) => confirm(msg),
              })
              if (res.ok) render()
            }),
            button(
              tr('worlds.cancel'),
              () => {
                actionsAdapter.state.pendingImport = null
                render()
              },
              'alt',
            ),
          )
      }
      out +=
        h(tr('worlds.archiveTitle')) +
        '<p><small>' +
        esc(tr('worlds.archiveNote')) +
        '</small></p>' +
        '<p><small>' +
        esc(tr('worlds.independent')) +
        '</small></p>' +
        buttons(
          button(tr('worlds.exportArchive'), download),
          button(tr('worlds.restoreTraveler'), () => open('Traveler'), 'alt'),
        ) +
        syncSection()
      break
    }
    case 'Workshop':
      out =
        h('Create a world') +
        '<p>Set a new seed and rules. Build a portal to visit it.</p>' +
        input('World name', 'newrealm', 'Cloud Harbor', 28) +
        num(
          'Seed',
          'seed',
          Math.floor(Math.random() * 1000000),
          0,
          4294967295,
        ) +
        pair(
          num('Yield multiplier', 'yield', 1, 1, 4),
          num('Waterings', 'grow', 2, 1, 6),
        ) +
        select('Land rules', 'land', [
          ['town', 'Allow village claims'],
          ['open', 'Common land only'],
        ]) +
        button('Create world', async () => {
          const name = val('newrealm')
          await doAction({
            Realm: [
              name,
              count('seed'),
              count('yield'),
              count('grow'),
              val('land') === 'open',
            ],
          })
        }) +
        h('Invent a placeable item') +
        input('Recipe name', 'recipe', 'Lighthouse crystal', 22) +
        select(
          'Shape',
          'shape',
          styles.map((s, i) => [i, s]),
        ) +
        pair(
          select(
            'Ingredient',
            'ingredient',
            [
              'wood',
              'stone',
              'crystal',
              'grain',
              'cloth',
              'bread',
              'plank',
              'fiber',
            ].map((k) => [k, title(k)]),
          ),
          num('Cost', 'price', 2, 1, 24),
        ) +
        button('Publish recipe', () =>
          doAction({
            Design: [
              val('recipe'),
              +val('shape'),
              val('ingredient'),
              count('price'),
            ],
          }),
        ) +
        buttons(jump('Craft'), jump('Worlds'))
      break
    case 'Journal': {
      out =
        h('Chronicle · ' + game.history.length + ' actions') +
        buttons(jump('Guide'), jump('Workshop'))
      if (encounterPreview?.id) {
        const journal = encounterPreview.journal({
          surface: 'journal',
          preferences: prefs,
        })
        if (journal)
          out +=
            h(tr('map.localPreview')) +
            row(
              journal.hidden ? esc(tr('safety.placeholder')) : esc(journal.title),
              journal.hidden
                ? esc(journal.settlementRef)
                : esc(journal.text || ''),
            )
      }
      out +=
        game.history
          .slice()
          .reverse()
          .map(([id, by, w, label]) => {
            const projected = projectItem(
              { id, title: label, by, category: 'journal' },
              { surface: 'journal', preferences: prefs, kind: 'journal' },
            )
            const focus = journalFocusId === id ? ' style="background:#ffe9bd88"' : ''
            return (
              '<div class="row" data-journal-id="' +
              esc(id) +
              '"' +
              focus +
              '><div><b>' +
              (projected.hidden
                ? esc(tr('safety.placeholder'))
                : who(by) + ' ' + esc(label)) +
              '</b><small>' +
              worldName(w) +
              ' · ' +
              esc(id.slice(0, 6)) +
              '</small></div></div>'
            )
          })
          .join('') || '<p>Your first move will start the chronicle.</p>'
      if (entries(view.rejected).length)
        out +=
          h('Conflicts and invalid actions') +
          entries(view.rejected)
            .map(([id, why]) => row(esc(why), esc(id.slice(0, 12))))
            .join('')
      // P11 progression / seasons / community preview.
      const myHistory = (game.history || []).filter(([, by]) => by === pk)
      const prog = projectProgression({
        history: myHistory,
        registry: seasonsRaw,
      })
      out +=
        h(tr('progression.title')) +
        '<p><small>' +
        esc(tr('progression.previewNote')) +
        '</small></p>' +
        row(
          tr('progression.level', { level: prog.level.level }),
          prog.level.max
            ? tr('progression.maxLevel', { level: prog.level.level })
            : tr('progression.xp', {
                xp: prog.level.xp,
                next: prog.level.nextThreshold,
              }) +
                ' · ' +
                tr('progression.nextLevel', {
                  n: prog.level.toNext,
                  level: prog.level.level + 1,
                }),
        ) +
        '<div class="bar"><i style="width:' +
        Math.max(
          0,
          Math.min(
            100,
            prog.level.max
              ? 100
              : ((prog.level.xp - prog.level.currentThreshold) /
                  Math.max(1, prog.level.nextThreshold - prog.level.currentThreshold)) *
                  100,
          ),
        ).toFixed(1) +
        '%"></i></div>' +
        '<p><small>' +
        esc(
          tr('progression.events', {
            gather: prog.breakdown.gather ?? 0,
            craft: prog.breakdown.craft ?? 0,
            build: prog.breakdown.buildingTypes ?? 0,
            crop: prog.breakdown.crops ?? 0,
          }),
        ) +
        '</small></p>' +
        h(tr('progression.paths')) +
        prog.paths
          .map((p) => row(esc(tr(p.titleKey)), ''))
          .join('') +
        h(tr('progression.firstSteps')) +
        firstSessionSteps(prog)
          .map((step) =>
            row(
              esc(step.target.ref),
              step.progress + '/' + step.count,
              step.done ? '<span class="badge">✓</span>' : '',
            ),
          )
          .join('') +
        h(tr('progression.quests'))
      for (const quest of prog.quests) {
        const titleText = tr('progression.quest.' + quest.id + '.title')
        const summaryText = tr('progression.quest.' + quest.id + '.summary')
        const stateLabel = tr(
          quest.status === 'complete'
            ? 'progression.questComplete'
            : quest.status === 'active'
              ? 'progression.questActive'
              : quest.status === 'available'
                ? 'progression.questAvailable'
                : 'progression.questAvailable',
        )
        out += row(
          esc(titleText),
          esc(summaryText) +
            (quest.recovery ? ' · ' + esc(tr('progression.recovery', { mode: quest.recovery })) : ''),
          '<span class="badge' +
            (quest.complete ? '' : ' warn') +
            '">' +
            esc(stateLabel) +
            '</span>',
        )
      }
      out +=
        h(tr('progression.season', { id: prog.seasonId })) +
        row(
          tr('progression.objectives', {
            done: prog.objectivesDone,
            required: prog.objectivesRequired,
          }),
          prog.objectives
            .map(
              (o) =>
                (o.done ? '✓ ' : '○ ') +
                esc(tr('progression.objective.' + o.id)),
            )
            .join(' · '),
        ) +
        h(tr('progression.community'))
      for (const project of prog.projects) {
        out += row(
          esc(project.title),
          esc(project.summary) +
            ' · ' +
            esc(tr('progression.memorial', { count: project.memorialCount })),
        )
        for (const stage of project.stages) {
          out += row(
            tr('progression.stage', { id: stage.id }),
            stage.targets
              .map(
                (t) =>
                  esc(
                    tr('progression.required', {
                      amount: t.amount,
                      asset: t.asset,
                    }),
                  ) +
                  ' · ' +
                  esc(
                    tr('progression.remaining', {
                      amount: t.remaining,
                      asset: t.asset,
                    }),
                  ),
              )
              .join(' · '),
            disabledButton(esc(tr('progression.contributeDisabled'))),
          )
        }
      }
      out +=
        h(tr('progression.unlocks')) +
        prog.unlocks
          .map((u) =>
            row(
              (u.unlocked ? '✓ ' : '○ ') +
                esc(tr('progression.unlockLocked', { level: u.level, kind: u.kind, id: u.id })),
              u.unlocked ? esc(tr('progression.unlockOpen', { level: u.level })) : '',
            ),
          )
          .join('')
      break
    }
    case 'Guide': {
      const goal = goalProjection()
      out =
        h('First shelter') +
        (goal
          ? goal.steps
              .map((s) => {
                const label =
                  s.code === 'gather_wood'
                    ? tr('goals.stepGatherWood')
                    : s.code === 'craft_planks'
                      ? tr('goals.stepCraftPlanks')
                      : tr('goals.stepBuildHut')
                return row(
                  (s.done ? '✓ ' : s.active ? '▸ ' : '○ ') + esc(label),
                  s.code === 'gather_wood'
                    ? tr('goals.stepNeedsWood', {
                        have: me.bag.wood || 0,
                        need: 2,
                      })
                    : s.code === 'craft_planks'
                      ? tr('goals.stepNeedsPlanks', {
                          have: me.bag.plank || 0,
                          need: 2,
                        })
                      : tr('goals.stepNeedsStone', {
                          have: me.bag.stone || 0,
                          need: 2,
                        }),
                )
              })
              .join('') +
            (goal.alternative?.kind === 'renewable_starter'
              ? '<p><small>' +
                esc(tr('goals.alternativeRenewable')) +
                ' (' +
                esc(tr('goals.renewableShort')) +
                ')</small></p>'
              : goal.alternative?.kind === 'nearest_resource'
                ? '<p><small>' +
                  esc(
                    tr('goals.alternativeNearest', {
                      resource: goal.alternative.resource,
                      x: goal.alternative.tile.x,
                      z: goal.alternative.tile.z,
                      distance: goal.alternative.distance,
                    }),
                  ) +
                  '</small></p>'
                : '') +
            (goal.step === 'complete'
              ? h(tr('goals.nextTitle')) +
                NEXT_GOALS.map((g) => {
                  const active = goalState.nextGoal === g.code
                  return row(
                    (active ? '✓ ' : '') + esc(tr(g.titleKey)),
                    esc(tr(g.hintKey)),
                    button(
                      active ? tr('goals.active') : tr('goals.choose'),
                      () => {
                        goalState = chooseNextGoal(goalState, g.code)
                        render()
                      },
                      active ? 'alt' : '',
                    ),
                  )
                }).join('')
              : '') +
            buttons(
              button(
                taskDismissed ? tr('goals.show') : tr('goals.dismiss'),
                () => {
                  taskDismissed = !taskDismissed
                  goalState = dismissGoal(goalState, taskDismissed)
                  hud()
                  render()
                },
                'alt',
              ),
            )
          : '') +
        h('Travel') +
        '<p>WASD to walk, Shift to run, Space to jump. Tap a tile to select it or walk closer. Drag to orbit, scroll to zoom. Press E to interact. Use 1–8 for menus and Esc to close.</p>' +
        buttons(
          button('Zoom in', () => scene.zoom(-1)),
          button('Zoom out', () => scene.zoom(1)),
          button('Hide tip', () => {
            taskDismissed = true
            goalState = dismissGoal(goalState, true)
            hud()
          }),
        ) +
        h('Start a community') +
        '<p>Find wild flax for cloth and seeds. Plant a farm, or build a hall and name a nation. Harvest violet crystals for portals. Leave notes on tiles for future travelers.</p>' +
        h('Movement and action cost') +
        '<p><small>' +
        esc(tr('economy.movementValue')) +
        ' · ' +
        esc(tr('economy.actionCost')) +
        '</small></p>' +
        buttons(jump('Village'), jump('Workshop'), jump('Worlds')) +
        h('Saves') +
        '<p>Save a private traveler file from Traveler before leaving. When storage is available, the browser remembers your identity. Public map exports exclude private keys.</p>' +
        '<p><small>' +
        esc(tr('traveler.notice')) +
        '</small></p>'
      break
    }
    default:
      out = '<p>' + esc(tr('journey.title')) + '</p>'
  }
  $('page').innerHTML = out
  restoreFormDrafts()
  $('page').scrollTop = scroll
  if (tab === 'Traveler')
    $('restore').onchange = async (e) => {
      const f = e.target.files[0]
      if (!f || f.size > 4096) {
        notice(errText(Object.assign(Error('Select a valid traveler file'), { code: 'TRAVELER_TOO_LARGE' })))
        return
      }
      const staged = await actionsAdapter.stageRestore(await f.text(), $('passphrase').value)
      if (!staged.ok) return
      const res = await actionsAdapter.confirmRestore({
        confirmFn: (msg) => confirm(msg),
      })
      if (res.ok && res.committed) {
        open('Pack')
        notice(tr('traveler.restoreDone'))
      } else render()
    }
  if (tab === 'Profile') {
    const loc = $('locale')
    if (loc) loc.onchange = (e) => setLocale(e.target.value)
    const cat = $('reportCategory')
    if (cat)
      cat.onchange = () => {
        render()
      }
  }
  if (tab === 'Map') {
    scene.drawMap($('big'), true)
    $('big').onclick = (e) => {
      const a = e.target.getBoundingClientRect()
      actionsAdapter.teleport(() => {
        scene.go(
          ((e.clientX - a.left) / a.width) * 145 - 72.5,
          ((e.clientY - a.top) / a.height) * 145 - 72.5,
        )
      })
      close()
    }
    $('big').onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        const { target } = scene.info()
        actionsAdapter.teleport(() => scene.go(target[0], target[1]))
        close()
      }
    }
  }
  if (tab === 'Worlds')
    $('file').onchange = async (e) => {
      try {
        const f = e.target.files[0]
        if (!f) return
        if (f.size > 8000000) {
          const err = Error('Map too large')
          err.code = 'MAP_TOO_LARGE'
          throw err
        }
        const res = await actionsAdapter.stageImport(await f.text())
        if (res.ok) render()
      } catch (err) {
        notice(errText(err))
      }
    }
}

function download() {
  const res = actionsAdapter?.exportMap?.()
  if (!res || !res.ok) {
    if (res) notice(res.message)
    else notice(errText('BAD_IMPORT'))
    return
  }
  saveFile(res.text, 'FreeWorld-map.json')
}
function saveFile(data, filename) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
function toggleSound() {
  sound = !sound
  $('sound').innerHTML = icon(sound ? 'audio' : 'mute')
  chime()
}
// First entry: let the traveler choose a display name (signed Name action).
function askName() {
  // Player::new assigns "Scout <pk[..5]>"; that default means no name chosen yet.
  if (me.name && me.name !== 'Scout ' + store.pk.slice(0, 5)) return
  const form = $('welcome'),
    field = $('welcomeName'),
    done = () => {
      form.hidden = true
    }
  form.hidden = false
  field.focus()
  form.onsubmit = async (e) => {
    e.preventDefault()
    const name = field.value.trim()
    if (!name) return
    try {
      await doAction({ Name: name })
      done()
    } catch (err) {
      notice(errText(err))
    }
  }
  $('welcomeSkip').onclick = done
}

function canOpenShared() {
  return (
    typeof location !== 'undefined' &&
    location.pathname.startsWith('/v1/contract/web/') &&
    ['http:', 'https:'].includes(location.protocol)
  )
}

async function startSession({
  profileKind: kind = 'solo',
  reed = false,
  sharedOverride = null,
} = {}) {
  if (store) {
    try {
      store.close()
    } catch {}
  }
  profileResetState()
  const options = {
    presence: { optedOut: !presenceEnabled() },
  }
  if (DENY_STORAGE) options.denyStorage = true
  if (typeof sharedOverride === 'boolean') options.shared = sharedOverride
  if (reed) {
    const fresh = await newIdentity()
    const scope = 'reed-demo-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
    options.identity = fresh
    options.storageScope = scope
    options.profileId = scope
    options.skipLegacy = true
    options.shared = false
  }
  const nextStore = await session(update, notice, options)
  store = nextStore
  book = store.engine('book')
  bindChat()
  profileKind = reed ? 'reed' : store.shared ? 'shared' : kind || 'solo'
  if (!scene) {
    scene = createScene($('game'), store.engine, hud)
    keymap = loadKeymap(safeStorage())
    scene.setKeymap(keymap)
    scene.setReducedMotion(reducedMotion)
    if (FW_TEST) {
      globalThis.__fwScene = scene
      globalThis.__fwUi = {
        adapter: () => actionsAdapter,
        journey: () => journey,
        gate: () => gate,
        selection,
        corrections: () => corrections,
      }
    }
  } else {
    scene.setKeymap(keymap)
    scene.setReducedMotion(reducedMotion)
    scene.go(0, 8)
  }
  gate = createIdentityGate(store.key)
  if (profileKind !== 'reed') {
    gate = confirmIdentity(gate, { pk: store.pk, profileId: gate.profileId })
  } else {
    gate = confirmIdentity(gate, { pk: store.pk, profileId: gate.profileId })
  }
  journey = createJourneyState({
    profileKind,
    profileId: store.key,
    trust: 'open',
    privacy: store.shared ? 'public' : 'local',
    durability: store.temporary ? 'temporary' : 'persistent',
    visibility: store.shared ? 'public' : 'private',
    locale,
  })
  journey = journeyReduce(journey, { type: 'SELECT_PROFILE', profileKind, profileId: store.key })
  journey = journeyReduce(journey, { type: 'CONFIRM_PROFILE' })
  previousView = null
  view = null
  realm = null
  if (reed) {
    try {
      const text = JSON.stringify(reedRaw)
      validateMapImport(text, { domain: store.domain })
      await store.import(text, { confirmed: true })
      notice(tr('journey.reedLoaded'))
    } catch (error) {
      notice(tr('journey.reedFailed', { reason: errText(error) }), true)
    }
  }
  update(store.state.view)
  $('passport').hidden = !store.temporary
  $('passport').textContent = tr('sync.temporaryPersistent')
  if (!store.shared && !reed)
    notice(
      'Play multiplayer: host a local node with bash play-freenet.sh, then open the URL it prints in two browser profiles.',
      true,
    )
}

// ---- Chat (ephemeral; see packages/chat-client/apps/web/AGENTS.md). Text is only ever written via
// textContent, history is memory-only and never enters saves or exports.
let chatOpen = false
let chatTab = 'world'
let chatUnread = { world: 0, device: 0 }
let chatOffs = []
const unreadTotal = () => chatUnread.world + chatUnread.device
const chatChannel = (id) => (id === 'world' ? store?.worldChat : store?.chat) || null
// One state per tab: which status/notice to show and whether sending works.
function chatState(id = chatTab) {
  const channel = chatChannel(id)
  if (id === 'device') {
    const solo = !store?.shared
    return {
      id,
      channel,
      canSend: !solo,
      status: solo ? 'chat.soloStatus' : 'chat.tabsStatus',
      notice: solo ? 'chat.soloNotice' : 'chat.tabsNotice',
    }
  }
  if (!channel) {
    return {
      id,
      channel: null,
      canSend: false,
      status: 'chat.soloStatus',
      notice: store?.shared ? 'chat.worldUnavailable' : 'chat.soloNotice',
    }
  }
  const live = channel.status === 'connected'
  return {
    id,
    channel,
    canSend: live,
    status: live
      ? 'chat.liveStatus'
      : channel.status === 'offline'
        ? 'chat.worldOffline'
        : 'chat.worldConnecting',
    notice: live ? null : 'chat.worldOfflineNotice',
  }
}
function chatLabel(entry) {
  if (entry.own) return tr('chat.you')
  try {
    return travelerLabel({ pk: entry.author, name: entry.name }).label
  } catch {
    return 'Scout ' + String(entry.author).slice(0, 5)
  }
}
function chatButton(label, kind, id) {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'chat-act'
  b.dataset.chatAct = kind
  b.dataset.chatId = id
  b.textContent = label
  return b
}
function renderChat() {
  const log = $('chatLog')
  if (!log) return
  const st = chatState()
  const disabled = !st.canSend
  $('chatTitle').textContent = tr('chat.title')
  $('chatStatus').textContent = tr(st.status)
  for (const id of ['world', 'device']) {
    const tabBtn = $(id === 'world' ? 'chatTabWorld' : 'chatTabDevice')
    tabBtn.textContent = tr(id === 'world' ? 'chat.tabWorld' : 'chat.tabDevice')
    tabBtn.setAttribute('aria-selected', String(chatTab === id))
    tabBtn.tabIndex = chatTab === id ? 0 : -1
    if (chatUnread[id] && chatTab !== id) tabBtn.textContent += ' (' + chatUnread[id] + ')'
  }
  $('chatClose').setAttribute('aria-label', tr('chat.close'))
  $('chatClose').title = tr('chat.close')
  $('chatToggle').setAttribute('aria-label', tr('chat.open'))
  $('chatToggle').title = tr('chat.open')
  $('chatToggle').setAttribute('aria-expanded', String(chatOpen))
  $('chatPanel').hidden = !chatOpen
  const input = $('chatInput')
  input.disabled = disabled
  input.maxLength = MAX_CHAT_CHARS
  input.placeholder = tr('chat.placeholder')
  input.setAttribute('aria-label', tr('chat.inputLabel'))
  $('chatSend').disabled = disabled
  $('chatSend').setAttribute('aria-label', tr('chat.send'))
  $('chatSend').title = tr('chat.send')
  const badge = $('chatBadge')
  const unread = chatOpen ? chatUnread.world + chatUnread.device - chatUnread[chatTab] : unreadTotal()
  badge.hidden = unread === 0
  badge.textContent = unread > 99 ? '99+' : String(unread)
  badge.setAttribute('aria-label', tr('chat.unread', { count: unread }))
  if (!chatOpen) return
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40
  log.textContent = ''
  const lines = st.channel ? st.channel.messages() : []
  const note = (text) => {
    const li = document.createElement('li')
    li.className = 'chat-empty'
    li.textContent = text
    log.append(li)
  }
  if (st.notice) note(tr(st.notice))
  if (!lines.length && st.channel) note(tr('chat.empty'))
  for (const entry of lines) {
    const li = document.createElement('li')
    if (entry.own) li.className = 'own'
    const name = document.createElement('b')
    name.textContent = chatLabel(entry)
    const text = document.createElement('span')
    text.textContent = entry.text
    li.append(name, text)
    if (!entry.own) {
      li.append(
        chatButton(tr('chat.mute'), 'mute', entry.id),
        chatButton(tr('chat.block'), 'block', entry.id),
        chatButton(tr('chat.report'), 'report', entry.id),
      )
    }
    log.append(li)
  }
  if (atBottom || !log.dataset.seen) log.scrollTop = log.scrollHeight
  log.dataset.seen = '1'
  const priv = document.createElement('li')
  priv.className = 'chat-empty'
  priv.textContent = tr('chat.privacy')
  log.append(priv)
}
function bindChat() {
  for (const off of chatOffs) off()
  chatOffs = []
  chatUnread = { world: 0, device: 0 }
  chatTab = store?.worldChat ? 'world' : 'device'
  const log = $('chatLog')
  if (log) delete log.dataset.seen
  for (const id of ['world', 'device']) {
    const channel = chatChannel(id)
    if (!channel) continue
    channel.setPreferences(prefs)
    chatOffs.push(
      channel.onMessage((entry) => {
        const counts =
          !entry.own && !entry.history && !prefs?.filterReason({ author: entry.author })
        if (counts && !(chatOpen && chatTab === id)) chatUnread[id]++
        renderChat()
      }),
      channel.onStatus(() => renderChat()),
    )
  }
  renderChat()
}
function setChatTab(id) {
  chatTab = id
  chatUnread[id] = 0
  const log = $('chatLog')
  if (log) delete log.dataset.seen
  renderChat()
}
function setChatOpen(open, { focus = false } = {}) {
  chatOpen = open
  if (open) {
    chatUnread[chatTab] = 0
    scene?.stop()
  }
  renderChat()
  if (open && focus && !$('chatInput').disabled) $('chatInput').focus()
  else if (open && focus) $('chatToggle').focus()
}
async function submitChat() {
  const input = $('chatInput')
  if (!store || input.disabled) return
  const name = game?.players?.[store.pk]?.name || ''
  const channel = chatState().channel
  if (!channel) return
  try {
    await channel.send(input.value, { name })
    input.value = ''
  } catch (e) {
    if (e instanceof ChatError) {
      if (e.code === 'THROTTLED') {
        notice(tr('chat.throttled', { seconds: Math.ceil(e.retryAfterMs / 1000) }))
      } else if (e.code === 'OFFLINE') notice(tr('chat.worldOfflineNotice'))
      else if (e.code === 'SEND_FAILED') notice(tr('chat.notDelivered'))
      else if (e.code === 'TOO_LONG' || e.code === 'TOO_LARGE') notice(tr('chat.tooLong'))
      else if (e.code !== 'EMPTY') notice(tr('chat.badText'))
    } else notice(errText(e))
  }
  renderChat()
}
function initChat() {
  $('chatIcon').innerHTML = icon('Chat')
  $('chatSend').innerHTML = icon('send')
  $('chatToggle').onclick = () => setChatOpen(!chatOpen, { focus: !chatOpen })
  $('chatClose').onclick = () => {
    setChatOpen(false)
    $('chatToggle').focus()
  }
  $('chatForm').onsubmit = (e) => {
    e.preventDefault()
    submitChat()
  }
  $('chatTabWorld').onclick = () => setChatTab('world')
  $('chatTabDevice').onclick = () => setChatTab('device')
  $('chatTabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = chatTab === 'world' ? 'device' : 'world'
    setChatTab(next)
    $(next === 'world' ? 'chatTabWorld' : 'chatTabDevice').focus()
  })
  $('chatInput').onfocus = () => scene?.stop()
  $('chatInput').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    $('chatInput').blur()
  })
  $('chatLog').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-chat-act]')
    if (!b || !store) return
    const entry = chatState().channel?.history.items.find((m) => m.id === b.dataset.chatId)
    if (!entry) return
    const kind = b.dataset.chatAct
    const label = chatLabel(entry)
    if (kind === 'mute') {
      prefs.mute(entry.author)
      notice(tr('chat.muted', { name: label }))
    } else if (kind === 'block') {
      prefs.block(entry.author)
      notice(tr('chat.blocked', { name: label }))
    } else if (kind === 'report') {
      try {
        reportDraft = chatReportInput({ reporterPk: store.pk, entry })
        notice(tr('chat.reportMade'))
        open('Profile')
      } catch (error) {
        notice(errText(error))
      }
    }
    renderChat()
  })
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return
    if (e.target.matches?.('input,select,textarea') || startOpen || rebinding) return
    const onCanvas = e.target === document.body || e.target?.id === 'game'
    if (e.code === 'KeyT' || (e.key === 'Enter' && onCanvas)) {
      e.preventDefault()
      setChatOpen(true, { focus: true })
    }
  })
  renderChat()
}

async function main() {
  keymap = loadKeymap(safeStorage())
  prefs = createPreferences({ storage: safeStorage() })
  actionsAdapter = createActionAdapter({
    store: {
      get state() {
        return store?.state
      },
      get domain() {
        return store?.domain
      },
      get pk() {
        return store?.pk
      },
      act: (a) => store.act(a),
      backup: (pw) => store.backup(pw),
      stageRestore: (text, pw) => store.stageRestore(text, pw),
      commitRestore: (staged, opts) => store.commitRestore(staged, opts),
      cancelRestore: (staged) => store.cancelRestore(staged),
      export: () => store.export(),
      previewImport: (text, opts) => store.previewImport(text, opts),
      import: (text, opts) => store.import(text, opts),
    },
    ports: {
      getContext: () => ({
        journey,
        gate,
        selection,
        drafts,
        locale,
        view,
        game,
        world,
        realm,
        pk: store?.pk,
        shared: !!store?.shared,
        pendingCount: pendingCount(),
        onProfileSwitch: (kind) => {
          const nextPk = store.pk
          profileResetState()
          gate = createIdentityGate(store.key)
          profileKind = kind || 'restored'
          pendingRestorePk = nextPk
          try {
            scene?.stop()
            scene?.go(0, 8)
          } catch {}
          if (!tab) renderCorrection()
        },
      }),
      notice: (msg) => notice(msg),
      announce: (msg, alarm = false) => announce(msg, alarm),
      render: () => {
        if (tab) render()
        renderCorrection()
      },
      openTab: (name) => open(name),
      closeTab: () => close(),
      confirm: (msg) => confirm(msg),
    },
  })
  actionsById = actionsAdapter.getActionsById()
  $('bar').innerHTML = tabs
    .map(
      (k, i) =>
        '<button data-tab="' +
        k +
        '"><kbd>' +
        (i + 1) +
        '</kbd>' +
        icon(k) +
        k +
        '</button>',
    )
    .join('')
  $('close').onclick = close
  $('toast').onclick = () => {
    clearTimeout(toastTimer)
    $('toast').textContent = ''
  }
  $('sound').innerHTML = icon('mute')
  $('sound').onclick = toggleSound
  $('profile').innerHTML = icon('Profile')
  initChat()
  $('act').onclick = () => prompt()[1]()
  document.addEventListener('click', (e) => {
    const startBtn = e.target.closest('[data-start]')
    if (startBtn) {
      const action = startBtn.dataset.start
      if (action === 'solo') {
        if (store && !store.shared && profileKind === 'solo') {
          closeStart()
          return
        }
        closeStart()
        startSession({ profileKind: 'solo', sharedOverride: false }).catch((err) =>
          notice(errText(err), true),
        )
        return
      }
      if (action === 'shared') {
        if (store?.shared) closeStart()
        else if (canOpenShared()) {
          closeStart()
          startSession({ profileKind: 'shared', sharedOverride: true }).catch((err) =>
            notice(errText(err), true),
          )
        } else notice(tr('journey.sharedUnavailable'), true)
        return
      }
      if (action === 'restore') {
        closeStart()
        open('Traveler')
        return
      }
      if (action === 'reed') {
        closeStart()
        startSession({ profileKind: 'reed', reed: true }).catch((err) =>
          notice(tr('journey.reedFailed', { reason: errText(err) }), true),
        )
        return
      }
    }
    const b = e.target.closest('button')
    if (!b) return
    if (b.dataset.mute) {
      prefs.mute(b.dataset.mute)
      notice(tr('safety.mutedList') + ': ' + b.dataset.mute.slice(0, 8))
      if (tab) render()
      else hud()
      return
    }
    if (b.dataset.unmute) {
      prefs.unmute(b.dataset.unmute)
      if (tab) render()
      else hud()
      return
    }
    if (b.dataset.block) {
      prefs.block(b.dataset.block)
      notice(tr('safety.blockedList') + ': ' + b.dataset.block.slice(0, 8))
      if (tab) render()
      else hud()
      return
    }
    if (b.dataset.unblock) {
      prefs.unblock(b.dataset.unblock)
      if (tab) render()
      else hud()
      return
    }
    if (b.dataset.tab) tab === b.dataset.tab ? close() : open(b.dataset.tab)
    if (b.dataset.peer) {
      if (
        actionsAdapter.teleport(() => scene.goToPeer(b.dataset.peer)).result
      )
        close()
      return
    }
    if (b.dataset.do !== undefined) {
      try {
        Promise.resolve(commands[b.dataset.do]()).catch((e) =>
          notice(errText(e)),
        )
      } catch (e) {
        notice(errText(e))
      }
    }
  })
  $('game').addEventListener('pointerdown', () => {
    if (tab) close()
  })
  window.addEventListener('keydown', (e) => {
    if (rebinding) {
      e.preventDefault()
      if (e.key !== 'Escape') {
        keymap.bind(rebinding, e.code)
        saveKeymap(safeStorage(), keymap)
        scene.setKeymap(keymap)
      }
      rebinding = ''
      render()
      return
    }
    if (e.key === 'Escape') {
      if (startOpen) closeStart()
      else close()
      return
    }
    if (
      e.target.matches('input,select,textarea') ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey
    )
      return
    if (startOpen) return
    if (e.repeat && e.code !== 'Space') return
    if (e.key === '?') return open('Guide')
    const t =
      tabs[Number(e.key) - 1] ||
      { KeyB: 'Build', KeyM: 'Map', KeyI: 'Pack', KeyC: 'Craft', KeyP: 'Profile' }[
        e.code
      ]
    if (t) {
      tab === t ? close() : open(t)
      return
    }
    if (tab) return
    const action = keymap.actionForCode(e.code)
    if (action === 'interact') return prompt()[1]()
    if (action === 'jump' || e.code === 'Space') e.preventDefault()
    scene.moveKey(e)
  })
  const stick = $('stick'),
    move = (e) => {
      if (!stick.hasPointerCapture(e.pointerId)) return
      const a = stick.getBoundingClientRect(),
        x = e.clientX - a.left - a.width / 2,
        z = e.clientY - a.top - a.height / 2,
        r = Math.max(a.width * 0.33, Math.hypot(x, z))
      scene.stick.x = x / r
      scene.stick.z = z / r
      stick.firstChild.style.transform =
        'translate(' + (x / r) * 24 + 'px,' + (z / r) * 24 + 'px)'
    }
  stick.onpointerdown = (e) => {
    stick.setPointerCapture(e.pointerId)
    move(e)
  }
  stick.onpointermove = move
  stick.onlostpointercapture = () => {
    scene.stop()
    stick.firstChild.style.transform = ''
  }
  const initialReed = query.get('sample') === 'reed'
  await startSession({
    profileKind: initialReed ? 'reed' : undefined,
    reed: initialReed,
  })
  $('boot').hidden = true
  $('hud').hidden = false
  scene.start()
  askName()
  // Hosted on a Freenet node (shared atlas): go straight into the world.
  // The chooser stays reachable from the Profile panel ("journey.title").
  if (!initialReed && !store?.shared) openStart()
  else if (!initialReed) closeStart()
  else {
    closeStart()
    notice(tr('journey.reedLoaded'))
  }
  setInterval(() => {
    if (!store) return
    const { pos, dir } = scene.info()
    store
      .heartbeat(pos, dir)
      .catch((e) => notice(errText(e)))
    try {
      localStorage.setItem(
        'fw-pos-' + store.pk + '-' + realm,
        JSON.stringify(pos),
      )
    } catch {}
  }, 1800)
}

main().catch((e) => {
  console.error(e)
  $('boot').querySelector('p').textContent =
    tr('app.webglError') + ' ' + errText(e)
})

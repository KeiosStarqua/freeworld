// Legacy imperative DOM view. All game state, projections, session/network
// wiring and commands live in @freeworld/game-runtime; this file only renders
// DOM, reads form inputs and forwards user events to runtime.commands.
import { createGameRuntime } from '../../../../packages/game-runtime/src/index.ts'
import { createWorldRenderer } from '../../../../packages/renderer-three/src/index.ts'
import { styles } from '../../../../packages/renderer-three/src/art.ts'
import { MAX_CHAT_CHARS } from '../../../../packages/chat-client/src/index.ts'
import { icon, tabs } from '../icons.js'
import {
  $,
  esc,
  title,
  h,
  row,
  buttons,
  input,
  pair,
  num,
  select,
  val,
  count,
  saveFile,
  safeStorage,
  disabledButton,
} from './dom.js'

let runtime = null
let panelCommands = []
let toastTimer = null
let activeCorrectionId = null
let journalFocusId = null
let lastPrompt = null
let soundCtx = null

const S = () => runtime.store.getState()
const tr = (k, p) => runtime.tr(k, p)
const errText = (e, p) => runtime.errText(e, p)

function button(label, fn, style = '') {
  return (
    '<button class="' +
    style +
    '" data-do="' +
    (panelCommands.push(fn) - 1) +
    '">' +
    label +
    '</button>'
  )
}

function bootError(e) {
  console.error(e)
  const boot = $('boot')
  if (!boot) return
  const p = boot.querySelector('p')
  if (p)
    p.textContent =
      (runtime ? runtime.tr('app.webglError') : 'Use a current WebGL 2 browser with WebAssembly and Ed25519 on localhost or HTTPS.') +
      ' ' +
      (runtime ? runtime.errText(e) : String(e))
}

function chimePort(notes) {
  soundCtx ??= new AudioContext()
  for (const [i, hz] of notes.entries()) {
    const o = soundCtx.createOscillator(),
      g = soundCtx.createGain(),
      start = soundCtx.currentTime + i * 0.07
    o.frequency.value = hz
    g.gain.setValueAtTime(0.045, start)
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.41)
    o.connect(g)
    g.connect(soundCtx.destination)
    o.start(start)
    o.stop(start + 0.42)
  }
}

const resources = ['Open ground', 'Pine', 'Stone', 'Wild flax', 'Crystal', 'Oak']

function createRuntime() {
  const storage = safeStorage()
  return createGameRuntime({
    ports: {
      storage,
      clock: {
        now: () => Date.now(),
        setTimeout: (fn, ms) => window.setTimeout(fn, ms),
        clearTimeout: (id) => window.clearTimeout(id),
        setInterval: (fn, ms) => window.setInterval(fn, ms),
        clearInterval: (id) => window.clearInterval(id),
      },
      location: {
        pathname: window.location.pathname,
        protocol: window.location.protocol,
        host: window.location.host,
        search: window.location.search,
      },
      window,
      matchMedia: (q) => (window.matchMedia ? window.matchMedia(q) : null),
      createRenderer: ({ container, runtime: engineRuntime, onChange }) =>
        createWorldRenderer({ canvas: container, runtime: engineRuntime, onChange }),
      sound: chimePort,
      confirm: (msg) => window.confirm(msg),
      download: (data, filename) => saveFile(data, filename),
    },
  })
}

// ---- form drafts -----------------------------------------------------------
function captureFormDrafts() {
  const page = $('page')
  if (!page) return
  page.querySelectorAll('input[id],select[id],textarea[id]').forEach((el) => {
    if (
      ['passphrase', 'restore', 'file', 'reportExport'].includes(el.id) ||
      el.type === 'file' ||
      el.type === 'password'
    )
      return
    runtime.commands.setDraft('form:' + el.id, el.value)
  })
}

function restoreFormDrafts() {
  const page = $('page')
  if (!page) return
  const snapshot = runtime.draftSnapshot()
  page.querySelectorAll('input[id],select[id],textarea[id]').forEach((el) => {
    if (
      ['passphrase', 'restore', 'file', 'reportExport'].includes(el.id) ||
      el.type === 'file' ||
      el.type === 'password'
    )
      return
    const saved = runtime.getDraft('form:' + el.id)
    if (saved !== '' || snapshot['form:' + el.id] !== undefined) el.value = saved
  })
}

// ---- toast / live region / chrome -----------------------------------------
function syncToast(state, prev) {
  const toast = $('toast')
  if (!toast) return
  if (state.notice && state.notice.seq !== (prev?.notice?.seq ?? 0)) {
    toast.textContent = state.notice.message
    clearTimeout(toastTimer)
    if (!state.notice.hold) toastTimer = setTimeout(() => (toast.textContent = ''), 3400)
  }
}

function syncAnnouncement(state, prev) {
  const a = state.announcement
  if (!a || a.seq === (prev?.announcement?.seq ?? 0)) return
  const box = $(a.alarm ? 'liveAlert' : 'live')
  if (!box) return
  box.textContent = ''
  setTimeout(() => {
    box.textContent = a.message
  }, 20)
}

function syncPassport(state, prev) {
  const passport = $('passport')
  if (!passport) return
  if (
    !prev ||
    prev.locale !== state.locale ||
    prev.session.temporary !== state.session.temporary ||
    prev.session.key !== state.session.key
  ) {
    passport.hidden = !state.session.temporary
    passport.textContent = tr('sync.temporaryPersistent')
  }
}

function syncSoundIcon(state, prev) {
  if (prev && prev.sound === state.sound) return
  const soundEl = $('sound')
  if (soundEl) soundEl.innerHTML = icon(state.sound ? 'audio' : 'mute')
}

function localeSelect(id = 'locale', state = S()) {
  const locales = runtime.selectors.LOCALES
  return (
    '<label>' +
    esc(tr('locale.label')) +
    '<select id="' +
    id +
    '">' +
    locales
      .map(
        (loc) =>
          '<option value="' +
          loc +
          '"' +
          (loc === state.locale ? ' selected' : '') +
          '>' +
          esc(tr('locale.' + loc)) +
          '</option>',
      )
      .join('') +
    '</select></label>'
  )
}

// ---- HUD -------------------------------------------------------------------
function travelerHtml(state) {
  const rows = runtime.selectors.selectTravelers(state)
  return (
    rows
      .map((t) => {
        const actions =
          '<button class="alt" data-peer="' +
          esc(t.pk) +
          '">Walk</button>' +
          (t.blocked
            ? '<button class="alt" data-unblock="' + esc(t.pk) + '">' + esc(tr('safety.unblock')) + '</button>'
            : '<button class="alt" data-block="' + esc(t.pk) + '">' + esc(tr('safety.block')) + '</button>') +
          (t.muted
            ? '<button class="alt" data-unmute="' + esc(t.pk) + '">' + esc(tr('safety.unmute')) + '</button>'
            : '<button class="alt" data-mute="' + esc(t.pk) + '">' + esc(tr('safety.mute')) + '</button>')
        return row(esc(t.label), Math.round(t.x) + ', ' + Math.round(t.z), actions)
      })
      .join('') || '<p>' + esc(tr('map.noTravelers')) + '</p>'
  )
}

function drawTravelers(state = S()) {
  const box = $('travelers'),
    html = travelerHtml(state)
  if (box && box.dataset.html !== html) {
    box.innerHTML = html
    box.dataset.html = html
  }
}

function syncHud(state) {
  const info = state.rendererInfo
  if (!info) return
  const hud = runtime.selectors.selectHud(state)
  $('realm').textContent = hud.realmName
  $('mode').textContent = hud.modeText
  $('dot').style.background = hud.isFreenet ? '#79dcb1' : '#eab968'
  $('coords').textContent = hud.coords
  $('bearing').textContent = hud.bearing
  const strip = $('strip')
  if (strip.dataset.yaw !== String(info.yaw)) {
    strip.innerHTML = hud.compass
      .map((c) => '<span style="left:' + c.leftPct + '%">' + c.label + '</span>')
      .join('')
    strip.dataset.yaw = info.yaw
  }
  if (hud.promptLabel !== lastPrompt) {
    $('act').innerHTML = '<kbd>' + esc(hud.promptKey) + '</kbd>' + esc(hud.promptLabel)
    lastPrompt = hud.promptLabel
  }
  $('note').textContent = hud.note
  const taskHtml = hud.task
    ? '<b>' + esc(hud.task.title) + '</b>' + esc(hud.task.text)
    : ''
  if ($('task').innerHTML !== taskHtml) $('task').innerHTML = taskHtml
  if (state.activePanel === 'Map') drawTravelers(state)
}

// ---- corrections -----------------------------------------------------------
function renderCorrection(state = S()) {
  const box = $('correction')
  if (!box) return
  const active = runtime.selectors.selectCorrections(state)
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
  if (c.retry?.action) html += '<button data-corr="retry">' + esc(tr('correction.retry')) + '</button>'
  html += '<button data-corr="dismiss" class="alt">' + esc(tr('correction.dismiss')) + '</button>'
  html += '</div>'
  html += '<small>' + esc(tr('correction.draftKept')) + '</small>'
  box.innerHTML = html
}

// ---- start chooser ---------------------------------------------------------
function renderStart(state) {
  const el = $('start')
  if (!el) return
  if (!state.startOpen) {
    el.hidden = true
    return
  }
  el.hidden = false
  const start = runtime.selectors.selectStart(state)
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
    esc(start.profileText) +
    '</span></div>' +
    '<div class="start-row"><b>' +
    esc(tr('journey.trust')) +
    '</b><span>' +
    esc(tr('journey.trustOpen')) +
    '</span></div>' +
    '<div class="start-row"><b>' +
    esc(tr('journey.privacy')) +
    '</b><span>' +
    esc(start.privacyText) +
    '</span></div>' +
    '<div class="start-row"><b>' +
    esc(tr('journey.durability')) +
    '</b><span>' +
    esc(start.durabilityText) +
    '</span></div>' +
    '<div class="start-row"><b>' +
    esc(tr('journey.visibility')) +
    '</b><span>' +
    esc(start.visibilityText) +
    '</span></div>' +
    '</div>' +
    '<p><small>' +
    esc(tr('journey.trustStewardedUnsupported')) +
    '</small></p>' +
    localeSelect('startLocale', state) +
    '<div class="start-actions">' +
    '<button class="primary" data-start="solo">' +
    esc(tr('journey.continueSolo')) +
    '</button>' +
    '<button class="' +
    (start.shared ? 'primary' : 'alt') +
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
  if (loc) loc.onchange = (e) => runtime.commands.setLocale(e.target.value)
}

// ---- chat DOM --------------------------------------------------------------
function chatButton(label, kind, id) {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'chat-act'
  b.dataset.chatAct = kind
  b.dataset.chatId = id
  b.textContent = label
  return b
}

function renderChat(state = S()) {
  const log = $('chatLog')
  if (!log) return
  const chat = state.chat
  const st = chat.active
  const disabled = !st.canSend
  $('chatTitle').textContent = tr('chat.title')
  $('chatStatus').textContent = tr(st.statusKey)
  for (const id of ['world', 'device']) {
    const tabBtn = $(id === 'world' ? 'chatTabWorld' : 'chatTabDevice')
    tabBtn.textContent = tr(id === 'world' ? 'chat.tabWorld' : 'chat.tabDevice')
    tabBtn.setAttribute('aria-selected', String(chat.tab === id))
    tabBtn.tabIndex = chat.tab === id ? 0 : -1
    if (chat.unread[id] && chat.tab !== id) tabBtn.textContent += ' (' + chat.unread[id] + ')'
  }
  $('chatClose').setAttribute('aria-label', tr('chat.close'))
  $('chatClose').title = tr('chat.close')
  $('chatToggle').setAttribute('aria-label', tr('chat.open'))
  $('chatToggle').title = tr('chat.open')
  $('chatToggle').setAttribute('aria-expanded', String(chat.open))
  $('chatPanel').hidden = !chat.open
  const chatInput = $('chatInput')
  chatInput.disabled = disabled
  chatInput.maxLength = MAX_CHAT_CHARS
  chatInput.placeholder = tr('chat.placeholder')
  chatInput.setAttribute('aria-label', tr('chat.inputLabel'))
  $('chatSend').disabled = disabled
  $('chatSend').setAttribute('aria-label', tr('chat.send'))
  $('chatSend').title = tr('chat.send')
  const badge = $('chatBadge')
  const unread = chat.open
    ? chat.unread.world + chat.unread.device - chat.unread[chat.tab]
    : chat.unread.world + chat.unread.device
  badge.hidden = unread === 0
  badge.textContent = unread > 99 ? '99+' : String(unread)
  badge.setAttribute('aria-label', tr('chat.unread', { count: unread }))
  if (!chat.open) return
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40
  log.textContent = ''
  const lines = chat.messages || []
  const note = (text) => {
    const li = document.createElement('li')
    li.className = 'chat-empty'
    li.textContent = text
    log.append(li)
  }
  if (st.noticeKey) note(tr(st.noticeKey))
  if (!lines.length && st.available) note(tr('chat.empty'))
  for (const entry of lines) {
    const li = document.createElement('li')
    if (entry.own) li.className = 'own'
    const name = document.createElement('b')
    name.textContent = runtime.selectors.selectChatLabel(state, entry)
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

async function submitChat() {
  const inputEl = $('chatInput')
  const res = await runtime.commands.sendChat(inputEl.value)
  if (res.clearInput) inputEl.value = ''
  renderChat(S())
}

function initChat() {
  $('chatIcon').innerHTML = icon('Chat')
  $('chatSend').innerHTML = icon('send')
  $('chatToggle').onclick = () => {
    const open = !S().chat.open
    runtime.commands.setChatOpen(open)
    if (open) {
      const inputEl = $('chatInput')
      if (!inputEl.disabled) inputEl.focus()
      else $('chatToggle').focus()
    }
  }
  $('chatClose').onclick = () => {
    runtime.commands.setChatOpen(false)
    $('chatToggle').focus()
  }
  $('chatForm').onsubmit = (e) => {
    e.preventDefault()
    submitChat()
  }
  $('chatTabWorld').onclick = () => runtime.commands.setChatTab('world')
  $('chatTabDevice').onclick = () => runtime.commands.setChatTab('device')
  $('chatTabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = S().chat.tab === 'world' ? 'device' : 'world'
    runtime.commands.setChatTab(next)
    $(next === 'world' ? 'chatTabWorld' : 'chatTabDevice').focus()
  })
  $('chatInput').onfocus = () => runtime.commands.stopMovement()
  $('chatInput').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    $('chatInput').blur()
  })
  $('chatLog').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-chat-act]')
    if (!b) return
    runtime.commands.reportFromChat(b.dataset.chatAct, b.dataset.chatId)
  })
  renderChat(S())
}

// ---- panel sections --------------------------------------------------------
function renderPanel(state) {
  if (!state.view) return
  captureFormDrafts()
  const page = $('page')
  const scroll = page.scrollTop
  const game = state.view.game
  const world = runtime.selectors.selectWorld(state)
  const me = runtime.selectors.selectMe(state)
  const pk = state.session.pk
  const realm = state.realm
  const book = state.book
  const tab = state.activePanel
  const prefs = runtime.selectors.prefsFor(state)
  const renderer = runtime.getRenderer()
  const info = renderer?.info() || state.rendererInfo || {
    target: [0, 0],
    pos: [0, 8],
    resource: 0,
    height: 0,
    distance: 999,
    peers: [],
    travelers: [],
    dir: 0,
    yaw: 0,
  }
  const t = info.target,
    pos = info.pos,
    r = info.resource,
    y = info.height,
    peers = info.peers
  const b = world.buildings[t],
    membership = me.memberships?.[realm],
    home = me.homes?.[realm]
  const plainItem = (k) => runtime.selectors.selectPlainItem(state, k)
  const item = (k) => esc(plainItem(k))
  const who = (k) => esc(runtime.selectors.selectWho(state, k))
  const amount = (k, n) => n + ' × ' + item(k)
  const have = (k) => runtime.selectors.selectHave(state, k)
  const marker = () => home
  const worldName = (id) => esc(runtime.selectors.selectWorldName(state, id))
  const prices = (cost) =>
    cost.map(([k, n]) => item(k) + ' ' + have(k) + '/' + n).join(' · ')
  panelCommands = []
  const jump = (key, label = key) => button(label, () => runtime.commands.openPanel(key), 'alt')
  const realmList = Object.entries(game.realms)
    .filter(([id]) => id !== realm)
    .map(([id, w]) => [id, w.name + ' · ' + id.slice(0, 5)])
  const invItems = [
    'wood',
    'stone',
    'fiber',
    'grain',
    'seed',
    'crystal',
    ...Object.keys(book?.craft || {}),
    ...Object.keys(game.designs || {}),
  ]
  const items = invItems.map((k) => [k, plainItem(k)])
  let out = ''
  const renderEpochToken = runtime.commands.selectionToken(t, 'tile')
  switch (tab) {
    case 'Traveler': {
      const staged = state.adapter.stagedRestore
      const temporary = state.session.temporary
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
            const file = await runtime.commands.backupTraveler($('passphrase').value)
            if (!file.ok) return
            if ($('passphrase')) $('passphrase').value = ''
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
        (temporary
          ? '<p><small>' + esc(runtime.selectors.selectBackupReminder(state)) + '</small></p>'
          : '') +
        (staged
          ? h(tr('traveler.stagedTitle')) +
            row(tr('traveler.stagedNew'), esc(staged.newPk)) +
            row(tr('traveler.stagedCurrent'), esc(staged.currentPk)) +
            row(tr('traveler.stagedClaims'), esc(String(staged.outstandingClaims?.length ?? 0))) +
            buttons(
              button(tr('traveler.stagedConfirm'), async () => {
                await runtime.commands.confirmRestore()
              }),
              button(
                tr('traveler.stagedCancel'),
                () => {
                  runtime.commands.cancelRestore()
                },
                'alt',
              ),
            )
          : '') +
        consentBlock(state)
      break
    }
    case 'Profile': {
      const q = renderer?.getQuality() || state.quality || { level: 0, name: 'auto', manual: false }
      const stats = renderer?.stats() || state.rendererStats || {}
      const keyRows = Object.entries(state.keymap.bindings)
        .map(([action, codes]) =>
          row(
            action.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
            esc((codes || []).join(' / ')),
            button(
              'Rebind',
              () => {
                runtime.commands.beginRebind(action)
              },
              'alt',
            ),
          ),
        )
        .join('')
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
            return runtime.commands.doAction({ Name: val('nick') })
          }),
        ) +
        '<p><small>Other travelers see this name on the map. Public player ID · ' +
        esc(pk) +
        '</small></p>' +
        h('Settings') +
        row('Sound', 'Chimes when actions succeed.', '') +
        buttons(
          button(state.sound ? 'Turn sound off' : 'Turn sound on', () => {
            runtime.commands.toggleSound()
            runtime.commands.refreshPanel()
          }),
          jump('Traveler', 'Save or restore traveler'),
          jump('Guide', 'Field guide'),
        ) +
        h('Controls') +
        row('Movement', 'WASD / arrow keys, Shift to run, Space to jump, remappable keys.', '') +
        keyRows +
        buttons(
          button(
            'Reset keys',
            () => {
              runtime.commands.resetKeymap()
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
              runtime.commands.cycleQuality()
            },
            'alt',
          ),
        ) +
        row(
          'Reduced motion',
          state.reducedMotion ? 'On' : 'Off',
          button(
            state.reducedMotion ? 'Turn off' : 'Turn on',
            () => {
              runtime.commands.toggleReducedMotion()
            },
            'alt',
          ),
        ) +
        consentBlock(state) +
        row(
          'Rendering stats',
          'Chunks ' +
            (stats.chunks?.chunks ?? 0) +
            ' · meshes ' +
            (stats.chunks?.meshCount ?? 0) +
            ' · quality ' +
            (stats.quality?.name || 'auto') +
            (stats.frame?.p95 != null ? ' · p95 ' + Number(stats.frame.p95).toFixed(1) + ' ms' : '') +
            ' · reduced motion ' +
            (stats.reducedMotion ? 'on' : 'off'),
        ) +
        localeSelect('locale', state) +
        syncSection(state) +
        h('Play from the beginning') +
        buttons(button(tr('journey.title'), () => runtime.commands.openStart(), 'alt')) +
        safetySection(state)
      break
    }
    case 'Pack': {
      const inv = runtime.selectors.selectInventory(state)
      const rows = inv.rows
        .map((entryItem) => {
          const desc = runtime.selectors.ITEM_DESCRIPTIONS[entryItem.item] || ''
          const countText = entryItem.differs
            ? esc(tr('state.predicted')) +
              ' ' +
              entryItem.predicted +
              ' · ' +
              esc(tr('state.confirmed')) +
              ' ' +
              entryItem.confirmed
            : String(entryItem.predicted)
          return row(esc(item(entryItem.item)), desc, countText)
        })
        .join('')
      const parked = inv.hasParked
        ? inv.parkedRows
            .map((p) => row(esc(item(p.item)), tr('economy.parkedNotice'), String(p.count)))
            .join('')
        : '<p><small>' + esc(tr('economy.parkedNone')) + '</small></p>'
      const nearby = runtime.selectors.selectPeerRows(state)
      out =
        buttons(jump('Traveler', 'Save or restore traveler')) +
        consentBlock(state) +
        h(tr('economy.inventory')) +
        (inv.showPredicted ? '<p><small>' + esc(tr('economy.predictedHint')) + '</small></p>' : '') +
        (rows || '<p>Your pack is empty. Select a nearby tree or rock and press E.</p>') +
        '<p><small>' +
        esc(tr('economy.tools')) +
        ': ' +
        runtime.selectors
          .toolSummaries()
          .map((tool) => esc(tool.item) + ' +' + (tool.bonus?.bonus ?? 0))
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
        row(tr('economy.availableActions'), esc(lastPrompt || runtime.selectors.selectPrompt(state).label)) +
        row(tr('economy.phase'), esc(state.session.mode)) +
        syncSection(state) +
        h('Your traveler') +
        row(who(pk), 'Public player ID · ' + pk.slice(0, 10)) +
        buttons(jump('Profile', 'Settings and profile')) +
        h('Nearby travelers') +
        (nearby
          .map(
            (peer) =>
              row(
                esc(peer.label),
                peer.pk.slice(0, 10),
                '<button class="alt" data-mute="' +
                  esc(peer.pk) +
                  '">' +
                  esc(tr('safety.mute')) +
                  '</button>' +
                  '<button class="alt" data-block="' +
                  esc(peer.pk) +
                  '">' +
                  esc(tr('safety.block')) +
                  '</button>',
              ),
          )
          .join('') || '<p>No other travelers in sight.</p>')
      break
    }
    case 'Craft':
      out =
        h('Field recipes') +
        '<p>Each ingredient shows what you have and what you need. Tools work automatically.</p>'
      for (const [k, cost] of Object.entries(book?.craft || {}))
        out += row(
          item(k) + (k === 'plank' ? ' × 2' : ''),
          prices(cost) + '<br>' + (runtime.selectors.ITEM_DESCRIPTIONS[k] || ''),
          button('Craft', () => runtime.commands.doAction({ Craft: k })),
        )
      out += h('Community designs') + buttons(jump('Workshop', 'Create a recipe'))
      for (const [k, d] of Object.entries(game.designs || {}))
        out += row(
          item(k),
          prices([[d.material, d.amount]]) + ' · ' + styles[d.style] + ' by ' + who(d.by),
          button('Craft', () => runtime.commands.doAction({ Craft: k })),
        )
      break
    case 'Build':
      out =
        h('Selected tile · ' + t.join(', ')) +
        '<p>Tap the terrain to change your selection. Build within two tiles.</p>'
      if (b) {
        out += row(
          item(b.kind),
          who(b.by) + (b.kind === 'portal' ? ' → ' + worldName(b.label) : ' ' + esc(b.label)),
        )
        if (['grove', 'farm', 'portal'].includes(b.kind) && (b.by === pk || b.kind === 'portal'))
          out += buttons(button(runtime.selectors.selectPrompt(state).label, () => runtime.commands.interact()))
        if (b.by === pk && b.kind !== 'hall')
          out += button(
            'Dismantle without refund',
            async () => {
              await runtime.commands.remove(t, { selectionToken: renderEpochToken })
            },
            'alt',
          )
      } else if (r)
        out += buttons(
          button('Gather ' + resources[r], async () => {
            await runtime.commands.gather(t, { check: true, selectionToken: renderEpochToken })
          }),
        )
      else {
        for (const [k, cost] of Object.entries(book?.build || {})) {
          if (y <= 0 && k !== 'bridge') continue
          if (k === 'hall') out += h('Establish a village') + input('Village name', 'town', 'Pine Harbor')
          if (k === 'portal')
            out += h('Connect worlds') + select('Destination', 'destination', realmList)
          out += row(
            item(k),
            prices(cost) + '<br>' + (runtime.selectors.ITEM_DESCRIPTIONS[k] || ''),
            button('Build', async () => {
              await runtime.commands.build(
                t,
                k,
                k === 'portal' ? val('destination') : k === 'hall' ? val('town') : '',
                { selectionToken: renderEpochToken },
              )
            }),
          )
        }
        for (const [k, d] of Object.entries(game.designs || {}))
          if (have(k))
            out += row(
              item(k),
              styles[d.style] + ' · ' + have(k) + ' owned',
              button('Place', async () => {
                await runtime.commands.placeDesign(t, k, { selectionToken: renderEpochToken })
              }),
            )
      }
      out +=
        h('Leave a field note') +
        input('Visible to visitors', 'message', 'Follow the river north', 80, world.notes?.[t]?.[1] || '') +
        button('Post note', async () => {
          await runtime.commands.postNote(t, val('message'), { selectionToken: renderEpochToken })
        }) +
        '<p><small>' +
        esc(tr('economy.actionCost')) +
        '</small></p>'
      break
    case 'Village': {
      const halls = Object.values(world.buildings).filter((building) => building.kind === 'hall')
      out =
        h('Land and membership') +
        (world.commons
          ? '<p>All land in this realm is common ground.</p>'
          : '<p>A hall reserves a 9 × 9 area. Its founder can create a nation and open the land to visitors. Anyone can join one nation here.</p>') +
        buttons(jump('Build', 'Build a hall'))
      for (const v of halls) {
        const n = world.nations?.[v.by],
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
            runtime.commands.walkTo(v.x, v.z)
          }),
        )
        if (n) {
          out +=
            '<small>' +
            (membership === v.by ? 'Your nation · ' : '') +
            (n.closed ? 'Member land' : 'Open land') +
            ' · ' +
            Object.values(game.players).filter((p) => p?.memberships?.[realm] === v.by).length +
            ' members</small>'
          if (mine)
            out += buttons(
              button(n.closed ? 'Open land' : 'Reserve for members', () => runtime.commands.setLaw(n.closed)),
            )
          else if (!membership)
            out += buttons(button('Join nation', () => runtime.commands.joinNation(v.by)))
          else if (membership === v.by)
            out += buttons(button('Leave nation', () => runtime.commands.leaveNation()))
        } else if (mine)
          out +=
            input('Name your nation', 'nation', 'The Isles') +
            button('Found nation', () => runtime.commands.foundNation(val('nation')))
      }
      break
    }
    case 'Market': {
      const listingView = runtime.selectors.selectMarket(state)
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
          runtime.commands.postListing({
            give: val('give'),
            n: count('n'),
            want: val('want'),
            count: count('count'),
            title: val('quest'),
          }),
        ) +
        '<p><small>' +
        esc(tr('economy.v2Note')) +
        '</small></p>' +
        h('Open listings')
      const rows = listingView.listings
        .map((listing) => {
          const trade = listingView.trades[listing.id]
          const stateBuy = listingView.postings[listing.id]
          const selected = listingView.selected === listing.id ? ' · selected' : ''
          if (listing.hidden) {
            return row(
              esc(tr('economy.hiddenListing', { ref: listing.settlementRef.slice(0, 8) })),
              esc(tr('economy.orderHidden')) + selected,
              trade?.by === pk
                ? button('Cancel', () => runtime.commands.cancelListing(listing.id), 'alt')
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
              ? button('Cancel', () => runtime.commands.cancelListing(listing.id), 'alt')
              : stateBuy?.buy.enabled
                ? button('Accept', () => runtime.commands.buyListing(listing.id))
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
        travelerHtml(state) +
        '</div>' +
        h('Home · ' + (home ? home.join(', ') : 'Unmarked')) +
        buttons(
          button('Mark current spot', () => runtime.commands.markHome()),
          home
            ? button(
                'Recall home',
                () => {
                  runtime.commands.recallHome()
                },
                'alt',
              )
            : '',
        ) +
        h('Landmarks')
      for (const v of Object.values(world.buildings).filter((building) =>
        ['hall', 'portal', 'hut', 'beacon'].includes(building.kind),
      ))
        out += row(
          item(v.kind) + ' · ' + (v.kind === 'portal' ? worldName(v.label) : esc(v.label)),
          who(v.by) + ' at ' + v.x + ', ' + v.z,
          button('Walk', () => {
            runtime.commands.walkTo(v.x, v.z)
          }),
        )
      const encounterState = runtime.selectors.selectEncounters(state)
      if (encounterState.registry) {
        out +=
          h(tr('map.encounters')) +
          '<p><small>' +
          esc(tr('map.previewNote')) +
          '</small></p>'
        const npcs = runtime.selectors.selectEncountersNpcs(state)
        out += npcs
          .map((npc) =>
            row(
              npc.hidden ? esc(tr('safety.placeholder')) : esc(npc.name),
              npc.hidden ? esc(npc.settlementRef) : tr('map.npcRole', { role: npc.role }),
            ),
          )
          .join('')
        if (encounterState.activeId) {
          const v = encounterState.view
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
              out += row(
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
                  () => runtime.commands.chooseEncounter('retreat'),
                  'alt',
                )
                continue
              }
              if (ctrl.disabled)
                out += disabledButton(
                  esc(tr('map.action.' + ctrl.action)) + ' (' + esc(ctrl.disabledReason || '') + ')',
                )
              else
                out += button(
                  '<kbd>' + esc(ctrl.keyHint) + '</kbd> ' + esc(tr('map.action.' + ctrl.action)),
                  () => runtime.commands.chooseEncounter(ctrl.action),
                )
            }
            out += '</div>'
            if (v.phase === 'collect')
              out += buttons(button(tr('map.resolve'), () => runtime.commands.resolveEncounter()))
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
                  buttons(button(tr('map.retry'), () => runtime.commands.retryEncounter()))
              if (v.claimable?.length)
                out += '<p><small>' + esc(tr('map.rewardNote')) + '</small></p>'
              out += buttons(
                button(
                  tr('map.finished', { phase: v.phase }),
                  () => runtime.commands.closeEncounter(),
                  'alt',
                ),
              )
            }
            const journal = encounterState.journal
            if (journal)
              out += row(
                journal.hidden ? esc(tr('safety.placeholder')) : esc(journal.title),
                journal.hidden ? esc(journal.settlementRef) : esc(journal.text || ''),
              )
          }
        } else {
          const list = encounterState.list
          if (!list.length) out += '<p>' + esc(tr('map.noEncounters')) + '</p>'
          for (const enc of list) {
            out += row(
              esc(enc.name),
              'Difficulty ' + esc(enc.difficulty) + ' · ' + esc(enc.storyId),
              button(tr('map.start'), () => runtime.commands.startEncounter(enc.id)) +
                button(tr('map.peaceful'), () => runtime.commands.startEncounter(enc.id, { peaceful: true }), 'alt'),
            )
          }
        }
      }
      break
    }
    case 'Worlds': {
      const pendingImport = state.adapter.pendingImport
      const preview = pendingImport?.preview
      out =
        h('Atlas · ' + state.session.mode) +
        '<small>World contract · ' +
        esc(state.session.key) +
        '</small><p>' +
        (state.session.shared
          ? 'This shared session publishes signed actions and approximate positions to your Freenet node.'
          : 'Solo save on this device. To play multiplayer, host a local node with bash play-freenet.sh, then open the URL it prints in two browser profiles.') +
        '</p>' +
        buttons(jump('Workshop', 'Create a world'), jump('Build', 'Build a portal')) +
        (realm !== 'haven' ? buttons(button('Return to Haven', () => runtime.commands.doAction('Return'))) : '') +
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
      for (const [id, w] of Object.entries(game.realms))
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
          button(tr('worlds.mapExport'), () => runtime.commands.exportMap()),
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
              await runtime.commands.confirmImport()
            }),
            button(
              tr('worlds.cancel'),
              () => {
                runtime.commands.cancelImport()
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
          button(tr('worlds.exportArchive'), () => runtime.commands.exportArchive()),
          button(tr('worlds.restoreTraveler'), () => runtime.commands.openPanel('Traveler'), 'alt'),
        ) +
        syncSection(state)
      break
    }
    case 'Workshop':
      out =
        h('Create a world') +
        '<p>Set a new seed and rules. Build a portal to visit it.</p>' +
        input('World name', 'newrealm', 'Cloud Harbor', 28) +
        num('Seed', 'seed', Math.floor(Math.random() * 1000000), 0, 4294967295) +
        pair(num('Yield multiplier', 'yield', 1, 1, 4), num('Waterings', 'grow', 2, 1, 6)) +
        select('Land rules', 'land', [
          ['town', 'Allow village claims'],
          ['open', 'Common land only'],
        ]) +
        button('Create world', async () => {
          await runtime.commands.createRealm({
            name: val('newrealm'),
            seed: count('seed'),
            yieldRate: count('yield'),
            grow: count('grow'),
            open: val('land') === 'open',
          })
        }) +
        h('Invent a placeable item') +
        input('Recipe name', 'recipe', 'Lighthouse crystal', 22) +
        select('Shape', 'shape', styles.map((s, i) => [i, s])) +
        pair(
          select(
            'Ingredient',
            'ingredient',
            ['wood', 'stone', 'crystal', 'grain', 'cloth', 'bread', 'plank', 'fiber'].map((k) => [k, title(k)]),
          ),
          num('Cost', 'price', 2, 1, 24),
        ) +
        button('Publish recipe', () =>
          runtime.commands.publishDesign({
            name: val('recipe'),
            shape: +val('shape'),
            ingredient: val('ingredient'),
            cost: count('price'),
          }),
        ) +
        buttons(jump('Craft'), jump('Worlds'))
      break
    case 'Journal': {
      out =
        h('Chronicle · ' + game.history.length + ' actions') +
        buttons(jump('Guide'), jump('Workshop'))
      if (state.encounter.journal) {
        const journal = state.encounter.journal
        out +=
          h(tr('map.localPreview')) +
          row(
            journal.hidden ? esc(tr('safety.placeholder')) : esc(journal.title),
            journal.hidden ? esc(journal.settlementRef) : esc(journal.text || ''),
          )
      }
      out +=
        runtime.selectors
          .selectJournalRows(state)
          .map((jr) => {
            const focus = journalFocusId === jr.id ? ' style="background:#ffe9bd88"' : ''
            return (
              '<div class="row" data-journal-id="' +
              esc(jr.id) +
              '"' +
              focus +
              '><div><b>' +
              (jr.hidden ? esc(tr('safety.placeholder')) : who(jr.by) + ' ' + esc(jr.label)) +
              '</b><small>' +
              worldName(jr.world) +
              ' · ' +
              esc(jr.id.slice(0, 6)) +
              '</small></div></div>'
            )
          })
          .join('') || '<p>Your first move will start the chronicle.</p>'
      if (Object.entries(state.view.rejected).length)
        out +=
          h('Conflicts and invalid actions') +
          Object.entries(state.view.rejected)
            .map(([id, why]) => row(esc(why), esc(id.slice(0, 12))))
            .join('')
      const prog = runtime.selectors.selectProgression(state)
      out +=
        h(tr('progression.title')) +
        '<p><small>' +
        esc(tr('progression.previewNote')) +
        '</small></p>' +
        row(
          tr('progression.level', { level: prog.level.level }),
          prog.level.max
            ? tr('progression.maxLevel', { level: prog.level.level })
            : tr('progression.xp', { xp: prog.level.xp, next: prog.level.nextThreshold }) +
                ' · ' +
                tr('progression.nextLevel', { n: prog.level.toNext, level: prog.level.level + 1 }),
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
        prog.paths.map((p) => row(esc(tr(p.titleKey)), '')).join('') +
        h(tr('progression.firstSteps')) +
        runtime.selectors
          .firstSessionSteps(prog)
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
          '<span class="badge' + (quest.complete ? '' : ' warn') + '">' + esc(stateLabel) + '</span>',
        )
      }
      out +=
        h(tr('progression.season', { id: prog.seasonId })) +
        row(
          tr('progression.objectives', { done: prog.objectivesDone, required: prog.objectivesRequired }),
          prog.objectives
            .map((o) => (o.done ? '✓ ' : '○ ') + esc(tr('progression.objective.' + o.id)))
            .join(' · '),
        ) +
        h(tr('progression.community'))
      for (const project of prog.projects) {
        out += row(
          esc(project.title),
          esc(project.summary) + ' · ' + esc(tr('progression.memorial', { count: project.memorialCount })),
        )
        for (const stage of project.stages) {
          out += row(
            tr('progression.stage', { id: stage.id }),
            stage.targets
              .map(
                (target) =>
                  esc(tr('progression.required', { amount: target.amount, asset: target.asset })) +
                  ' · ' +
                  esc(tr('progression.remaining', { amount: target.remaining, asset: target.asset })),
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
      const goal = state.goal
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
                    ? tr('goals.stepNeedsWood', { have: me.bag?.wood || 0, need: 2 })
                    : s.code === 'craft_planks'
                      ? tr('goals.stepNeedsPlanks', { have: me.bag?.plank || 0, need: 2 })
                      : tr('goals.stepNeedsStone', { have: me.bag?.stone || 0, need: 2 }),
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
                runtime.selectors.NEXT_GOALS.map((g) => {
                  const active = state.goalState.nextGoal === g.code
                  return row(
                    (active ? '✓ ' : '') + esc(tr(g.titleKey)),
                    esc(tr(g.hintKey)),
                    button(
                      active ? tr('goals.active') : tr('goals.choose'),
                      () => runtime.commands.chooseGoal(g.code),
                      active ? 'alt' : '',
                    ),
                  )
                }).join('')
              : '') +
            buttons(
              button(
                state.taskDismissed ? tr('goals.show') : tr('goals.dismiss'),
                () => runtime.commands.toggleTaskDismissed(),
                'alt',
              ),
            )
          : '') +
        h('Travel') +
        '<p>WASD to walk, Shift to run, Space to jump. Tap a tile to select it or walk closer. Drag to orbit, scroll to zoom. Press E to interact. Use 1–8 for menus and Esc to close.</p>' +
        buttons(
          button('Zoom in', () => runtime.commands.zoom(-1)),
          button('Zoom out', () => runtime.commands.zoom(1)),
          button('Hide tip', () => runtime.commands.hideTip()),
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
  page.innerHTML = out
  restoreFormDrafts()
  page.scrollTop = scroll
  if (tab === 'Traveler')
    $('restore').onchange = async (e) => {
      const f = e.target.files[0]
      if (!f || f.size > 4096) {
        runtime.notice(
          runtime.errText(Object.assign(Error('Select a valid traveler file'), { code: 'TRAVELER_TOO_LARGE' })),
        )
        return
      }
      await runtime.commands.restoreFromFile(await f.text(), $('passphrase').value)
    }
  if (tab === 'Profile') {
    const loc = $('locale')
    if (loc) loc.onchange = (e) => runtime.commands.setLocale(e.target.value)
    const cat = $('reportCategory')
    if (cat)
      cat.onchange = () => {
        runtime.commands.refreshPanel()
      }
  }
  if (tab === 'Map') {
    runtime.commands.drawMap($('big'), true)
    $('big').onclick = (e) => {
      const a = e.target.getBoundingClientRect()
      runtime.commands.walkTo(
        ((e.clientX - a.left) / a.width) * 145 - 72.5,
        ((e.clientY - a.top) / a.height) * 145 - 72.5,
      )
    }
    $('big').onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        const latest = runtime.getRenderer()?.info() || S().rendererInfo
        if (latest) runtime.commands.walkTo(latest.target[0], latest.target[1])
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
        await runtime.commands.stageImport(await f.text())
      } catch (err) {
        runtime.notice(runtime.errText(err))
      }
    }
}

function consentBlock(state) {
  const consent = runtime.selectors.selectConsent(state)
  if (!consent) return ''
  return (
    h(tr('safety.consentTitle')) +
    '<p>' +
    esc(consent.body) +
    '</p>' +
    '<p><small>' +
    esc(consent.current) +
    '</small></p>' +
    buttons(button(tr('safety.consentConfirm'), () => runtime.commands.confirmConsent()))
  )
}

function syncSection(state) {
  const sync = runtime.selectors.selectSync(state)
  let out =
    h(tr('sync.title')) +
    row(
      tr('sync.mode'),
      state.profileKind +
        ' · ' +
        (state.session.shared ? 'shared atlas' : 'solo') +
        ' · ' +
        state.session.key.slice(0, 10),
    ) +
    row(
      tr('sync.saveState'),
      state.session.temporary ? tr('state.temporary') : tr('state.durable'),
      state.session.temporary ? button(tr('sync.backup'), () => runtime.commands.openPanel('Traveler')) : '',
    ) +
    row(
      tr('sync.outbox'),
      sync.pending ? tr('state.pendingSync', { n: sync.pending }) : tr('sync.none'),
      state.session.shared
        ? button(
            tr('sync.reconcile'),
            () => {
              runtime.commands.reconcile()
            },
            'alt',
          )
        : '',
    )
  if (sync.failures.length)
    out += row(
      tr('sync.failures'),
      sync.failures
        .slice(0, 12)
        .map((f) => esc(f.code || f.lastError || f.state || f.id))
        .join(' · '),
    )
  if (sync.presence.available && state.session.shared) {
    out +=
      row(
        tr('sync.presence'),
        sync.presence.enabled ? tr('sync.presenceOn') : tr('sync.presenceOff'),
        button(
          sync.presence.enabled ? tr('sync.presenceOptOut') : tr('sync.presenceOptIn'),
          () => runtime.commands.togglePresence(),
          'alt',
        ),
      ) +
      '<p><small>' +
      esc(tr('sync.presenceDisclosure')) +
      '</small></p>'
  }
  return out
}

function safetySection(state) {
  const safety = runtime.selectors.selectSafety(state)
  const muted = safety.muted
  const blocked = safety.blocked
  const categories = safety.categories
  const currentCategory = val('reportCategory') || categories[0]
  const reasons = runtime.selectors.reasonCodesFor(currentCategory)
  const reportDraft = state.reportDraft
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
    input(tr('safety.reportSubject'), 'reportSubject', tr('safety.reportSubjectPlaceholder'), 128) +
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
        runtime.commands.createReport({
          category: val('reportCategory'),
          reasonCode: val('reportReason'),
          subjectId: val('reportSubject'),
          details: val('reportDetails'),
        })
      }),
      reportDraft
        ? button(
            tr('safety.reportExport'),
            () => runtime.commands.exportReport(),
            'alt',
          )
        : disabledButton(tr('safety.reportExport'), 'alt'),
    ) +
    '<p><small>' +
    esc(reportDraft ? JSON.stringify(reportDraft) : tr('safety.reportNone')) +
    '</small></p>'
  return out
}

// ---- panel chrome / mount --------------------------------------------------
function syncPanelChrome(state, prev) {
  const panel = $('panel')
  if (!panel) return
  const open = !!state.activePanel
  panel.hidden = !open
  if (open && state.activePanel !== (prev?.activePanel ?? '')) {
    $('heading').textContent = state.activePanel
    $('page').scrollTop = 0
  }
  document.querySelectorAll('#bar button').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === state.activePanel)
  })
}

function applyState(state, prev) {
  syncToast(state, prev)
  syncAnnouncement(state, prev)
  syncPassport(state, prev)
  syncSoundIcon(state, prev)
  syncHud(state)
  if (
    !prev ||
    prev.corrections !== state.corrections ||
    prev.correctionDismissed !== state.correctionDismissed
  )
    renderCorrection(state)
  if (
    !prev ||
    prev.startOpen !== state.startOpen ||
    prev.locale !== state.locale ||
    prev.profileKind !== state.profileKind ||
    prev.session.shared !== state.session.shared ||
    prev.session.temporary !== state.session.temporary ||
    prev.session.presenceEnabled !== state.session.presenceEnabled ||
    prev.session.key !== state.session.key
  )
    renderStart(state)
  if (!prev || prev.chat !== state.chat) renderChat(state)
  syncPanelChrome(state, prev)
  if (
    state.activePanel &&
    (!prev || state.activePanel !== prev.activePanel || state.renderEpoch !== prev.renderEpoch)
  )
    renderPanel(state)
}

function askName() {
  const state = S()
  const me = runtime.selectors.selectMe(state)
  if (me.name && me.name !== 'Scout ' + state.session.pk.slice(0, 5)) return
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
      await runtime.commands.setName(name)
      done()
    } catch (err) {
      runtime.notice(runtime.errText(err))
    }
  }
  $('welcomeSkip').onclick = done
}

function wireDocument() {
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
  $('close').onclick = () => runtime.commands.closePanel()
  $('toast').onclick = () => {
    clearTimeout(toastTimer)
    $('toast').textContent = ''
  }
  $('sound').innerHTML = icon('mute')
  $('sound').onclick = () => runtime.commands.toggleSound()
  $('profile').innerHTML = icon('Profile')
  $('act').onclick = () => {
    void runtime.commands.interact()
  }
  initChat()
  document.addEventListener('click', (e) => {
    const startBtn = e.target.closest('[data-start]')
    if (startBtn) {
      const action = startBtn.dataset.start
      if (action === 'solo' || action === 'shared' || action === 'restore' || action === 'reed') {
        void runtime.commands.chooseStart(action)
      }
      return
    }
    const b = e.target.closest('button')
    if (!b) return
    if (b.dataset.mute) {
      runtime.commands.mute(b.dataset.mute)
      return
    }
    if (b.dataset.unmute) {
      runtime.commands.unmute(b.dataset.unmute)
      return
    }
    if (b.dataset.block) {
      runtime.commands.block(b.dataset.block)
      return
    }
    if (b.dataset.unblock) {
      runtime.commands.unblock(b.dataset.unblock)
      return
    }
    if (b.dataset.tab) runtime.commands.togglePanel(b.dataset.tab)
    if (b.dataset.peer) {
      runtime.commands.walkToPeer(b.dataset.peer)
      return
    }
    if (b.dataset.do !== undefined) {
      try {
        Promise.resolve(panelCommands[b.dataset.do]()).catch((err) =>
          runtime.notice(runtime.errText(err)),
        )
      } catch (err) {
        runtime.notice(runtime.errText(err))
      }
    }
  })
  $('game').addEventListener('pointerdown', () => {
    if (S().activePanel) runtime.commands.closePanel()
  })
  window.addEventListener('keydown', (e) => {
    const target = e.target
    const editable = !!(target && target.matches && target.matches('input,select,textarea'))
    const onCanvas = target === document.body || target?.id === 'game'
    const res = runtime.commands.handleKeyDown({
      key: e.key,
      code: e.code,
      repeat: e.repeat,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      metaKey: e.metaKey,
      defaultPrevented: e.defaultPrevented,
      editable,
      onCanvas,
    })
    if (res.preventDefault) e.preventDefault()
    if (res.focusChat) {
      const inputEl = $('chatInput')
      if (inputEl && !inputEl.disabled) inputEl.focus()
      else $('chatToggle')?.focus()
    }
  })
  const stick = $('stick'),
    move = (e) => {
      if (!stick.hasPointerCapture(e.pointerId)) return
      const a = stick.getBoundingClientRect(),
        x = e.clientX - a.left - a.width / 2,
        z = e.clientY - a.top - a.height / 2,
        r = Math.max(a.width * 0.33, Math.hypot(x, z))
      runtime.commands.setStick(x / r, z / r)
      stick.firstChild.style.transform = 'translate(' + (x / r) * 24 + 'px,' + (z / r) * 24 + 'px)'
    }
  stick.onpointerdown = (e) => {
    stick.setPointerCapture(e.pointerId)
    move(e)
  }
  stick.onpointermove = move
  stick.onlostpointercapture = () => {
    runtime.commands.stopMovement()
    stick.firstChild.style.transform = ''
  }
}

export async function mountLegacyView() {
  runtime = createRuntime()
  runtime.attachRenderer($('game'))
  const initialState = S()
  syncPassport(initialState, null)
  syncSoundIcon(initialState, null)
  syncPanelChrome(initialState, null)
  wireDocument()
  renderCorrection(initialState)
  renderStart(initialState)
  let prevState = initialState
  runtime.store.subscribe((state) => {
    applyState(state, prevState)
    prevState = state
  })
  await runtime.start()
  $('boot').hidden = true
  $('hud').hidden = false
  askName()
}

export { bootError }

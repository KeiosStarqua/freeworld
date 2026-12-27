import { session } from './store.js'
import { createScene } from './scene.js'
import { tabs, icon } from './icons.js'
import { styles } from './art.js'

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
  taskDismissed = false
function notice(msg, hold = false) {
  $('toast').textContent = msg
  clearTimeout(toastTimer)
  if (!hold) toastTimer = setTimeout(() => ($('toast').textContent = ''), 3400)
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
const who = (pk) => esc(game.players[pk]?.name || 'Scout ' + pk.slice(0, 5))
const item = (k) =>
  esc(game.designs[k]?.name || title(k)) +
  (game.designs[k] ? ' · ' + k.slice(0, 4) : '')
const amount = (k, n) => n + ' × ' + item(k)
const have = (k) => me.bag[k] || 0
const marker = () => me.homes[realm]
function update(next) {
  const before = realm,
    oldTip = view?.tip,
    oldPeers = lastPeers,
    oldCount = game?.history.length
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
  let spawn
  if (!before)
    try {
      spawn = JSON.parse(
        localStorage.getItem('fw-pos-' + store.pk + '-' + realm),
      )
    } catch {}
  scene.set(view, realm, store.pk, spawn)
  lastPeers = Object.keys(view.visitors)
    .filter((k) => k !== store.pk && view.visitors[k][1] === realm)
    .sort()
    .join(',')
  if (before && before !== realm) {
    close()
    notice('Welcome to ' + world.name)
  }
  hud()
  if (
    tab &&
    (oldTip !== view.tip ||
      oldCount !== game.history.length ||
      (oldPeers !== lastPeers && ['Map', 'Pack'].includes(tab))) &&
    !document.activeElement?.matches('input,select')
  )
    render()
}
function check() {
  const { target, distance } = scene.info()
  if (distance > 2.22) throw Error('Move closer to this tile first')
  return target
}
async function doAction(a, exit = false) {
  try {
    const result = await store.act(a)
    chime()
    notice('You ' + result)
    if (exit) close()
    else if (tab) render()
  } catch (e) {
    notice(e.message)
  }
}
function prompt() {
  const { target: t, resource: r, height: h, distance: d } = scene.info()
  const b = world.buildings[t],
    k = b?.kind
  if (d > 2.22) return ['Walk closer', () => scene.go(...t)]
  if (k === 'portal')
    return ['Enter ' + worldName(b.label), () => doAction({ Travel: t })]
  if ((k === 'farm' || k === 'grove') && b.by === store.pk) {
    const ready = b.growth >= world.grow
    return [
      ready
        ? 'Harvest ' + k
        : 'Water ' + k + ' · ' + b.growth + '/' + world.grow,
      () => doAction({ [ready ? 'Reap' : 'Tend']: t }),
    ]
  }
  if (b) return ['Inspect ' + item(k), () => open('Build')]
  if (r)
    return [
      'Gather ' + resources[r].toLowerCase(),
      () => doAction({ Gather: t }),
    ]
  return [h <= 0 ? 'Build a bridge' : 'Build here', () => open('Build')]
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
    $('act').innerHTML = '<kbd>E</kbd>' + label
    lastPrompt = label
  }
  $('note').textContent = world.notes[target]?.[1] || ''
  const task =
    taskDismissed || marker()
      ? ''
      : have('wood') < 2 && have('plank') < 2
        ? 'Select a tree, then gather wood.'
        : have('plank') < 2
          ? 'Open Craft to turn wood into two planks.'
          : have('stone') < 2
            ? 'Select a gray rock and gather stone.'
            : 'Select open ground and build a hut.'
  const html = task ? '<b>First shelter</b>' + task : ''
  if ($('task').innerHTML !== html) $('task').innerHTML = html
  if (tab === 'Map') drawTravelers()
}
function travelerHtml() {
  const { travelers } = scene.info()
  return (
    travelers
      .map(([k, x, z]) =>
        row(
          who(k),
          Math.round(x) + ', ' + Math.round(z),
          '<button class="alt" data-peer="' + esc(k) + '">Walk</button>',
        ),
      )
      .join('') || '<p>No other travelers in this world right now.</p>'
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
const h = (t) => '<h2>' + t + '</h2>'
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
  label +
  '<input id="' +
  id +
  '" maxlength="' +
  max +
  '" placeholder="' +
  placeholder +
  '" value="' +
  esc(value) +
  '" autocomplete="off"></label>'
const pair = (a, b) => '<div class="pair">' + a + b + '</div>'
const num = (label, id, def, min = 1, max = 999) =>
  '<label>' +
  label +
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
  label +
  '<select id="' +
  id +
  '">' +
  options
    .map(([v, text]) => '<option value="' + esc(v) + '">' + text + '</option>')
    .join('') +
  '</select></label>'
const val = (id) => $(id).value.trim()
const count = (id) => {
  if (!$(id).checkValidity() || !val(id)) throw Error('Check the number range')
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
const jump = (key, label = key) => button(label, () => open(key), 'alt')
function render() {
  const scroll = $('page').scrollTop,
    pk = store.pk,
    { target: t, pos, resource: r, height: y, peers } = scene.info()
  const b = world.buildings[t],
    membership = me.memberships[realm],
    home = marker()
  const realmList = entries(game.realms)
    .filter(([id]) => id !== realm)
    .map(([id, w]) => [id, esc(w.name) + ' · ' + id.slice(0, 5)])
  const items = [
    'wood',
    'stone',
    'fiber',
    'grain',
    'seed',
    'crystal',
    ...Object.keys(book.craft),
    ...Object.keys(game.designs),
  ].map((k) => [k, item(k)])
  commands = []
  let out = ''
  switch (tab) {
    case 'Traveler':
      out =
        h('Private traveler file') +
        '<p>Your identity unlocks your inventory, land and buildings on a shared map. Keep the file and passphrase private.</p>' +
        '<p><small>Active player · ' +
        pk.slice(0, 14) +
        '</small></p>' +
        '<label>Long, unique passphrase<input type="password" autocomplete="off" id="passphrase" minlength="12" placeholder="At least 12 characters"></label>' +
        buttons(
          button('Save traveler', async () => {
            const file = await store.backup($('passphrase').value)
            saveFile(file, 'FreeWorld-' + pk.slice(0, 8) + '.traveler')
            $('passphrase').value = ''
            notice('Keep this file and your passphrase private.')
          }),
          button('Restore traveler', () => $('restore').click(), 'alt'),
        ) +
        '<input type="file" id="restore" hidden><p>To restore, enter the same passphrase and choose your traveler file. Restore the matching map separately if you play solo. A lost passphrase cannot be recovered.</p>'
      break
    case 'Profile':
      out =
        h('Your traveler') +
        input('Display name', 'nick', 'Scout', 20, me.name || '') +
        buttons(
          button('Save name', () => {
            if (!val('nick')) throw Error('Enter a name first')
            return doAction({ Name: val('nick') })
          }),
        ) +
        '<p><small>Other travelers see this name on the map. Public player ID · ' +
        pk +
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
        )
      break
    case 'Pack':
      out =
        buttons(jump('Traveler', 'Save or restore traveler')) +
        h('Your inventory') +
        (items
          .filter(([k]) => have(k))
          .map(([k, n]) => row(n, descriptions[k] || '', String(have(k))))
          .join('') ||
          '<p>Your pack is empty. Select a nearby tree or rock and press E.</p>') +
        buttons(jump('Craft'), jump('Market'), jump('Workshop')) +
        h('Your traveler') +
        row(who(pk), 'Public player ID · ' + pk.slice(0, 10)) +
        buttons(jump('Profile', 'Settings and profile')) +
        h('Nearby travelers') +
        (peers.map((k) => row(who(k), k.slice(0, 10))).join('') ||
          '<p>No other travelers in sight.</p>')
      break
    case 'Craft':
      out =
        h('Field recipes') +
        '<p>Each ingredient shows what you have and what you need. Tools work automatically.</p>'
      for (const [k, cost] of entries(book.craft))
        out += row(
          item(k) + (k === 'plank' ? ' × 2' : ''),
          prices(cost) + '<br>' + descriptions[k],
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
                doAction({ Remove: t })
            },
            'alt',
          )
      } else if (r)
        out += buttons(
          button('Gather ' + resources[r], () => {
            check()
            doAction({ Gather: t })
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
            prices(cost) + '<br>' + descriptions[k],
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
                doAction({ Build: [...t, k, ''] }, true)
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
          doAction({ Note: [...t, val('message')] }, true)
        })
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
            scene.go(v.x, v.z)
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
    case 'Market':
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
        h('Open listings')
      out +=
        entries(world.trades)
          .map(([id, o]) =>
            row(
              esc(o.title) || 'Trade by ' + who(o.by),
              'Deliver ' +
                amount(o.want, o.count) +
                ' · Get ' +
                amount(o.give, o.n),
              o.by === pk
                ? button('Cancel', () => doAction({ Cancel: id }), 'alt')
                : button('Accept', () => doAction({ Buy: id })),
            ),
          )
          .join('') || '<p>No open requests yet.</p>'
      break
    case 'Map':
      out =
        '<canvas id="big" width="580" height="580"></canvas><small>Tap to walk. Orange marks your home, purple marks portals and cyan marks other travelers. Gold outlines show village land.</small>' +
        h('Travelers here') +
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
                  scene.goHome()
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
            scene.go(v.x, v.z)
            close()
          }),
        )
      break
    case 'Worlds':
      out =
        h('Atlas · ' + store.mode) +
        '<small>World contract · ' +
        store.key +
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
        '<p>Build a portal, then select it and press E. Each world has its own terrain, laws and market. Your pack travels with you.</p>'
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
          button('Export map', download),
          button('Merge map', () => $('file').click(), 'alt'),
        ) +
        '<input type="file" id="file" accept=".json" hidden>'
      break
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
    case 'Journal':
      out =
        h('Chronicle · ' + game.history.length + ' actions') +
        buttons(jump('Guide'), jump('Workshop'))
      out +=
        game.history
          .slice()
          .reverse()
          .map(([id, by, w, label]) =>
            row(
              who(by) + ' ' + esc(label),
              worldName(w) + ' · ' + id.slice(0, 6),
            ),
          )
          .join('') || '<p>Your first move will start the chronicle.</p>'
      if (entries(view.rejected).length)
        out +=
          h('Conflicts and invalid actions') +
          entries(view.rejected)
            .map(([id, why]) => row(esc(why), id.slice(0, 12)))
            .join('')
      break
    case 'Guide':
      out =
        h('First shelter') +
        '<p>Gather the pine ahead and a gray stone to your right. Craft two planks. Select cleared ground and build a hut. The red flag marks home.</p>' +
        h('Travel') +
        '<p>WASD to walk, Shift to run, Space to jump. Tap a tile to select it or walk closer. Drag to orbit, scroll to zoom. Press E to interact. Use 1–8 for menus and Esc to close.</p>' +
        buttons(
          button('Zoom in', () => scene.zoom(-1)),
          button('Zoom out', () => scene.zoom(1)),
          button('Hide tip', () => {
            taskDismissed = true
            hud()
          }),
        ) +
        h('Start a community') +
        '<p>Find wild flax for cloth and seeds. Plant a farm, or build a hall and name a nation. Harvest violet crystals for portals. Leave notes on tiles for future travelers.</p>' +
        buttons(jump('Village'), jump('Workshop'), jump('Worlds')) +
        h('Saves') +
        '<p>Save a private traveler file from Pack before leaving. When storage is available, the browser remembers your identity. Public map exports exclude private keys.</p>'
  }
  $('page').innerHTML = out
  $('page').scrollTop = scroll
  if (tab === 'Traveler')
    $('restore').onchange = async (e) => {
      const f = e.target.files[0]
      if (!f || f.size > 4096) return notice('Select a valid traveler file')
      if (
        !confirm(
          'Switch player? Save your current traveler first to return to it later.',
        )
      )
        return
      try {
        await store.restore(await f.text(), $('passphrase').value)
        open('Pack')
        notice('Traveler restored')
      } catch {
        notice('Check the file and passphrase.')
      }
    }
  if (tab === 'Map') {
    scene.drawMap($('big'), true)
    $('big').onclick = (e) => {
      const a = e.target.getBoundingClientRect()
      scene.go(
        ((e.clientX - a.left) / a.width) * 145 - 72.5,
        ((e.clientY - a.top) / a.height) * 145 - 72.5,
      )
      close()
    }
  }
  if (tab === 'Worlds')
    $('file').onchange = async (e) => {
      try {
        const f = e.target.files[0]
        if (!f) return
        if (f.size > 8000000) throw Error('Map too large')
        if (
          confirm(
            'Merge signed history into this atlas?' +
              (store.shared
                ? ' The merged actions will also be shared on Freenet.'
                : ''),
          )
        ) {
          store.import(await f.text())
          notice('Map merged')
        }
      } catch (err) {
        notice(err.message)
      }
    }
}
function download() {
  saveFile(store.export(), 'FreeWorld-map.json')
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
      await store.act({ Name: name })
      done()
    } catch (err) {
      notice(err.message)
    }
  }
  $('welcomeSkip').onclick = done
}
async function main() {
  store = await session(update, notice)
  book = store.engine('book')
  scene = createScene($('game'), store.engine, hud)
  $('passport').hidden = !store.temporary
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
  $('act').onclick = () => prompt()[1]()
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (!b) return
    if (b.dataset.tab) tab === b.dataset.tab ? close() : open(b.dataset.tab)
    if (b.dataset.peer) {
      if (scene.goToPeer(b.dataset.peer)) close()
      return
    }
    if (b.dataset.do !== undefined) {
      try {
        Promise.resolve(commands[b.dataset.do]()).catch((e) =>
          notice(e.message),
        )
      } catch (e) {
        notice(e.message)
      }
    }
  })
  $('game').addEventListener('pointerdown', () => {
    if (tab) close()
  })
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      close()
      return
    }
    if (
      e.target.matches('input,select,textarea') ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey
    )
      return
    if (e.repeat && e.code !== 'Space') return
    if (e.key === '?') return open('Guide')
    const t =
      tabs[Number(e.key) - 1] ||
      { KeyB: 'Build', KeyM: 'Map', KeyI: 'Pack', KeyC: 'Craft', KeyP: 'Profile' }[e.code]
    if (t) {
      tab === t ? close() : open(t)
      return
    }
    if (tab) return
    if (e.code === 'KeyE') return prompt()[1]()
    if (e.code === 'Space') e.preventDefault()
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
  update(store.state.view)
  $('boot').hidden = true
  $('hud').hidden = false
  if (!store.shared)
    notice(
      'Play multiplayer: host a local node with bash play-freenet.sh, then open the URL it prints in two browser profiles.',
      true,
    )
  scene.start()
  askName()
  setInterval(() => {
    const { pos, dir } = scene.info()
    store.heartbeat(pos, dir).catch((e) => notice(e.message))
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
    'Use a current WebGL 2 browser with WebAssembly and Ed25519 on localhost or HTTPS. ' +
    e.message
})

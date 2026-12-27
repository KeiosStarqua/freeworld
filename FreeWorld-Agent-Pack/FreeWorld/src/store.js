import { createEngine, newIdentity, sign } from './core.js'
import { backup, restore } from './passport.js'
import { connect } from './network.js'
// Separate offline and shared identities/logs. Private identity stays local, apart from explicit encrypted backups.
const domain = FW_DOMAIN,
  key = FW_KEY
const request = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
async function storage(space) {
  const open = indexedDB.open('freeworld-' + space, 1)
  open.onupgradeneeded = () => open.result.createObjectStore('records')
  const db = await request(open)
  const get = (k) =>
    request(db.transaction('records').objectStore('records').get(k))
  const put = (k, v, init = false) =>
    new Promise((resolve, reject) => {
      const tx = db.transaction('records', 'readwrite')
      tx.objectStore('records')[init ? 'add' : 'put'](v, k)
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
  if (!(await get('identity'))) {
    try {
      await put('identity', await newIdentity(), true)
    } catch (e) {
      if (e.name !== 'ConstraintError') throw e
    }
  }
  return { get, put, identity: await get('identity') }
}
export async function session(update, notice) {
  const engine = await createEngine(
    Uint8Array.from(atob(FW_WASM), (c) => c.charCodeAt(0)),
    domain,
  )
  const shared =
    location.pathname.startsWith('/v1/contract/web/') &&
    ['http:', 'https:'].includes(location.protocol)
  const space = key + (shared ? '-net' : '-solo')
  let db
  try {
    db = await storage(space)
  } catch (e) {
    if (e.name !== 'SecurityError') console.warn(e)
  }
  let identity = db?.identity || (await newIdentity())
  let state = engine('reset', {
      events: db ? (await db.get('events')) || [] : [],
    }),
    wire,
    channel,
    queue = Promise.resolve(),
    mode = shared ? 'Connecting' : 'Solo',
    dirty = false,
    unsaved = !db
  try {
    channel = new BroadcastChannel('fw-' + space)
  } catch {}
  const record = new Map(),
    pending = new Set()
  const isHere = (p) => Object.hasOwn(JSON.parse(p.m)[4], 'Here')
  function seen() {
    record.clear()
    for (const p of state.events) record.set(p.s, p.m)
  }
  seen()
  function save() {
    if (db)
      db.put(
        'events',
        state.events.filter((p) => !isHere(p)),
      ).catch(() => {
        unsaved = true
        notice('Storage full. Export your atlas now.')
      })
  }
  function commit(next, post = false) {
    const old = state
    state = next
    seen()
    if (
      old.view.tip !== state.view.tip ||
      old.view.game.history.length !== state.view.game.history.length ||
      JSON.stringify(old.view.rejected) !== JSON.stringify(state.view.rejected)
    ) {
      save()
      if (Object.keys(state.view.rejected).some((id) => !old.view.rejected[id]))
        notice('Conflict resolved. Check the journal.')
    }
    if (post) channel?.postMessage(state.events)
    update(state.view)
  }
  function receive(events) {
    const fresh = events.filter((p) => record.get(p.s) !== p.m)
    if (fresh.length) commit(engine('merge', { events: fresh }))
  }
  if (channel) channel.onmessage = (e) => receive(e.data)
  async function reconcile() {
    if (!wire || dirty) return
    dirty = true
    try {
      const remote = await wire.pull()
      receive(remote)
      const got = new Set(remote.map((p) => p.s)),
        missing = state.events.filter((p) => !got.has(p.s) && !isHere(p))
      for (let i = 0; i < missing.length; i += 40)
        await wire.send(missing.slice(i, i + 40))
      for (const e of remote) pending.delete(e.s)
      for (const e of missing) pending.delete(e.s)
      mode = 'Freenet'
    } catch (e) {
      offline(e)
    } finally {
      dirty = false
    }
  }
  let reconnect,
    epoch = 0
  function offline(e) {
    if (!shared) return
    if (e) console.warn(e.message || e)
    epoch++
    wire?.close()
    wire = null
    mode = 'Reconnecting'
    clearTimeout(reconnect)
    reconnect = setTimeout(link, 6000)
  }
  async function link() {
    const n = ++epoch
    try {
      const url =
        (location.protocol === 'https:' ? 'wss:' : 'ws:') +
        '//' +
        location.host +
        '/v1/contract/command'
      const socket = await connect(url, key, receive, () => {
        if (n === epoch) offline()
      })
      if (n !== epoch) return socket.close()
      wire = socket
      await reconcile()
    } catch (e) {
      if (n === epoch) offline(e)
    }
  }
  function send(events) {
    channel?.postMessage(events)
    if (shared) for (const e of events) if (!isHere(e)) pending.add(e.s)
    if (wire)
      wire
        .send(events)
        .then(() => events.forEach((e) => pending.delete(e.s)))
        .catch(offline)
  }
  function act(action) {
    const promise = queue.then(async () => {
      const realm = state.view.game.players[identity.pk]?.realm || 'haven'
      const p = await sign(identity, domain, realm, state.view.tip, action)
      const next = engine('try', { events: [p] })
      commit(next)
      send([p])
      return next.view.game.history.at(-1)?.[3]
    })
    queue = promise.catch(() => {})
    return promise
  }
  let lastHere = '',
    lastSent = 0
  async function heartbeat([x, z], yaw) {
    if (!shared || !wire || document.hidden) return
    const realm = state.view.game.players[identity.pk]?.realm || 'haven'
    const action = { Here: [Math.round(x * 100), Math.round(z * 100), yaw] },
      where = realm + JSON.stringify(action),
      now = Date.now()
    if (lastHere === where && now - lastSent < 6000) return
    lastHere = where
    lastSent = now
    send([await sign(identity, domain, realm, String(now), action)])
  }
  if (shared) {
    setTimeout(link, 0)
    setInterval(reconcile, 16000)
  }
  window.addEventListener('beforeunload', (e) => {
    if (pending.size && unsaved) {
      e.preventDefault()
      e.returnValue = true
    }
  })
  window.addEventListener('pagehide', () => {
    wire?.close()
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && shared) link()
  })
  return {
    engine,
    get pk() {
      return identity.pk
    },
    get temporary() {
      return unsaved
    },
    backup: (password) => backup(identity, password),
    async restore(file, password) {
      const incoming = await restore(file, password)
      await queue
      if (db) await db.put('identity', incoming)
      identity = incoming
      update(state.view)
    },
    act,
    heartbeat,
    shared,
    key,
    domain,
    get state() {
      return state
    },
    get mode() {
      return (
        (pending.size ? 'Syncing ' + pending.size : mode) +
        (unsaved ? ' · temporary' : '')
      )
    },
    export() {
      return JSON.stringify({
        domain,
        events: state.events.filter((p) => !isHere(p)),
      })
    },
    import(text) {
      const data = JSON.parse(text)
      if (data.domain !== domain || !Array.isArray(data.events))
        throw Error('Choose an atlas with matching rules')
      const next = engine('merge', { events: data.events })
      commit(next, true)
      save()
      reconcile()
    },
  }
}

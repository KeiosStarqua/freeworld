// P15 positive security controls that currently pass (FW-046 evidence).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { session } from '../../packages/world-client/src/store.js'
import { backup, stageRestore } from '../../packages/identity/src/passport.js'
import { signPresence, verifyPresence } from '../../packages/world-client/src/sync/presence.js'
import { presenceContext } from '../../packages/freenet-client/src/packet.js'
import { validateMapImport } from '../../packages/safety/src/imports.js'
import { sanitizeMapExport, containsSensitiveData } from '../../packages/safety/src/report.js'
import { createPreferences, stripPersonalFields } from '../../packages/safety/src/preferences.js'
import { atomicWriteFile, recoverPredecessor } from '../../packages/world-client/src/sync/atomic-file.js'
import { createFakeIndexedDB } from '../sync/fake-indexeddb.mjs'
import { testIdentity } from '../fixtures/identity.mjs'

const domain = 'freeworld/v1/archipelago'
const wasmBytes = fs.readFileSync('artifacts/wasm/engine.wasm')
const profileFixture = JSON.parse(fs.readFileSync('tests/fixtures/v2/profile.json', 'utf8'))

test('traveler backup/stage renders no key material and logs nothing', async () => {
  const identity = await testIdentity('p15/controls/traveler')
  const calls = []
  const original = {}
  for (const name of ['log', 'warn', 'error', 'info', 'debug']) {
    original[name] = console[name]
    console[name] = (...args) => calls.push([name, ...args])
  }
  try {
    const file = await backup(identity, 'p15 control passphrase 123')
    const parsed = JSON.parse(file)
    assert.deepEqual(Object.keys(parsed).sort(), ['data', 'iv', 'salt', 'v'])
    assert(!/BEGIN|PRIVATE|passphrase|"d"\s*:/.test(file))
    const staged = await stageRestore(file, 'p15 control passphrase 123', {
      currentPk: '1'.repeat(64),
      outstandingClaims: ['claim-1'],
      volatileStorage: true,
    })
    const metadata = JSON.stringify(staged)
    assert.equal(staged.newPk, identity.pk)
    assert(!/key|jwk|passphrase|private/i.test(metadata.replace('backupReminder', '')))
    assert.equal(calls.length, 0)
  } finally {
    Object.assign(console, original)
  }
})

test('store map export excludes presence and personal fields; sanitizer whitelists', async () => {
  const identity = await testIdentity('p15/controls/export')
  const idb = createFakeIndexedDB()
  const store = await session(() => {}, () => {}, {
    domain,
    key: 'P15ControlsExportKey1111111111111111111111111',
    wasmBytes,
    indexedDB: idb,
    location: { pathname: '/', protocol: 'http:', host: '127.0.0.1:8080' },
    window: { addEventListener() {} },
    BroadcastChannel: false,
    unrefTimers: true,
    identity,
  })
  await store.act({ Name: 'Exporter' })
  const exported = JSON.parse(store.export())
  assert.deepEqual(Object.keys(exported).sort(), ['domain', 'events'])
  assert.equal(exported.domain, domain)
  assert.ok(exported.events.length >= 1)
  for (const packet of exported.events) {
    assert.deepEqual(Object.keys(packet).sort(), ['m', 's'])
    const body = JSON.parse(packet.m)
    assert(!('Here' in body[4]))
  }
  assert(!/key|passphrase|traveler|safety|blocked|muted|report/.test(JSON.stringify(exported)))
  store.close()

  const sanitized = sanitizeMapExport(
    JSON.stringify({ domain, events: exported.events, extra: 'drop', traveler: 'secret' }),
  )
  assert.deepEqual(Object.keys(JSON.parse(sanitized)).sort(), ['domain', 'events'])
  const stripped = JSON.parse(sanitizeMapExport(JSON.stringify({ domain, events: [], key: 'secret' })))
  assert.deepEqual(Object.keys(stripped).sort(), ['domain', 'events'])
  assert.equal(containsSensitiveData('team@example.com'), true)
  assert.throws(
    () => sanitizeMapExport(JSON.stringify({ domain: 'user@example.com', events: [] })),
    /Refusing to export private data/,
  )
  assert.throws(
    () => validateMapImport(JSON.stringify({ domain: 'other', events: [] }), { domain }),
    /Wrong atlas/,
  )
  assert.throws(() => validateMapImport('x'.repeat(8_000_001)), /too large/i)
  const prefs = createPreferences({ storage: null, initial: { version: 1, muted: ['a'.repeat(64)] } })
  assert.equal(prefs.replicatedState(), null)
  assert.deepEqual(stripPersonalFields({ a: 1, muted: ['x'], report: { x: 1 } }), { a: 1 })
})

test('presence context and v2 signing domains are separated from intent domains', async () => {
  const identity = await testIdentity('p15/controls/presence')
  const profileId = 'f'.repeat(64)
  const context = presenceContext(profileId)
  assert.equal(context, 'freeworld/v2/presence/' + profileId)
  const packet = await signPresence(identity, context, {
    seq: 1,
    realm: 'haven',
    x: 1.2,
    z: 8,
    facing: 90,
    visible: true,
  })
  const verified = await verifyPresence(packet, context)
  assert.equal(verified.author, identity.pk)
  await assert.rejects(
    verifyPresence(packet, 'freeworld/v2/intent/' + profileId),
    /BAD_CONTEXT/,
  )
  const domains = Object.values(profileFixture.profile.domains)
  assert.equal(new Set(domains).size, 4)
  assert(domains.every((value) => value.startsWith('freeworld/v2/')))
  assert(!domains.some((value) => value === domain))
  for (const contextName of ['intent', 'presence', 'moderation', 'receipt']) {
    assert(profileFixture.profile.domains[contextName].endsWith('/' + profileFixture.profile.profile_id))
  }
})

test('host-map atomic write keeps 0600 mode, predecessor and recovery semantics', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-p15-atomic-'))
  try {
    const file = path.join(dir, 'FreeWorld-backup.json')
    atomicWriteFile(file, '{"domain":"freeworld/v1/x","events":[]}', { keepPredecessor: true })
    assert.equal(fs.statSync(file).mode & 0o777, 0o600)
    atomicWriteFile(file, '{"domain":"freeworld/v1/x","events":[1]}', { keepPredecessor: true })
    assert.match(fs.readFileSync(file, 'utf8'), /\[1\]/)
    assert.match(fs.readFileSync(file + '.predecessor', 'utf8'), /\[\]/)
    fs.unlinkSync(file)
    assert.equal(recoverPredecessor(file), true)
    assert.match(fs.readFileSync(file, 'utf8'), /\[\]/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

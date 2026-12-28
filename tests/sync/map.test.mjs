import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  MAX_MAP_IMPORT_BYTES,
  MapImportError,
  prepareMapImport,
  previewMapImport,
  validateMapExport,
} from '../../packages/world-client/src/sync/map-import.js'
import {
  atomicWriteFile,
  predecessorPath,
  recoverPredecessor,
} from '../../packages/world-client/src/sync/atomic-file.js'
import {
  durableHostEvents,
  validateHostDomain,
  validateHostMap,
} from '../../packages/world-client/src/sync/map-file.js'
import { ProjectionBridge, cspAllowsWorker } from '../../packages/world-client/src/sync/projection.js'

const domain = 'freeworld/v1/archipelago'
const durable = {
  m: JSON.stringify([domain, 'a'.repeat(64), 'haven', 'root', { Gather: [0, 7] }]),
  s: '1'.repeat(128),
}
const here = {
  m: JSON.stringify([domain, 'a'.repeat(64), 'haven', '1234567890123', { Here: [100, 200, 45] }]),
  s: '2'.repeat(128),
}
const mapText = JSON.stringify({ domain, events: [durable, here] })

test('map import preview validates bytes/domain/shape and estimates changes', async () => {
  const preview = await previewMapImport(mapText, { domain, baselineEvents: [] })
  assert.equal(preview.eventCount, 2)
  assert.equal(preview.durableCount, 1)
  assert.equal(preview.presenceExcluded, 1)
  assert.equal(preview.estimatedChanges.appliedDelta, 0) // default stub replay has empty history
  assert.equal(preview.ids.length, 1)
  assert.throws(
    () => validateMapExport(mapText, { domain: 'freeworld/v1/other' }),
    (e) => e instanceof MapImportError && e.code === 'BAD_DOMAIN',
  )
  assert.throws(
    () => validateMapExport('x'.repeat(MAX_MAP_IMPORT_BYTES + 1), { domain }),
    (e) => e instanceof MapImportError && e.code === 'TOO_LARGE',
  )
  assert.throws(
    () => validateMapExport(JSON.stringify({ domain, events: [{ m: 1, s: 2 }] }), { domain }),
    (e) => e instanceof MapImportError && e.code === 'BAD_PACKET',
  )
})

test('map import requires confirmation for shared publication and commits atomically', async () => {
  const calls = []
  const committed = []
  const prepared = await prepareMapImport(mapText, {
    domain,
    shared: true,
    confirmed: false,
  })
  await assert.rejects(
    prepared.commit(),
    (e) => e instanceof MapImportError && e.code === 'CONFIRM_REQUIRED',
  )
  assert.equal(committed.length, 0)

  const storage = {
    available: true,
    async commitImport(payload) {
      calls.push(payload)
      committed.push(payload)
    },
  }
  const ok = await prepareMapImport(mapText, {
    domain,
    shared: true,
    confirmation: 'MERGE_SHARED',
    storage,
    onCommit: async (packets) => committed.push(packets),
  })
  assert.equal(ok.preview.durableCount, 1)
  const result = await ok.commit()
  assert.equal(result.committed, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].outbox.length, 1)
  assert.equal(calls[0].packets[0].m, durable.m)
  const again = await ok.commit()
  assert.equal(again.duplicate, true)

  const failing = await prepareMapImport(mapText, {
    domain,
    shared: false,
    storage: {
      available: true,
      async commitImport() {
        throw Error('disk full')
      },
    },
  })
  await assert.rejects(
    failing.commit(),
    (e) => e instanceof MapImportError && e.code === 'COMMIT_FAILED',
  )
  assert.equal(committed.length, 2) // only the failed prepare's onCommit count + successful list
})

test('host-map helpers validate domain/prior map and omit presence', () => {
  assert.equal(validateHostDomain(domain), domain)
  assert.throws(() => validateHostDomain('freeworld/v2/bad'))
  assert.throws(() => validateHostDomain('freeworld/v1/UpPer'))
  assert.equal(validateHostMap({ domain, events: [durable] }, domain).length, 1)
  assert.throws(() => validateHostMap({ domain: 'other', events: [] }, domain))
  assert.throws(() => validateHostMap({ domain, events: [{ m: 'x', s: 'bad' }] }, domain))
  assert.deepEqual(durableHostEvents([durable, here]), [durable])
})

test('atomic file write flushes via temp rename and keeps one good predecessor', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-hostmap-'))
  const file = path.join(dir, 'map.json')
  const first = JSON.stringify({ domain, events: [durable] })
  const second = JSON.stringify({ domain, events: [] })
  atomicWriteFile(file, first, { mode: 0o600 })
  assert.equal(fs.readFileSync(file, 'utf8'), first)
  atomicWriteFile(file, second, { mode: 0o600 })
  assert.equal(fs.readFileSync(file, 'utf8'), second)
  assert.equal(fs.readFileSync(predecessorPath(file), 'utf8'), first)
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  // Recovery when the primary is missing restores the predecessor.
  fs.unlinkSync(file)
  assert.equal(recoverPredecessor(file), true)
  assert.equal(fs.readFileSync(file, 'utf8'), first)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('projection streams verified changes to worker when CSP permits with main fallback', async () => {
  const pushed = []
  const applied = []
  const bridge = new ProjectionBridge({
    apply: async (changes) => applied.push(...changes),
    workerFactory: () => ({
      postMessage(message) {
        pushed.push(message)
      },
      terminate() {},
    }),
    csp: { workerSrc: "'self' blob:" },
  })
  assert.equal(bridge.mode, 'worker')
  await bridge.push([{ id: 'a' }, { id: 'b' }])
  assert.equal(pushed.length, 1)
  assert.equal(applied.length, 0)
  bridge.close()

  const denied = new ProjectionBridge({
    apply: async (changes) => applied.push(...changes),
    workerFactory: () => {
      throw Error('must not create worker under CSP')
    },
    csp: { workerSrc: "'none'" },
  })
  assert.equal(denied.mode, 'main')
  await denied.push([{ id: 'c' }])
  assert.deepEqual(applied, [{ id: 'c' }])
  assert.equal(cspAllowsWorker(false), false)
  assert.equal(cspAllowsWorker({ workerAllowed: true }), true)
})

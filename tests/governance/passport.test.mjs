// P07 passport hardening tests, including FW-024 (wrong passphrase/truncated
// file keeps active identity and signed outbox intact). Uses Node Web Crypto
// and synthetic test-only identities; no browser required.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { testIdentity } from '../fixtures/identity.mjs'
import {
  backup, backupReminder, cancelRestore, confirmRestore, restore, stageRestore,
  TRAVELER_SAFETY_NOTICE, validateTravelerFile,
} from '../../packages/identity/src/passport.js'

const writeEvidence = process.env.P07_WRITE_EVIDENCE === '1'
const evidenceDir = path.resolve('verification/evidence/P07')
if (writeEvidence) fs.mkdirSync(evidenceDir, { recursive: true })
function writeEvidenceFile(name, data) {
  if (!writeEvidence) return
  fs.writeFileSync(
    path.join(evidenceDir, name),
    typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n',
  )
}

const alice = await testIdentity('p07/passport-alice')
const bob = await testIdentity('p07/passport-bob')
const password = 'correct horse battery staple'
const otherPassword = 'another long passphrase'

function signedQueuePacket(identity, label = 'old') {
  const m = JSON.stringify(['freeworld/v1/test', identity.pk, 'haven', '0', { Name: label }])
  return crypto.webcrypto.subtle
    .sign('Ed25519', identity.key, Buffer.from(m, 'utf8'))
    .then((sig) => ({ m, s: Buffer.from(sig).toString('hex') }))
}

async function verifyPacket(packet, pk) {
  const key = await crypto.webcrypto.subtle.importKey(
    'raw', Buffer.from(pk, 'hex'), { name: 'Ed25519' }, false, ['verify'],
  )
  return crypto.webcrypto.subtle.verify(
    'Ed25519', key, Buffer.from(packet.s, 'hex'), Buffer.from(packet.m, 'utf8'),
  )
}

function captureConsole() {
  const calls = []
  const original = {}
  for (const name of ['log', 'warn', 'error', 'info', 'debug']) {
    original[name] = console[name]
    console[name] = (...args) => calls.push([name, ...args])
  }
  return {
    calls,
    restore() {
      for (const [name, fn] of Object.entries(original)) console[name] = fn
    },
  }
}

test('v1 traveler format compatibility and strict pre-crypto validation', async () => {
  assert.match(TRAVELER_SAFETY_NOTICE, /trusted local FreeWorld page/)
  const file = await backup(alice, password)
  assert.equal(typeof file, 'string')
  assert(Buffer.byteLength(file, 'utf8') <= 4096)
  const parsed = JSON.parse(file)
  assert.deepEqual(Object.keys(parsed).sort(), ['data', 'iv', 'salt', 'v'])
  assert.equal(parsed.v, 1)
  const who = await restore(file, password)
  assert.equal(who.pk, alice.pk)
  assert.equal(typeof who.key, 'object')
  await assert.rejects(restore(file, otherPassword), /Wrong passphrase or damaged traveler file/)
  await assert.rejects(backup(alice, 'short'), /at least 12/)

  const validated = validateTravelerFile(file, {
    filename: 'FreeWorld-alice.traveler', mimeType: 'application/json',
  })
  assert.equal(validated.salt.length, 16)
  assert.equal(validated.iv.length, 12)
  assert(validated.data.length >= 17)

  // File type/size/schema/parameter checks happen before identity changes.
  const badFiles = [
    [null, 'Choose a valid traveler file'],
    ['', 'Choose a valid traveler file'],
    ['x'.repeat(5000), 'Choose a traveler file, not a map.'],
    ['not json', 'Invalid traveler file'],
    ['[]', 'Unrecognized traveler file'],
    [JSON.stringify({ ...parsed, extra: true }), 'Unrecognized traveler file'],
    [JSON.stringify({ ...parsed, v: 2 }), 'Unrecognized traveler file'],
    [JSON.stringify({ ...parsed, salt: 'AAAA' }), 'Invalid traveler salt'],
    [JSON.stringify({ ...parsed, iv: 'AAAA' }), 'Invalid traveler IV'],
    [JSON.stringify({ ...parsed, salt: '!!!' }), 'Invalid traveler salt'],
    [JSON.stringify({ ...parsed, data: 'AAAA' }), 'Truncated traveler file'],
  ]
  for (const [input, pattern] of badFiles) {
    await assert.rejects(restore(input, password), new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  }
  // Wrong extension/MIME rejected when metadata is supplied.
  await assert.rejects(
    restore(file, password, { filename: 'map.txt' }),
    /not another file type/,
  )
  await assert.rejects(
    restore(file, password, { mimeType: 'image/png' }),
    /not another file type/,
  )
  // Valid same-length base64 but corrupted ciphertext fails unwrap generically.
  const tampered = JSON.parse(file)
  const data = tampered.data
  tampered.data = (data[0] === 'A' ? 'B' : 'A') + data.slice(1)
  await assert.rejects(
    restore(JSON.stringify(tampered), password),
    /Wrong passphrase or damaged traveler file/,
  )
})

test('FW-024 wrong passphrase or truncated file preserves identity and signed queue', async () => {
  const activeIdentity = alice
  const queuePacket = await signedQueuePacket(alice, 'Before switch')
  const session = {
    identity: activeIdentity,
    queue: [queuePacket],
    paused: false,
    pausedCount: 0,
    resumedCount: 0,
    commitCount: 0,
  }
  const bobFile = await backup(bob, otherPassword)
  const consoleSpy = captureConsole()
  try {
    // Wrong passphrase: reject before staging/pausing/committing anything.
    await assert.rejects(
      stageRestore(bobFile, password, {
        currentPk: session.identity.pk,
        outstandingClaims: session.queue.map((p) => p.s),
        volatileStorage: true,
      }),
      /Wrong passphrase or damaged traveler file/,
    )
    // Truncated file: rejected by size/shape before crypto.
    const truncated = bobFile.slice(0, 40)
    await assert.rejects(
      stageRestore(truncated, otherPassword, {
        currentPk: session.identity.pk,
        outstandingClaims: session.queue.map((p) => p.s),
      }),
      /Invalid traveler file|Unrecognized traveler file|Truncated/,
    )
    // Structurally valid JSON but truncated ciphertext.
    const parsed = JSON.parse(bobFile)
    const shortData = JSON.stringify({ ...parsed, data: parsed.data.slice(0, 16) })
    await assert.rejects(stageRestore(shortData, otherPassword), /Truncated traveler file/)

    assert.equal(session.identity, activeIdentity)
    assert.equal(session.identity.pk, alice.pk)
    assert.equal(session.queue.length, 1)
    assert.equal(session.queue[0], queuePacket)
    assert.equal(await verifyPacket(session.queue[0], alice.pk), true)
    assert.equal(session.paused, false)
    assert.equal(session.commitCount, 0)
    assert.equal(consoleSpy.calls.length, 0, 'no key material or errors logged')

    // Successful staging exposes new public ID/claims but changes nothing yet.
    const staged = await stageRestore(bobFile, otherPassword, {
      currentPk: session.identity.pk,
      outstandingClaims: session.queue.map((p) => p.s),
      volatileStorage: true,
      filename: 'FreeWorld-bob.traveler',
      mimeType: 'application/json',
    })
    assert.equal(staged.staged, true)
    assert.equal(staged.committed, false)
    assert.equal(staged.currentPk, alice.pk)
    assert.equal(staged.newPk, bob.pk)
    assert.deepEqual(staged.outstandingClaims, [queuePacket.s])
    assert.equal(staged.confirmationRequired, true)
    assert.match(staged.backupReminder, /volatile|temporary/i)
    const serialized = JSON.stringify(staged)
    assert.equal(serialized.includes('"key"'), false)
    assert.equal(serialized.includes('"d"'), false)
    assert.equal(serialized.includes('private'), false)
    assert.equal(session.identity, activeIdentity, 'staging does not switch identity')
    assert.equal(session.paused, false)

    // Confirmation is required; no pause/commit before explicit confirmation.
    const unconfirmed = await confirmRestore(staged, {
      confirmed: false,
      pauseOutbox: () => { session.paused = true; session.pausedCount++ },
      commitIdentity: (incoming) => {
        session.commitCount++
        session.identity = incoming
        session.queue = []
      },
    })
    assert.equal(unconfirmed.committed, false)
    assert.equal(unconfirmed.reason, 'CONFIRMATION_REQUIRED')
    assert.equal(unconfirmed.newPk, bob.pk)
    assert.equal(session.paused, false)
    assert.equal(session.commitCount, 0)
    assert.equal(session.identity, activeIdentity)
    assert.equal(session.queue[0], queuePacket)

    // Atomic commit failure: pause then resume, old identity and queue intact.
    await assert.rejects(
      confirmRestore(staged, {
        confirmed: true,
        pauseOutbox: () => {
          session.paused = true
          session.pausedCount++
        },
        resumeOutbox: () => {
          session.paused = false
          session.resumedCount++
        },
        commitIdentity: () => {
          throw Error('storage write failed')
        },
      }),
      /storage write failed/,
    )
    assert.equal(session.paused, false)
    assert.equal(session.pausedCount, 1)
    assert.equal(session.resumedCount, 1)
    assert.equal(session.identity, activeIdentity)
    assert.equal(session.queue[0], queuePacket)
    assert.equal(await verifyPacket(session.queue[0], alice.pk), true)
    assert.equal(session.commitCount, 0)

    // Confirmed commit pauses old outbox before committing the new identity.
    const order = []
    const committed = await confirmRestore(staged, {
      confirmed: true,
      pauseOutbox: () => { order.push('pause'); session.paused = true; session.pausedCount++ },
      resumeOutbox: () => { order.push('resume'); session.paused = false },
      commitIdentity: async (incoming) => {
        order.push('commit')
        session.commitCount++
        session.identity = incoming
        session.queue = []
        session.paused = false
      },
    })
    assert.deepEqual(order, ['pause', 'commit', 'resume'])
    assert.equal(committed.committed, true)
    assert.equal(committed.pk, bob.pk)
    assert.match(committed.backupReminder, /volatile|temporary/i)
    assert.equal(session.identity.pk, bob.pk)
    assert.equal(session.queue.length, 0)
    await assert.rejects(confirmRestore(staged, { confirmed: true, commitIdentity: () => {} }), /Unknown or expired/)
    assert.equal(consoleSpy.calls.length, 0, 'no key material or errors logged')
    writeEvidenceFile('fw-024.json', {
      wrongPassphrasePreservedIdentity: true,
      wrongPassphrasePreservedSignedQueue: true,
      truncatedFilePreservedIdentity: true,
      truncatedFilePreservedQueue: true,
      confirmationRequired: true,
      pausedBeforeCommit: true,
      resumedOnCommitFailure: true,
      keyMaterialInStageJson: false,
      consoleCallsDuringRestore: consoleSpy.calls.length,
      backupReminderShownForVolatileStorage: true,
    })
  } finally {
    consoleSpy.restore()
  }
})

test('staging cancel, backup reminder and repeated confirmation guards', async () => {
  const file = await backup(bob, password)
  const staged = await stageRestore(file, password, {
    currentPk: alice.pk, outstandingClaims: [], volatileStorage: false,
  })
  assert.equal(staged.backupReminder, null)
  assert.equal(backupReminder({ volatileStorage: false }), null)
  assert.match(backupReminder({ volatileStorage: true }), /Save your traveler file/)
  assert.equal(cancelRestore(staged), true)
  assert.equal(cancelRestore(staged), false)
  await assert.rejects(
    confirmRestore(staged, { confirmed: true, commitIdentity: () => {} }),
    /Unknown or expired restore stage/,
  )
  const staged2 = await stageRestore(file, password, { currentPk: alice.pk })
  let committed = 0
  const first = await confirmRestore(staged2, {
    confirmed: true,
    async pauseOutbox() {},
    async commitIdentity() { committed++ },
  })
  assert.equal(first.committed, true)
  assert.equal(committed, 1)
  await assert.rejects(
    confirmRestore(staged2, { confirmed: true, commitIdentity: () => { committed++ } }),
    /Unknown or expired restore stage/,
  )
  assert.equal(committed, 1)
  await assert.rejects(stageRestore(file, password, { outstandingClaims: 'not a list' }), /must be a list/)
})

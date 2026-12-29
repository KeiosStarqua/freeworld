#!/usr/bin/env node
// P09 restore CLI: verify, restore, status, recover, rollback (reconciliation
// gated) and certified Stewarded bundle verification/restore. Node-only; no
// network, no publication, no edits to legacy v1 files.
import fs from 'node:fs'
import path from 'node:path'
import {
  decodeArchive, readArchiveFile, verifySnapshot, snapshotFromParts,
  verifyStewardedBundle, createCoveredLedger, encodeArchive, P09Error,
} from '../../tools/migration/snapshot-format.ts'
import {
  activateSnapshot, statusStore, recoverStore, rollbackToPredecessor,
  writeFileAtomic, ROLLBACK_REPORT_SCHEMA,
} from '../../tools/migration/archive-store.ts'

function parseArgs(argv) {
  const [command, ...rest] = argv
  const opts = { _: [] }
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]
    if (!token.startsWith('--')) {
      opts._.push(token)
      continue
    }
    const key = token.slice(2)
    if (['help', 'recover'].includes(key)) {
      opts[key] = true
      continue
    }
    if (i + 1 >= rest.length) {
      opts[key] = true
      continue
    }
    opts[key] = rest[++i]
  }
  return { command, opts }
}

function readProfile(file) {
  if (!file || file === true) return undefined
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  return parsed.profile ?? parsed
}

function commonExpectations(opts) {
  const profile = readProfile(opts.profile)
  return {
    expectedProfile: profile,
    expectedProfileId: opts['profile-id'] && opts['profile-id'] !== true ? opts['profile-id'] : undefined,
    expectedAtlasKey: opts['atlas-key'] && opts['atlas-key'] !== true ? opts['atlas-key'] : undefined,
    expectedProfileType: opts['profile-type'] && opts['profile-type'] !== true ? opts['profile-type'] : undefined,
    expectedDomain: opts.domain && opts.domain !== true ? opts.domain : undefined,
  }
}

function usage() {
  return {
    usage: 'node scripts/restore/restore-v2.ts <verify|restore|status|recover|rollback|verify-bundle|restore-bundle> ...',
    commands: {
      verify: '<archive> [--profile <profile.json>] [--profile-id <hex>] [--atlas-key <key>]',
      restore: '<archive> --out <dir> [--profile <profile.json>] [--profile-id <hex>] [--atlas-key <key>]',
      status: '<dir>',
      recover: '<dir>',
      rollback: '<dir> --report <reconciliation.json>',
      'verify-bundle': '<bundle.json> --profile <profile.json> --operator <pubkey-hex>',
      'restore-bundle': '<bundle.json> --out <dir> --profile <profile.json> --operator <pubkey-hex>',
    },
    safety: 'validates before writing; atomic temp+fsync+rename; one good predecessor; rollback after new writes needs reconciliation report',
  }
}

function loadJsonFile(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function main() {
  const { command, opts } = parseArgs(process.argv.slice(2))
  if (!command || command === '--help' || opts.help) {
    process.stdout.write(JSON.stringify(usage(), null, 2) + '\n')
    return 0
  }
  if (command === 'verify') {
    const archive = opts._[0]
    if (!archive) throw new P09Error('BAD_ARGS', 'archive path required')
    const bytes = readArchiveFile(archive)
    const snapshot = decodeArchive(bytes, commonExpectations(opts))
    process.stdout.write(JSON.stringify({
      verified: true,
      archive,
      archiveBytes: bytes.length,
      snapshotDigest: snapshot.digest,
      header: snapshot.header,
      compression: snapshot.archive?.compression ?? 'none',
      storedBytes: snapshot.archive?.storedBytes,
      decodedBytes: snapshot.archive?.decodedBytes,
    }, null, 2) + '\n')
    return 0
  }
  if (command === 'restore') {
    const archive = opts._[0]
    if (!archive) throw new P09Error('BAD_ARGS', 'archive path required')
    if (!opts.out || opts.out === true) throw new P09Error('BAD_ARGS', '--out <dir> required')
    const bytes = readArchiveFile(archive)
    const result = activateSnapshot(opts.out, bytes, commonExpectations(opts))
    process.stdout.write(JSON.stringify({
      restored: true,
      archive,
      out: path.resolve(opts.out),
      snapshotDigest: result.digest,
      previousDigest: result.previousDigest,
      compression: result.compression,
      archiveBytes: result.archiveBytes,
      pointer: result.pointer,
      status: statusStore(opts.out),
    }, null, 2) + '\n')
    return 0
  }
  if (command === 'status') {
    const dir = opts._[0]
    if (!dir) throw new P09Error('BAD_ARGS', 'store dir required')
    process.stdout.write(JSON.stringify({ dir: path.resolve(dir), ...statusStore(dir) }, null, 2) + '\n')
    return 0
  }
  if (command === 'recover') {
    const dir = opts._[0]
    if (!dir) throw new P09Error('BAD_ARGS', 'store dir required')
    const result = recoverStore(dir)
    process.stdout.write(JSON.stringify({ dir: path.resolve(dir), ...result }, null, 2) + '\n')
    if (!result.activeValid) process.exitCode = 1
    return 0
  }
  if (command === 'rollback') {
    const dir = opts._[0]
    if (!dir) throw new P09Error('BAD_ARGS', 'store dir required')
    let report = null
    if (opts.report && opts.report !== true) {
      const file = opts.report
      const parsed = loadJsonFile(file)
      report = {
        schema: ROLLBACK_REPORT_SCHEMA,
        currentDigest: parsed.currentDigest,
        restoreDigest: parsed.restoreDigest,
        currentWrites: parsed.currentWrites ?? 0,
        newBranchRetained: parsed.newBranchRetained === true,
        owner: parsed.owner,
        reason: parsed.reason,
      }
    }
    const result = rollbackToPredecessor(dir, { reconciliationReport: report })
    process.stdout.write(JSON.stringify({
      ...result,
      active: result.active?.valid ? result.active.pointer : null,
    }, null, 2) + '\n')
    return 0
  }
  if (command === 'verify-bundle' || command === 'restore-bundle') {
    const bundleFile = opts._[0]
    if (!bundleFile) throw new P09Error('BAD_ARGS', 'bundle path required')
    const profile = readProfile(opts.profile)
    if (!profile) throw new P09Error('BAD_ARGS', '--profile <profile.json> required')
    const operatorKey = opts.operator && opts.operator !== true ? opts.operator : null
    if (!operatorKey) throw new P09Error('STEWARDED_UNSUPPORTED', '--operator <hex> required')
    const bundle = loadJsonFile(bundleFile)
    const verification = verifyStewardedBundle(bundle, { profile, operatorKey })
    const ledger = createCoveredLedger(bundle)
    if (command === 'verify-bundle') {
      process.stdout.write(JSON.stringify({
        verified: true,
        bundleId: verification.bundleId,
        orderKey: verification.orderKey,
        epoch: verification.epoch,
        endIndex: verification.endIndex,
        coveredReceiptCount: ledger.coveredReceiptIds.size,
        closedClaimCount: ledger.closedClaims.size,
      }, null, 2) + '\n')
      return 0
    }
    if (!opts.out || opts.out === true) throw new P09Error('BAD_ARGS', '--out <dir> required')
    const snapshot = snapshotFromParts(bundle.snapshot.header, bundle.snapshot.sections)
    const archive = encodeArchive(snapshot, { compression: opts.compression === 'gzip' ? 'gzip' : 'none' })
    const activation = activateSnapshot(opts.out, archive, {
      expectedProfile: profile,
      expectedProfileType: 'stewarded',
      expectedProfileId: bundle.profileId,
      allowOlder: opts['allow-older'] === true,
    })
    const bundleOut = path.join(opts.out, 'bundle.json')
    writeFileAtomic(bundleOut, JSON.stringify(bundle, null, 2) + '\n')
    const ledgerOut = path.join(opts.out, 'covered-ledger.json')
    writeFileAtomic(ledgerOut, JSON.stringify({
      schema: 'freeworld.covered-ledger.v1',
      bundleId: bundle.bundleId,
      epoch: bundle.epoch,
      endIndex: bundle.endIndex,
      coveredReceiptIds: [...ledger.coveredReceiptIds].sort(),
      closedClaims: [...ledger.closedClaims].sort(),
      sequenceFences: [...ledger.sequenceFences.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([author, seq]) => ({ author, seq })),
    }, null, 2) + '\n')
    process.stdout.write(JSON.stringify({
      restoredBundle: true,
      out: path.resolve(opts.out),
      snapshotDigest: activation.digest,
      bundleId: verification.bundleId,
      endIndex: verification.endIndex,
      coveredReceiptCount: ledger.coveredReceiptIds.size,
      closedClaimCount: ledger.closedClaims.size,
      bundleFile: bundleOut,
      ledgerFile: ledgerOut,
      status: statusStore(opts.out),
    }, null, 2) + '\n')
    return 0
  }
  throw new P09Error('BAD_ARGS', `unknown command ${command}`)
}

try {
  const code = main()
  process.exitCode = code ?? 0
} catch (error) {
  process.stderr.write(JSON.stringify({
    error: error.code ?? 'RESTORE_ERROR',
    detail: error.message,
  }) + '\n')
  process.exitCode = 2
}

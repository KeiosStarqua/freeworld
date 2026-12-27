// P09 archive/snapshot store: temp file + flush/fsync + atomic rename, one good
// predecessor, crash recovery, stale-backup rejection and reconciliation-gated
// rollback. Legacy v1 files are never touched by this module.
import fs from 'node:fs'
import path from 'node:path'
import { P09Error, fail, sha256Hex, isHex64 } from './canonical.mjs'
import {
  decodeArchive, encodeArchive, defaultLimits, readArchiveFile, CONTAINER_HEADER_BYTES,
} from './snapshot-format.mjs'

export const ACTIVE_SCHEMA = 'freeworld.restore.active.v1'
export const PREDECESSOR_SCHEMA = 'freeworld.restore.predecessor.v1'
export const ROLLBACK_REPORT_SCHEMA = 'freeworld.rollback-reconciliation.v1'

let tmpSequence = 0

export function fsyncDir(dir) {
  try {
    const fd = fs.openSync(dir, 'r')
    try {
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    // Directory fsync is unsupported on some filesystems; file fsync still ran.
  }
}

function flushTmp(tmp, data, mode = 0o600) {
  const fd = fs.openSync(tmp, 'w', mode)
  try {
    fs.writeFileSync(fd, data)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
}

export function tempNameFor(file) {
  return `${file}.tmp-${process.pid}-${++tmpSequence}`
}

export function writeFileAtomic(file, data, options = {}) {
  const dir = path.dirname(path.resolve(file))
  fs.mkdirSync(dir, { recursive: true })
  const tmp = tempNameFor(file)
  const faultAt = options.faultAt ?? null
  const leaveTemp = options.leaveTempOnFault !== false
  try {
    flushTmp(tmp, data, options.mode ?? 0o600)
    if (faultAt === 'afterTempWrite' || faultAt === 'beforeRename') {
      if (!leaveTemp) {
        try { fs.unlinkSync(tmp) } catch {}
      }
      fail('INTERRUPTED_REPLACE', faultAt)
    }
    fs.renameSync(tmp, file)
    fsyncDir(dir)
    return { file, tmp, bytes: Buffer.byteLength(data) }
  } catch (error) {
    if (!(error && error.code === 'INTERRUPTED_REPLACE')) {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp) } catch {}
    }
    throw error
  }
}

export function activePath(dir) {
  return path.join(dir, 'active.json')
}
export function predecessorPath(dir) {
  return path.join(dir, 'predecessor.json')
}
export function archiveRelativePath(snapshotDigest) {
  return path.join('snapshots', `${snapshotDigest}.snapshot`)
}

function parseJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function validatePointer(pointer, kind) {
  if (!pointer || typeof pointer !== 'object') return false
  if (pointer.schema !== (kind === 'predecessor' ? PREDECESSOR_SCHEMA : ACTIVE_SCHEMA)) return false
  if (!isHex64(pointer.snapshotDigest)) return false
  if (pointer.archiveFile !== archiveRelativePath(pointer.snapshotDigest)) return false
  if (!isHex64(pointer.protocolRoot)) return false
  if (!Number.isSafeInteger(pointer.epoch) || pointer.epoch < 0) return false
  if (!Number.isSafeInteger(pointer.prefixLength) || pointer.prefixLength < 0) return false
  if (!Number.isSafeInteger(pointer.activationSeq) || pointer.activationSeq < 0) return false
  if (pointer.committedWrites !== undefined && (!Number.isSafeInteger(pointer.committedWrites) || pointer.committedWrites < 0)) {
    return false
  }
  return true
}

export function readPointer(dir, kind = 'active') {
  const file = kind === 'predecessor' ? predecessorPath(dir) : activePath(dir)
  const pointer = parseJsonFile(file)
  if (!validatePointer(pointer, kind)) return { valid: false, pointer: null, code: 'BAD_POINTER', file }
  return { valid: true, pointer, code: null, file }
}

export function readPointerSnapshot(dir, kind = 'active', options = {}) {
  const entry = readPointer(dir, kind)
  if (!entry.valid) {
    return { valid: false, code: entry.code, pointer: null, snapshot: null, archivePath: null }
  }
  const pointer = entry.pointer
  const archivePath = path.join(dir, pointer.archiveFile)
  if (!fs.existsSync(archivePath)) {
    return { valid: false, code: 'MISSING_ARCHIVE', pointer, snapshot: null, archivePath }
  }
  try {
    const bytes = readArchiveFile(archivePath, { limits: options.limits })
    const snapshot = decodeArchive(bytes, { limits: options.limits })
    if (snapshot.digest !== pointer.snapshotDigest) fail('BAD_ARCHIVE_DIGEST')
    if (snapshot.header.protocolRoot !== pointer.protocolRoot) fail('BAD_POINTER_ROOT')
    if (pointer.profileId && snapshot.header.profileId !== pointer.profileId) fail('WRONG_PROFILE')
    if (pointer.atlasKey && snapshot.header.atlasKey !== pointer.atlasKey) fail('WRONG_ATLAS')
    if (snapshot.header.epoch !== pointer.epoch || snapshot.header.prefixLength !== pointer.prefixLength) {
      fail('BAD_POINTER_HEADER')
    }
    return { valid: true, code: null, pointer, snapshot, archivePath, bytes }
  } catch (error) {
    return {
      valid: false,
      code: error.code ?? 'BAD_ARCHIVE',
      pointer,
      snapshot: null,
      archivePath,
      error: error.message,
    }
  }
}

function makePointer(snapshot, previousDigest, activationSeq, extra = {}) {
  return {
    schema: ACTIVE_SCHEMA,
    snapshotDigest: snapshot.digest,
    archiveFile: archiveRelativePath(snapshot.digest),
    profileId: snapshot.header.profileId,
    atlasKey: snapshot.header.atlasKey,
    epoch: snapshot.header.epoch,
    prefixLength: snapshot.header.prefixLength,
    protocolRoot: snapshot.header.protocolRoot,
    previousDigest: previousDigest ?? null,
    activationSeq,
    committedWrites: 0,
    writesSinceSnapshot: false,
    ...extra,
  }
}

export function activateSnapshot(dir, input, options = {}) {
  fs.mkdirSync(path.join(dir, 'snapshots'), { recursive: true })
  const limits = defaultLimits(options.limits)
  let archiveBytes
  if (Buffer.isBuffer(input)) archiveBytes = input
  else if (input instanceof Uint8Array) archiveBytes = Buffer.from(input)
  else archiveBytes = encodeArchive(input, { ...options, limits })
  if (archiveBytes.length > CONTAINER_HEADER_BYTES + limits.maxCompressedBytes) fail('TOO_LARGE', 'archive')
  const snapshot = decodeArchive(archiveBytes, {
    limits,
    expectedProfileId: options.expectedProfileId,
    expectedProfile: options.expectedProfile,
    expectedProfileType: options.expectedProfileType,
    expectedAtlasKey: options.expectedAtlasKey,
    expectedDomain: options.expectedDomain,
  })
  const currentActive = readPointerSnapshot(dir, 'active', { limits })
  if (currentActive.valid) {
    const old = currentActive.snapshot.header
    const next = snapshot.header
    if (!options.allowOlder) {
      if (next.epoch < old.epoch || (next.epoch === old.epoch && next.prefixLength < old.prefixLength)) {
        fail('STALE_SNAPSHOT')
      }
    }
  }
  const snapDir = path.join(dir, 'snapshots')
  const archivePath = path.join(dir, archiveRelativePath(snapshot.digest))
  let existingValid = false
  if (fs.existsSync(archivePath)) {
    try {
      const existing = decodeArchive(readArchiveFile(archivePath, { limits }), { limits })
      existingValid = existing.digest === snapshot.digest
    } catch {
      existingValid = false
    }
  }
  if (!existingValid) {
    if (options.faultAt === 'duringArchiveWrite') fail('INTERRUPTED_REPLACE', 'duringArchiveWrite')
    const tmp = tempNameFor(archivePath)
    try {
      flushTmp(tmp, archiveBytes, 0o600)
      if (options.faultAt === 'afterArchiveTempWrite') {
        fail('INTERRUPTED_REPLACE', 'afterArchiveTempWrite')
      }
      fs.renameSync(tmp, archivePath)
      fsyncDir(snapDir)
    } catch (error) {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp) } catch {}
      throw error
    }
  }
  if (options.faultAt === 'afterArchiveWrite') fail('INTERRUPTED_REPLACE', 'afterArchiveWrite')

  // Keep one good predecessor pointer only when the current active is valid.
  if (currentActive.valid) {
    const pred = {
      ...currentActive.pointer,
      schema: PREDECESSOR_SCHEMA,
    }
    writeFileAtomic(predecessorPath(dir), JSON.stringify(pred, null, 2) + '\n')
  } else {
    const existingPred = readPointer(dir, 'predecessor')
    if (existingPred.valid) {
      const check = readPointerSnapshot(dir, 'predecessor', { limits })
      if (!check.valid) {
        // Never overwrite a good predecessor with an invalid one; leave as is and report later.
      }
    }
  }
  const prevDigest = currentActive.valid ? currentActive.pointer.snapshotDigest : null
  const activationSeq = (currentActive.valid ? currentActive.pointer.activationSeq : 0) + 1
  const pointer = makePointer(snapshot, prevDigest, activationSeq)
  const pointerFile = activePath(dir)
  const tmpPointer = tempNameFor(pointerFile)
  try {
    flushTmp(tmpPointer, JSON.stringify(pointer, null, 2) + '\n')
    if (options.faultAt === 'beforePointerRename') {
      fail('INTERRUPTED_REPLACE', 'beforePointerRename')
    }
    if (options.faultAt === 'duringPointerReplace') {
      fs.writeFileSync(pointerFile, '{"partial":')
      fail('INTERRUPTED_REPLACE', 'duringPointerReplace')
    }
    fs.renameSync(tmpPointer, pointerFile)
    fsyncDir(dir)
  } catch (error) {
    if (!(error && error.code === 'INTERRUPTED_REPLACE')) {
      try { if (fs.existsSync(tmpPointer)) fs.unlinkSync(tmpPointer) } catch {}
    }
    throw error
  }
  return {
    activated: true,
    digest: snapshot.digest,
    snapshot,
    pointer,
    archivePath,
    archiveBytes: archiveBytes.length,
    previousDigest: prevDigest,
    compression: snapshot.archive?.compression ?? 'none',
  }
}

export function recoverStore(dir, options = {}) {
  const limits = defaultLimits(options.limits)
  const cleanedTemps = []
  for (const sub of [dir, path.join(dir, 'snapshots')]) {
    if (!fs.existsSync(sub)) continue
    for (const name of fs.readdirSync(sub)) {
      if (/\.tmp-\d+-\d+$/.test(name)) {
        try {
          fs.unlinkSync(path.join(sub, name))
          cleanedTemps.push(path.join(sub, name))
        } catch {}
      }
    }
  }
  const active = readPointerSnapshot(dir, 'active', { limits })
  const pred = readPointerSnapshot(dir, 'predecessor', { limits })
  if (active.valid) {
    return {
      activeValid: true,
      recovered: false,
      promotedPredecessor: false,
      active,
      predecessorValid: pred.valid,
      cleanedTemps,
    }
  }
  if (pred.valid) {
    const pointer = { ...pred.pointer, schema: ACTIVE_SCHEMA }
    writeFileAtomic(activePath(dir), JSON.stringify(pointer, null, 2) + '\n')
    return {
      activeValid: true,
      recovered: true,
      promotedPredecessor: true,
      invalidActiveCode: active.code,
      active: readPointerSnapshot(dir, 'active', { limits }),
      predecessorValid: true,
      cleanedTemps,
    }
  }
  return {
    activeValid: false,
    recovered: false,
    promotedPredecessor: false,
    invalidActiveCode: active.code,
    predecessorValid: false,
    predecessorCode: pred.code,
    code: 'NO_GOOD_ARCHIVE',
    cleanedTemps,
  }
}

export function markNewWrites(dir, count = 1) {
  if (!Number.isSafeInteger(count) || count <= 0) fail('BAD_INPUT')
  const active = readPointerSnapshot(dir, 'active')
  if (!active.valid) fail('NO_ACTIVE_SNAPSHOT')
  const pointer = {
    ...active.pointer,
    committedWrites: (active.pointer.committedWrites ?? 0) + count,
    writesSinceSnapshot: true,
  }
  writeFileAtomic(activePath(dir), JSON.stringify(pointer, null, 2) + '\n')
  return { pointer, status: statusStore(dir) }
}

export function statusStore(dir) {
  const active = readPointerSnapshot(dir, 'active')
  const predecessor = readPointerSnapshot(dir, 'predecessor')
  return {
    activeValid: active.valid,
    activeCode: active.code ?? null,
    activeDigest: active.valid ? active.pointer.snapshotDigest : null,
    active: active.valid ? active.pointer : null,
    predecessorValid: predecessor.valid,
    predecessorCode: predecessor.code ?? null,
    predecessorDigest: predecessor.valid ? predecessor.pointer.snapshotDigest : null,
    predecessor: predecessor.valid ? predecessor.pointer : null,
  }
}

export function rollbackToPredecessor(dir, options = {}) {
  const active = readPointerSnapshot(dir, 'active')
  if (!active.valid) fail(active.code ?? 'NO_ACTIVE_SNAPSHOT')
  const pred = readPointerSnapshot(dir, 'predecessor')
  if (!pred.valid) fail(pred.code === 'MISSING_ARCHIVE' ? 'MISSING_ARCHIVE' : (pred.code ?? 'MISSING_PREDECESSOR'))
  const writes = active.pointer.committedWrites ?? 0
  const needsReport = writes > 0 || active.pointer.writesSinceSnapshot === true
  let report = options.reconciliationReport ?? null
  if (needsReport) {
    if (!report || typeof report !== 'object') fail('RECONCILIATION_REQUIRED')
    if (report.schema !== ROLLBACK_REPORT_SCHEMA) fail('RECONCILIATION_REQUIRED')
    if (report.currentDigest !== active.pointer.snapshotDigest) fail('RECONCILIATION_REQUIRED')
    if (report.restoreDigest !== pred.pointer.snapshotDigest) fail('RECONCILIATION_REQUIRED')
    if (report.newBranchRetained !== true) fail('RECONCILIATION_REQUIRED')
    if (typeof report.owner !== 'string' || report.owner.length === 0) fail('RECONCILIATION_REQUIRED')
    if (typeof report.reason !== 'string' || report.reason.length === 0) fail('RECONCILIATION_REQUIRED')
    if (report.currentWrites !== undefined && report.currentWrites !== writes) {
      fail('RECONCILIATION_REQUIRED')
    }
  } else if (report) {
    if (report.currentDigest !== active.pointer.snapshotDigest) fail('RECONCILIATION_MISMATCH')
    if (report.restoreDigest !== pred.pointer.snapshotDigest) fail('RECONCILIATION_MISMATCH')
  }
  let reportFile = null
  let reportDigest = null
  if (report) {
    const reportBody = {
      schema: ROLLBACK_REPORT_SCHEMA,
      currentDigest: active.pointer.snapshotDigest,
      restoreDigest: pred.pointer.snapshotDigest,
      currentWrites: writes,
      currentBranchArchive: active.pointer.archiveFile,
      restoredBranchArchive: pred.pointer.archiveFile,
      newBranchRetained: true,
      owner: report.owner,
      reason: report.reason,
      currentEpoch: active.pointer.epoch,
      restoreEpoch: pred.pointer.epoch,
    }
    reportDigest = sha256Hex(JSON.stringify(reportBody))
    const reportDir = path.join(dir, 'rollback-reports')
    fs.mkdirSync(reportDir, { recursive: true })
    reportFile = path.join(reportDir, `${active.pointer.snapshotDigest}-to-${pred.pointer.snapshotDigest}.json`)
    writeFileAtomic(reportFile, JSON.stringify({ ...reportBody, reportDigest }, null, 2) + '\n')
  }
  const nextPointer = {
    ...pred.pointer,
    schema: ACTIVE_SCHEMA,
    activationSeq: active.pointer.activationSeq + 1,
    previousDigest: active.pointer.snapshotDigest,
    committedWrites: 0,
    writesSinceSnapshot: false,
    rolledBackFrom: active.pointer.snapshotDigest,
    rollbackReportDigest: reportDigest,
  }
  // Keep the old active as predecessor (both branch archives remain in snapshots/).
  const oldAsPred = { ...active.pointer, schema: PREDECESSOR_SCHEMA }
  writeFileAtomic(predecessorPath(dir), JSON.stringify(oldAsPred, null, 2) + '\n')
  writeFileAtomic(activePath(dir), JSON.stringify(nextPointer, null, 2) + '\n')
  return {
    rolledBack: true,
    fromDigest: active.pointer.snapshotDigest,
    toDigest: pred.pointer.snapshotDigest,
    reconciliationRequired: needsReport,
    reportFile,
    reportDigest,
    bothBranchesRetained: true,
    active: readPointerSnapshot(dir, 'active'),
  }
}

export { P09Error, fail }

// Node-only atomic file persistence used by scripts/freenet/host-map.mjs.
// Writes a temporary file, flushes it with fsync, keeps one good predecessor,
// then atomically renames into place and fsyncs the directory.
import fs from 'node:fs'
import path from 'node:path'

let sequence = 0

function fsyncDir(dir: string): void {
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

function flushFile(file: string, data: string | Uint8Array, mode: number): void {
  const fd = fs.openSync(file, 'w', mode)
  try {
    fs.writeFileSync(fd, data)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
}

export function predecessorPath(file: string): string {
  return file + '.predecessor'
}

export function recoverPredecessor(file: string): boolean {
  const pred = predecessorPath(file)
  if (!fs.existsSync(file) && fs.existsSync(pred)) {
    fs.renameSync(pred, file)
    fsyncDir(path.dirname(path.resolve(file)))
    return true
  }
  return false
}

export interface AtomicWriteOptions {
  mode?: number
  keepPredecessor?: boolean
}

export interface AtomicWriteResult {
  file: string
  tmp: string
  bytes: number
}

export function atomicWriteFile(
  file: string,
  data: string | Uint8Array,
  options: AtomicWriteOptions = {},
): AtomicWriteResult {
  const mode = options.mode ?? 0o600
  const dir = path.dirname(path.resolve(file))
  fs.mkdirSync(dir, { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${++sequence}`
  try {
    flushFile(tmp, data, mode)
    if (options.keepPredecessor !== false && fs.existsSync(file)) {
      const pred = predecessorPath(file)
      const predTmp = `${pred}.tmp-${process.pid}-${++sequence}`
      const current = fs.readFileSync(file)
      flushFile(predTmp, current, mode)
      fs.renameSync(predTmp, pred)
    }
    fs.renameSync(tmp, file)
    fsyncDir(dir)
    return { file, tmp, bytes: Buffer.byteLength(data) }
  } catch (error) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
    } catch {}
    throw error
  }
}

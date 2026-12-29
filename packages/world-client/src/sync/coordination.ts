// Single-writer coordination per author and atlas.
// Preferred: Web Locks (exclusive lock) plus the storage head CAS.
// Sandboxed Freenet windows deny Web Locks, so commits fall back to the
// per-tab turn queue with the in-memory CAS; conflicting writers still fail
// closed with HEAD_CONFLICT and are never silently retried with stale intent.
// If neither a lock nor CAS storage is available, shared durable writes are refused.
import type { WriterStats } from '../types.ts'

export class WriterUnavailableError extends Error {
  code: string
  constructor(message = 'safe cross-tab writer unavailable') {
    super(message)
    this.name = 'WriterUnavailableError'
    this.code = 'WRITER_UNAVAILABLE'
  }
}

export function scopeLockName(scope: unknown): string {
  return 'freeworld-writer:' + String(scope)
}

/** Minimal Web Locks surface; satisfied by `navigator`. */
export interface LockNavigator {
  locks?: {
    request<T>(name: string, options: { mode: 'exclusive' }, fn: () => Promise<T>): Promise<T>
  }
}

export interface WriterCoordinatorOptions {
  scope?: string
  navigator?: unknown
  storage?: { cas?: boolean; available?: boolean } | null
  requireLock?: boolean
}

export class WriterCoordinator {
  scope: string
  navigator: LockNavigator | undefined
  storage: WriterCoordinatorOptions['storage']
  requireLock: boolean
  queue: Promise<void>
  lastError: unknown
  stats: WriterStats

  constructor(options: WriterCoordinatorOptions = {}) {
    this.scope = options.scope ?? 'default'
    this.navigator = options.navigator as LockNavigator | undefined
    this.storage = options.storage
    this.requireLock = options.requireLock === true
    this.queue = Promise.resolve()
    this.lastError = null
    this.stats = { writes: 0, conflicts: 0, lockMode: 'none' }
  }

  get lockAvailable(): boolean {
    return typeof this.navigator?.locks?.request === 'function'
  }

  async _withWebLock<T>(fn: () => Promise<T>): Promise<T> {
    const locks = this.navigator!.locks!
    return locks.request(scopeLockName(this.scope), { mode: 'exclusive' }, fn)
  }

  async _withSameTabTurn<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.queue
    let release!: () => void
    this.queue = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous
    try {
      return await fn()
    } finally {
      release()
    }
  }

  async run<T>(fn: () => Promise<T> | T): Promise<T> {
    const hasCas = this.storage?.cas === true && this.storage?.available !== false
    const hasLock = this.lockAvailable
    if (this.requireLock && !hasLock) throw new WriterUnavailableError()
    if (!hasLock && !hasCas) throw new WriterUnavailableError()
    this.stats.lockMode = hasLock ? 'web-lock+cas' : 'memory-cas'
    return this._withSameTabTurn(async () => {
      let started = false
      const execute = async () => {
        started = true
        this.stats.writes++
        return fn()
      }
      if (!hasLock) return execute()
      try {
        return await this._withWebLock(execute)
      } catch (error) {
        // Sandboxed Freenet windows expose navigator.locks but deny it.
        if (!started && (error as { name?: string } | null)?.name === 'SecurityError') {
          this.stats.lockMode = 'memory-cas'
          return execute()
        }
        throw error
      }
    })
  }
}

export function createWriterCoordinator(options?: WriterCoordinatorOptions): WriterCoordinator {
  return new WriterCoordinator(options)
}

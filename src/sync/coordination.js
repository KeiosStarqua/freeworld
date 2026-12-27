// Single-writer coordination per author and atlas.
// Preferred: Web Locks (exclusive lock) + transactional IndexedDB CAS.
// Without Web Locks an IDB compare-and-set transaction still serializes
// commits; conflicting writers fail closed with HEAD_CONFLICT and are never
// silently retried with stale signed intent data. If neither a lock nor CAS
// storage is available, shared durable writes are refused.
export class WriterUnavailableError extends Error {
  constructor(message = 'safe cross-tab writer unavailable') {
    super(message)
    this.name = 'WriterUnavailableError'
    this.code = 'WRITER_UNAVAILABLE'
  }
}

export function scopeLockName(scope) {
  return 'freeworld-writer:' + String(scope)
}

export class WriterCoordinator {
  constructor(options = {}) {
    this.scope = options.scope ?? 'default'
    this.navigator = options.navigator
    this.storage = options.storage
    this.requireLock = options.requireLock === true
    this.queue = Promise.resolve()
    this.lastError = null
    this.stats = { writes: 0, conflicts: 0, lockMode: 'none' }
  }

  get lockAvailable() {
    return typeof this.navigator?.locks?.request === 'function'
  }

  async _withWebLock(fn) {
    const locks = this.navigator.locks
    return locks.request(scopeLockName(this.scope), { mode: 'exclusive' }, fn)
  }

  async _withSameTabTurn(fn) {
    const previous = this.queue
    let release
    this.queue = new Promise((resolve) => {
      release = resolve
    })
    await previous
    try {
      return await fn()
    } finally {
      release()
    }
  }

  async run(fn) {
    const hasCas = this.storage?.cas === true && this.storage?.available !== false
    const hasLock = this.lockAvailable
    if (this.requireLock && !hasLock) throw new WriterUnavailableError()
    if (!hasLock && !hasCas) throw new WriterUnavailableError()
    this.stats.lockMode = hasLock ? 'web-lock+cas' : 'idb-cas'
    return this._withSameTabTurn(async () => {
      const execute = async () => {
        this.stats.writes++
        return fn()
      }
      if (hasLock) return this._withWebLock(execute)
      return execute()
    })
  }
}

export function createWriterCoordinator(options) {
  return new WriterCoordinator(options)
}

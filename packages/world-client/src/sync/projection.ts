// Stream already-verified changes into a worker-backed projection when CSP
// permits; otherwise use the tested main-thread fallback. Projection workers
// never verify signatures or decide durable state.
export type CspPolicy =
  | boolean
  | { workerAllowed?: boolean; workerSrc?: boolean | string }
  | null
  | undefined

export function cspAllowsWorker(csp?: CspPolicy): boolean {
  if (csp === false) return false
  if (csp && typeof csp === 'object') {
    if (csp.workerAllowed === false || csp.workerSrc === false) return false
    if (typeof csp.workerSrc === 'string') {
      return !/\bnone\b/.test(csp.workerSrc)
    }
  }
  return true
}

/** Subset of `Worker` the bridge needs. */
export interface ProjectionWorker {
  postMessage(message: unknown): void
  terminate?(): void
  addEventListener?(type: string, listener: (event: unknown) => void): void
  onerror?: ((event: unknown) => void) | null
}

export interface ProjectionBridgeOptions<C> {
  apply: (changes: C[]) => unknown
  onError?: (error: unknown) => void
  workerFactory?: () => ProjectionWorker | null | undefined
  csp?: CspPolicy
}

export class ProjectionBridge<C = unknown> {
  apply: (changes: C[]) => unknown
  onError: (error: unknown) => void
  workerFactory: ProjectionBridgeOptions<C>['workerFactory']
  mode: 'main' | 'worker'
  worker: ProjectionWorker | null
  stats: { workerPushed: number; mainApplied: number; fallbacks: number }

  constructor(options: ProjectionBridgeOptions<C>) {
    if (typeof options?.apply !== 'function') {
      throw Error('projection apply function required')
    }
    this.apply = options.apply
    this.onError = options.onError ?? (() => {})
    this.workerFactory = options.workerFactory
    this.mode = 'main'
    this.worker = null
    this.stats = { workerPushed: 0, mainApplied: 0, fallbacks: 0 }
    const allowed = cspAllowsWorker(options.csp)
    if (allowed && typeof this.workerFactory === 'function') {
      try {
        this.worker = this.workerFactory() ?? null
        if (this.worker && typeof this.worker.postMessage === 'function') {
          if ('onerror' in this.worker || this.worker.addEventListener) {
            const onError = (error: unknown) => {
              this._fallbackToMain(error)
            }
            if (typeof this.worker.addEventListener === 'function')
              this.worker.addEventListener('messageerror', onError)
            else this.worker.onerror = onError
          }
          this.mode = 'worker'
        } else {
          this.worker = null
        }
      } catch (error) {
        this.worker = null
        this.onError(error)
      }
    }
    if (this.mode !== 'worker') this.stats.fallbacks++
  }

  _fallbackToMain(error: unknown): void {
    if (this.mode === 'main') return
    this.mode = 'main'
    this.stats.fallbacks++
    try {
      this.worker?.terminate?.()
    } catch {}
    this.worker = null
    try {
      this.onError(error)
    } catch {}
  }

  async push(changes: C[]): Promise<void> {
    if (!changes?.length) return
    if (this.mode === 'worker') {
      try {
        this.worker!.postMessage({ type: 'verified_changes', changes })
        this.stats.workerPushed += changes.length
        return
      } catch (error) {
        this._fallbackToMain(error)
      }
    }
    await this.apply(changes)
    this.stats.mainApplied += changes.length
  }

  close(): void {
    try {
      this.worker?.terminate?.()
    } catch {}
    this.worker = null
  }
}

// Bounded shard reconciliation: GET -> subscribe (when available) -> gap GET, with polling fallback.
import { hash32, toHex } from './codec.ts'
import { PatchReadError, classifyPatchError } from './patches.ts'
import { encodeParams, type Params } from './protocol.ts'

export interface ReconcileTransport {
  get(wasm: Uint8Array, params: Uint8Array): Promise<Uint8Array | null>
  subscribe?(
    wasm: Uint8Array,
    params: Uint8Array,
    onNotify: () => void,
  ): Promise<() => void | Promise<void>>
}

export type ReconcileStatus = 'verified' | 'not-found' | 'offline' | 'error'

export interface ShardReconcileState<T> {
  generation: number
  status: ReconcileStatus
  records: T[]
  /** Hex BLAKE3 root of the encoded state bytes when verified; null otherwise. */
  root: string | null
  source: 'initial' | 'gap' | 'notification' | 'poll'
  error?: string
}

export interface ReconcileOptions<T> {
  transport: ReconcileTransport
  wasm: Uint8Array
  params: Params
  /** Decode and validate the full shard state; must throw on malformed/invalid records. */
  decode: (bytes: Uint8Array, params: Params) => T[] | Promise<T[]>
  onState: (state: ShardReconcileState<T>) => void
  onError?: (error: Error, state: ShardReconcileState<T>) => void
  timeoutMs?: number
  retries?: number
  retryDelayMs?: number
  pollIntervalMs?: number
  maxPollIntervalMs?: number
  /** Optional periodic GET reconcile even while subscribed. */
  periodicIntervalMs?: number
  /** Optional cap on polling iterations (undefined = unbounded while handle is open). */
  maxPolls?: number
}

export interface ShardReconcileHandle<T> {
  readonly generation: number
  readonly mode: 'subscribe' | 'poll'
  stop(): Promise<void>
  reconcileNow(): Promise<ShardReconcileState<T> | null>
}

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    ;(timer as { unref?: () => void }).unref?.()
  })
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) return promise
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PatchReadError('timeout', `Shard GET timeout after ${ms}ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

export async function openShardReconcile<T>(
  options: ReconcileOptions<T>,
): Promise<ShardReconcileHandle<T>> {
  const paramBytes = encodeParams(options.params)
  const timeoutMs =
    Number.isFinite(options.timeoutMs) && (options.timeoutMs ?? 0) > 0
      ? (options.timeoutMs as number)
      : 15000
  const retries = Number.isFinite(options.retries)
    ? Math.min(8, Math.max(0, Math.floor(options.retries as number)))
    : 2
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 50)
  const pollIntervalMs = Math.max(1, options.pollIntervalMs ?? 1000)
  const maxPollIntervalMs = Math.max(pollIntervalMs, options.maxPollIntervalMs ?? 30000)
  const periodicIntervalMs =
    options.periodicIntervalMs !== undefined && options.periodicIntervalMs > 0
      ? options.periodicIntervalMs
      : undefined
  const maxPolls =
    options.maxPolls !== undefined && options.maxPolls >= 0
      ? Math.floor(options.maxPolls)
      : undefined

  let generation = 1
  let stopped = false
  let lastKey: string | null = null
  let lastStatus: ReconcileStatus = 'offline'
  let inFlight: Promise<ShardReconcileState<T>> | null = null
  let queued = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let unsubscribe: (() => void | Promise<void>) | null = null
  let mode: 'subscribe' | 'poll' = 'poll'
  let pollFailures = 0
  let pollCount = 0

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const deliver = (state: ShardReconcileState<T>) => {
    if (stopped || state.generation !== generation) return
    const key =
      state.status === 'verified' || state.status === 'not-found'
        ? `${state.status}:${state.root ?? ''}`
        : `${state.status}:${state.error ?? ''}`
    if (key === lastKey) return
    lastKey = key
    try {
      options.onState(state)
    } catch (error) {
      try {
        options.onError?.(error instanceof Error ? error : Error(String(error)), state)
      } catch {}
    }
    if ((state.status === 'offline' || state.status === 'error') && options.onError) {
      try {
        options.onError?.(Error(state.error ?? state.status), state)
      } catch {}
    }
  }

  const fetchOnce = async (
    source: ShardReconcileState<T>['source'],
    gen: number,
  ): Promise<ShardReconcileState<T>> => {
    let lastError: PatchReadError | null = null
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (stopped || gen !== generation) break
      let bytes: Uint8Array | null
      try {
        bytes = await withTimeout(options.transport.get(options.wasm, paramBytes), timeoutMs)
      } catch (error) {
        const classified = classifyPatchError(error)
        if (classified.kind === 'not-found')
          return { generation: gen, status: 'not-found', records: [], root: null, source }
        lastError = classified
        if (
          attempt < retries &&
          (classified.kind === 'offline' ||
            classified.kind === 'timeout' ||
            classified.kind === 'unavailable')
        ) {
          await delay(retryDelayMs)
          continue
        }
        return {
          generation: gen,
          status:
            classified.kind === 'timeout' || classified.kind === 'offline' ? 'offline' : 'error',
          records: [],
          root: null,
          source,
          error: classified.message,
        }
      }
      if (stopped || gen !== generation) break
      if (bytes === null)
        return { generation: gen, status: 'not-found', records: [], root: null, source }
      let records: T[]
      try {
        records = await options.decode(bytes, options.params)
      } catch (error) {
        return {
          generation: gen,
          status: 'error',
          records: [],
          root: null,
          source,
          error: error instanceof Error ? error.message : String(error),
        }
      }
      if (stopped || gen !== generation) break
      return {
        generation: gen,
        status: 'verified',
        records,
        root: toHex(hash32(bytes)),
        source,
      }
    }
    return {
      generation: gen,
      status: 'offline',
      records: [],
      root: null,
      source,
      error: lastError?.message ?? 'stopped',
    }
  }

  const run = (source: ShardReconcileState<T>['source']): Promise<ShardReconcileState<T>> => {
    if (inFlight) {
      queued = true
      return inFlight
    }
    const gen = generation
    let tracked: Promise<ShardReconcileState<T>>
    const body = (async () => {
      const state = await fetchOnce(source, gen)
      if (!stopped && gen === generation) {
        lastStatus = state.status
        deliver(state)
      }
      return state
    })()
    tracked = body.finally(() => {
      if (inFlight === tracked) inFlight = null
      if (!stopped && queued && gen === generation) {
        queued = false
        void run('gap').catch(() => {})
      }
    })
    inFlight = tracked
    return tracked
  }

  const schedulePoll = (ms: number, periodic: boolean) => {
    if (stopped) return
    if (!periodic && maxPolls !== undefined && pollCount >= maxPolls) return
    clearTimer()
    timer = setTimeout(() => {
      timer = null
      if (stopped) return
      void run('poll').then((state) => {
        if (stopped) return
        if (periodic) {
          schedulePoll(periodicIntervalMs ?? ms, true)
          return
        }
        pollCount++
        // shortcut: absent shards stop polling; a shard created after chunk load
        // is discovered on reload/revisit. Polling 160+ absent shard contracts
        // each costs a full Freenet GET and saturates the local node.
        if (state.status === 'not-found') return
        if (state.status === 'offline' || state.status === 'error') {
          pollFailures++
          const next = Math.min(
            maxPollIntervalMs,
            pollIntervalMs * 2 ** Math.min(pollFailures - 1, 8),
          )
          schedulePoll(next, false)
        } else {
          pollFailures = 0
          schedulePoll(pollIntervalMs, false)
        }
      })
    }, ms)
    ;(timer as { unref?: () => void }).unref?.()
  }

  // 1. Initial GET.
  await run('initial')
  if (stopped) {
    return {
      get generation() {
        return generation
      },
      mode,
      stop: async () => {},
      reconcileNow: async () => null,
    }
  }

  // 2. Subscribe when the transport supports it; absent shards cannot be
  // subscribed before cached and stop polling anyway.
  if (options.transport.subscribe && (lastStatus as ReconcileStatus) !== 'not-found') {
    try {
      const off = await options.transport.subscribe(options.wasm, paramBytes, () => {
        if (stopped) return
        void run('notification').catch(() => {})
      })
      if (stopped) {
        try {
          await off()
        } catch {}
      } else {
        unsubscribe = off
        mode = 'subscribe'
        await run('gap')
      }
    } catch {
      mode = 'poll'
      unsubscribe = null
    }
  }

  if (!stopped) {
    if (mode === 'subscribe') {
      if (periodicIntervalMs !== undefined) schedulePoll(periodicIntervalMs, true)
    } else if ((lastStatus as ReconcileStatus) !== 'not-found') {
      schedulePoll(pollIntervalMs, false)
    }
  }

  return {
    get generation() {
      return generation
    },
    get mode() {
      return mode
    },
    async stop() {
      if (stopped) return
      stopped = true
      generation++
      clearTimer()
      queued = false
      const off = unsubscribe
      unsubscribe = null
      if (off) {
        try {
          await off()
        } catch {}
      }
    },
    async reconcileNow() {
      if (stopped) return null
      return run('gap')
    },
  }
}

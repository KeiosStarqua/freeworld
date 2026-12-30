import {createWorldWorker} from './worldWorker.ts'
// One-time startup hook: creates the single framework-agnostic GameRuntime with browser
// ports (Three.js renderer, Web Audio, confirm, downloads, storage, location, websocket)
// and starts it once. React never creates the runtime inside a component.
import {
  createGameRuntime,
  type GameRenderer,
  type GameRuntime,
  type RuntimePorts,
} from '@freeworld/game-runtime'
import { createWorldRenderer, type WorldRendererOptions } from '@freeworld/renderer-three'

import { bootWebVault } from './vault.ts'

declare const FW_WS1_TERRAIN_WASM: string
declare const FW_WS1_ENTITIES_WASM: string
declare const FW_WS1_PRESENCE_WASM: string
declare const FW_WS1_TERRACE_WORLDGEN_WASM: string
declare const FW_WS1_TERRACE_ENGINE_WASM: string

let soundCtx: AudioContext | null = null

function chimePort(notes: readonly number[]): void {
  const Ctor =
    window.AudioContext ??
    (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return
  soundCtx ??= new Ctor()
  const ctx = soundCtx
  for (const [i, hz] of notes.entries()) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    const start = ctx.currentTime + i * 0.07
    osc.frequency.value = hz
    gain.gain.setValueAtTime(0.045, start)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.41)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(start)
    osc.stop(start + 0.42)
  }
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function saveFile(data: string, filename: string): void {
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(anchor.href), 5000)
}

function base64Bytes(value: string): Uint8Array | null {
  if (!value) return null
  try {
    return Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

function ws1Ports(): RuntimePorts['ws1'] | undefined {
  const game = base64Bytes(typeof FW_WS1_GAME_WASM === 'undefined' ? '' : FW_WS1_GAME_WASM)
  const engine = base64Bytes(typeof FW_WS1_ENGINE_WASM === 'undefined' ? '' : FW_WS1_ENGINE_WASM)
  const worldgen = base64Bytes(
    typeof FW_WS1_WORLDGEN_WASM === 'undefined' ? '' : FW_WS1_WORLDGEN_WASM,
  )
  const terrain = base64Bytes(
    typeof FW_WS1_TERRAIN_WASM === 'undefined' ? '' : FW_WS1_TERRAIN_WASM,
  )
  const entities = base64Bytes(
    typeof FW_WS1_ENTITIES_WASM === 'undefined' ? '' : FW_WS1_ENTITIES_WASM,
  )
  const presence = base64Bytes(
    typeof FW_WS1_PRESENCE_WASM === 'undefined' ? '' : FW_WS1_PRESENCE_WASM,
  )
  const terraceWorldgen = base64Bytes(
    typeof FW_WS1_TERRACE_WORLDGEN_WASM === 'undefined' ? '' : FW_WS1_TERRACE_WORLDGEN_WASM,
  )
  const terraceEngine = base64Bytes(
    typeof FW_WS1_TERRACE_ENGINE_WASM === 'undefined' ? '' : FW_WS1_TERRACE_ENGINE_WASM,
  )
  if (!game || !engine || !worldgen) return undefined
  return {
    gameContractWasm: game,
    engineWasm: engine,
    worldgenWasm: worldgen,
    ...(terrain ? { terrainWasm: terrain } : {}),
    ...(entities ? { entityWasm: entities } : {}),
    ...(presence ? { presenceContractWasm: presence } : {}),
    ...(terraceWorldgen ? { terraceWorldgenWasm: terraceWorldgen } : {}),
    ...(terraceEngine ? { terraceEngineWasm: terraceEngine } : {}),
    worker: createWorldWorker(worldgen),
  }
}

export function browserPorts(): RuntimePorts {
  const ws1 = ws1Ports()
  return {
    worldMode: ws1 ? 'ws1' : 'v1',
    ...(ws1 ? { ws1 } : {}),
    storage: safeStorage(),
    clock: {
      now: () => Date.now(),
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (id) => window.clearTimeout(id as number),
      setInterval: (fn, ms) => window.setInterval(fn, ms),
      clearInterval: (id) => window.clearInterval(id as number),
    },
    location: {
      pathname: window.location.pathname,
      protocol: window.location.protocol,
      host: window.location.host,
      search: window.location.search,
    },
    window,
    matchMedia: (q) => (window.matchMedia ? window.matchMedia(q) : null),
    websocket: {
      BroadcastChannel:
        typeof globalThis.BroadcastChannel !== 'undefined'
          ? globalThis.BroadcastChannel
          : undefined,
    },
    createRenderer: ({ container, runtime: engineRuntime, onChange, stream }) =>
      // renderer-three implements the runtime renderer port; its stats.frame type is looser.
      createWorldRenderer({
        canvas: container as HTMLCanvasElement,
        runtime: { engine: engineRuntime.engine },
        onChange,
        ...(stream
          ? {
              stream: stream as unknown as NonNullable<WorldRendererOptions['stream']>,
            }
          : {}),
      }) as unknown as GameRenderer,
    sound: chimePort,
    confirm: (message) => window.confirm(message),
    download: (data, filename) => saveFile(data, filename),
  }
}

export function bootstrap(): GameRuntime {
  document.documentElement.dataset.shell = 'vite'
  const ports = browserPorts()
  const runtime = createGameRuntime({ ports })
  // Single start call; StrictMode remounts reuse this same runtime instance.
  // In a Freenet website container the opaque sandbox has no Web Storage, so
  // the traveler identity comes from the encrypted vault contract instead.
  void (async () => {
    let vaultError: string | null = null
    try {
      const { vault, error } = await bootWebVault()
      vaultError = error
      if (vault) {
        ports.session = {
          ...(ports.session || {}),
          identity: vault.identity,
          persistIdentity: (identity) => {
            ports.session = { ...(ports.session || {}), identity }
            return vault.save(identity)
          },
          volatileShared: true,
        }
      }
    } catch (error) {
      vaultError = error instanceof Error ? error.message : String(error)
    }
    await runtime.start()
    if (vaultError) runtime.notice(vaultError, true)
  })().catch((error) => {
    console.error(error)
  })
  return runtime
}

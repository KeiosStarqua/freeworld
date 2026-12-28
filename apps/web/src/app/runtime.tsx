// React bridge to the single framework-agnostic GameRuntime created in app/bootstrap.
// Components read runtime state through these hooks and call runtime.commands.* only;
// they never touch the engine or durable store directly.
import type { GameRuntime, RuntimeState } from '@freeworld/game-runtime'
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
} from 'react'
import { useStore } from 'zustand'

const RuntimeContext = createContext<GameRuntime | null>(null)

export function RuntimeProvider({
  runtime,
  children,
}: {
  runtime: GameRuntime
  children: ReactNode
}) {
  const disposeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (disposeTimer.current !== null) {
      clearTimeout(disposeTimer.current)
      disposeTimer.current = null
    }
    return () => {
      // StrictMode runs setup/cleanup twice in development; defer disposal so a
      // synchronous remount keeps the one runtime alive, while a real unmount disposes it.
      disposeTimer.current = setTimeout(() => {
        disposeTimer.current = null
        runtime.dispose()
      }, 0)
    }
  }, [runtime])

  return <RuntimeContext.Provider value={runtime}>{children}</RuntimeContext.Provider>
}

export function useRuntime(): GameRuntime {
  const runtime = useContext(RuntimeContext)
  if (!runtime) throw new Error('useRuntime must be used inside RuntimeProvider')
  return runtime
}

// Subscribing to the state object (not the selector result) keeps selectors that derive
// new objects safe under zustand v5 / useSyncExternalStore, and re-renders on any runtime change.
export function useRuntimeStore<T>(selector: (state: RuntimeState) => T): T {
  const runtime = useRuntime()
  const state = useStore(runtime.store)
  return selector(state)
}

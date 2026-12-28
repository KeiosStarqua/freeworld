import { RouterProvider } from '@tanstack/react-router'
import type { GameRuntime } from '@freeworld/game-runtime'
import { LoadingScreen } from '../screens/LoadingScreen.tsx'
import { router } from './router.ts'
import { RuntimeProvider, useRuntimeStore } from './runtime.tsx'

function BootOverlay() {
  const status = useRuntimeStore((s) => s.status)
  const error = useRuntimeStore((s) => s.error)
  if (status === 'ready') return null
  return <LoadingScreen error={status === 'error' ? error : null} />
}

export function AppProviders({ runtime }: { runtime: GameRuntime }) {
  return (
    <RuntimeProvider runtime={runtime}>
      <RouterProvider router={router} />
      <BootOverlay />
    </RuntimeProvider>
  )
}

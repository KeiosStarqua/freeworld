import { RouterProvider } from '@tanstack/react-router'
import { router } from './router.ts'

export function AppProviders() {
  return <RouterProvider router={router} />
}

import { createHashHistory, createRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen.ts'

// Hash history: Freenet serves the page under /v1/contract/web/<key>/ with no server rewrites,
// and file:// has no server at all, so routes live in the fragment (#/play/<id>).
export const router = createRouter({
  routeTree,
  history: createHashHistory(),
  defaultPreload: 'intent',
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

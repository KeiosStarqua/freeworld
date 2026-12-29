import { createBrowserHistory, createRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen.ts'

// Hash history: Freenet serves the page under /v1/contract/web/<key>/ with no server rewrites,
// and file:// has no server at all, so routes live in the fragment (#/play/<id>).
// The identity vault capability also lives in the fragment (#vault=k.<token>) and must not
// be parsed as an app route path (only #/... and route hashes are routes).
export const router = createRouter({
  routeTree,
  history: createBrowserHistory({
    parseLocation: () => {
      const hash = window.location.hash
      const search = window.location.search
      const vaultFragment = hash.startsWith('#vault=')
      let hashIndex = hash.indexOf('#', 1)
      if (hashIndex < 0) hashIndex = hash.length
      const raw = hash ? hash.slice(1, hashIndex) : '/'
      const pathname = vaultFragment || !raw ? '/' : raw
      const routeHash = vaultFragment ? hash : hash.slice(hashIndex)
      return {
        href: pathname + search + routeHash,
        pathname,
        search,
        hash: routeHash,
        state: window.history.state,
      }
    },
    createHref: (href) => `${window.location.pathname}${window.location.search}#${href}`,
  }),
  defaultPreload: 'intent',
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

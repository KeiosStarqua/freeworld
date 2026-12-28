# tests/e2e/

## Purpose

Playwright browser baseline for FreeWorld. The specs run against the built `artifacts/web/` bundle (legacy ES-module build) and the same specs run against the React/Vite build in `artifacts/web-vite/` by setting `FW_WEB_DIR`. They pin the behaviours the rewrite must keep: no console errors, solo start chooser, WebGL canvas/HUD mount, keyboard movement render loop, Pack/Map/Profile/Traveler panels, solo chat "This device" tab, click-dismissable solo local-node notice, and IndexedDB persistence across reload.

## Ownership

- `../../playwright.config.ts` — Playwright config: dynamic free port (never 7509/7510), Chromium channel with SwiftShader args, single worker, failure artifacts under `tests/e2e/.output/`, starts `scripts/dev/serve.ts` with `FW_PORT` and the inherited `FW_WEB_DIR`.
- `serve-port.ts` — legacy preload that mapped the old hardcoded 8080 port to `FW_E2E_PORT`; no longer used now that `scripts/dev/serve.ts` reads `FW_PORT`/`FW_WEB_DIR`.
- `selectors.ts` — the selector / `data-testid` contract and baseline visible-text constants shared by specs and the React rewrite.
- `baseline.spec.ts` — the behaviour baseline specs.

## Local Contracts

- `selectors.ts` is authoritative: every selector matches both the legacy DOM hook and the React `data-testid`; React screens must render the `TEST_IDS` values listed in `docs/architecture/frontend.md` and keep accessible names/text from `packages/ui/src/strings.ts`.
- Do not add query strings to spec URLs: `scripts/dev/serve.ts` only routes exact `/`, `/world.js`, `/world.css`.
- Run the React build with `FW_WEB_DIR=artifacts/web-vite pnpm exec playwright test`; default (unset) serves `artifacts/web/`. `scripts/dev/serve.ts` also accepts `FW_PORT`/`PORT` (default 8080).
- Tests use fresh Playwright contexts (fresh IndexedDB/localStorage) per test; the persistence spec reloads the same page and asserts the `freeworld-v2-*-solo` database identity/name survive.
- The static dev server has no favicon; `collectErrors` ignores only the browser-generated `/favicon.ico` 404 console error. Any other console error or `pageerror` fails the baseline.
- Screenshots/traces are failure artifacts under `tests/e2e/.output/` (gitignored, never committed). `test:e2e:update` is reserved for future snapshot updates.
- Rebuild `artifacts/web` before running legacy if stale: `node scripts/build/build.ts` (or `pnpm build`, heavy — run through pueue). Rebuild `artifacts/web-vite` with `pnpm run build:vite` (heavy — pueue).
- Playwright is heavy and uses software WebGL (SwiftShader): run it through pueue per repo rules, and ensure no Chromium processes remain afterwards (`pgrep -af 'chrom.*--headless|chromium-headless'`).

## Work Guidance

- Add one spec assertion per new baseline behaviour instead of broad snapshots; keep the tests running on both legacy and React builds until the cutover removes the legacy hooks.
- Do not weaken failing assertions to make the current build pass; fix the build or report the regression.
- When a `data-testid` or stable label changes, update `selectors.ts` and `docs/architecture/frontend.md` together.

## Verification

- `pnpm test:e2e` (or `npx playwright test` / `just test-e2e`) — full baseline suite against `artifacts/web/`.
- `FW_WEB_DIR=artifacts/web-vite pnpm exec playwright test` — same suite against the React build (9 passed after R0 + features landing).
- `pnpm check:arch` / `node --test tests/architecture/depcruise.test.ts` — static import-boundary checks that complement these runtime specs.

## Child DOX Index

No child documents.

# tests/e2e/

## Purpose

Playwright browser baseline for FreeWorld. The specs run against the built React/Vite `artifacts/web/` bundle (override the directory with `FW_WEB_DIR`). They pin the behaviours the rewrite must keep: no console errors, auto-entry into the world (no blocking start chooser/welcome form), WebGL canvas/HUD mount, keyboard movement render loop, Pack/Map/Profile/Traveler panels, optional setup sheet from Profile, solo chat "This device" tab, no solo multiplayer nag toast, and solo in-memory state with no IndexedDB databases.

## Ownership

- `../../playwright.config.ts` — Playwright config: dynamic free port (never 7509/7510), Chromium channel with SwiftShader args, single worker, failure artifacts under `tests/e2e/.output/`, starts `scripts/dev/serve.ts` with `FW_PORT` and the inherited `FW_WEB_DIR`.
- `selectors.ts` — the selector / `data-testid` contract and baseline visible-text constants shared by specs and the React rewrite.
- `baseline.spec.ts` — the behaviour baseline specs (12 tests, including local Map style/lighting/detail radio switch + reset and experimental solo terrace test-world enter/leave).
- `gameplay.spec.ts` — authoritative gameplay panel smoke (Pack/Map/Village/Market/Worlds editor read-only state) with zero console/page errors.

## Local Contracts

- `selectors.ts` is authoritative: selectors prefer the React `data-testid` (legacy id fallbacks remain); screens must render the `TEST_IDS` values listed in `docs/architecture/frontend.md` and keep accessible names/text from `packages/ui/src/strings.ts`.
- Do not add query strings to spec URLs: `scripts/dev/serve.ts` only routes exact `/`, `/world.js`, `/world.css`.
- `pnpm run test:e2e` serves `artifacts/web/` (override with `FW_WEB_DIR`); `scripts/dev/serve.ts` also accepts `FW_PORT`/`PORT` (default 8080).
- Tests use fresh Playwright contexts (fresh localStorage) per test; the solo state spec asserts no `freeworld-*` IndexedDB databases are created.
- The static dev server has no favicon; `collectErrors` ignores only the browser-generated `/favicon.ico` 404 console error. Any other console error or `pageerror` fails the baseline.
- Screenshots/traces are failure artifacts under `tests/e2e/.output/` (gitignored, never committed). `test:e2e:update` is reserved for future snapshot updates.
- Rebuild `artifacts/web` before running e2e if stale: `pnpm build` (heavy — run through pueue).
- Playwright is heavy and uses software WebGL (SwiftShader): run it through pueue per repo rules, and ensure no Chromium processes remain afterwards (`pgrep -af 'chrom.*--headless|chromium-headless'`).

## Work Guidance

- Add one spec assertion per new baseline behaviour instead of broad snapshots.
- Do not weaken failing assertions to make the current build pass; fix the build or report the regression.
- When a `data-testid` or stable label changes, update `selectors.ts` and `docs/architecture/frontend.md` together.

## Verification

- `pnpm test:e2e` (or `npx playwright test` / `just test-e2e`) — full baseline suite against `artifacts/web/`.
- `pnpm run test:e2e` — 13 specs (12 baseline incl. terrace test world + gameplay panels) pass on the React build (run via pueue).
- `pnpm check:arch` / `node --test tests/architecture/depcruise.test.ts` — static import-boundary checks that complement these runtime specs.

## Child DOX Index

No child documents.

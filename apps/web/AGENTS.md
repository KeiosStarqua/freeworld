# apps/web/

## Purpose

Playable FreeWorld browser application. It wires the client packages into a single esbuild bundle (`artifacts/web/` and standalone `artifacts/web/FreeWorld.html`).

## Ownership

- `index.html` — legacy application shell markup (esbuild pipeline, untouched while the Vite shell migrates).
- `src/main.js` — legacy esbuild entry; mounts the imperative DOM view (`src/legacy/**`). Game state, projections, gameplay/network/safety/chat logic live in `@freeworld/game-runtime` (`packages/game-runtime`).
- `src/legacy/dom.js` — legacy DOM/HTML helpers; `src/legacy/view.js` — DOM rendering, form inputs, canvas/pointer/keyboard listeners and runtime port injection. It only calls `runtime.commands.*` and reads `runtime.store`/selectors.
- `src/icons.js` — legacy inline icons.
- `src/styles/world.css` — shared styles; also imported by the Vite shell's `src/styles/tailwind.css`.
- Vite shell (parallel migration, outputs `artifacts/web-vite/`): `app.html` (Vite entry), `vite.config.ts`, `globals.d.ts`, `src/main.tsx`, `src/app/` (`bootstrap.ts`, `providers.tsx`, `router.ts`, generated `routeTree.gen.ts`), `src/routes/` (TanStack file routes), `src/screens/` (placeholder screens), `src/styles/tailwind.css` (Tailwind 4 + tokens ported from `world.css`, `world.css` imported unchanged).
- It consumes packages: `@freeworld/game-runtime` (framework-agnostic session/store/commands), `@freeworld/world-client` (store/sync), `@freeworld/freenet-client` (network), `@freeworld/renderer-three` (scene/art/render; injected into the runtime as a port), `@freeworld/wasm-bindings` (WASM/signing), `@freeworld/identity` (passport), `@freeworld/motion`, `@freeworld/chat-client`, `@freeworld/safety`, `@freeworld/encounters`, `@freeworld/ui`.

## Local Contracts

- The browser runs shared rules via `artifacts/wasm/engine.wasm` (currently preserved v1 baseline); never duplicate durable game-rule logic in JS. v2 Rust authority is uncompiled here; P08/P10/P11 UI panels are previews with durable mutation/reward/contribution controls disabled.
- Solo mode must keep working without a socket; shared play must verify and replay incoming packets before rendering/persisting; reject unauthenticated/invalid packets and tolerate bad stored rows on reload.
- UI text is escaped for display; signed action messages stay within documented limits. Personal preferences/reports stay local and never enter replicated saves/exports.
- Solo sessions auto-show a persistent, click-dismissable notice to host a local node (`bash play-freenet.sh`) for multiplayer; shared sessions do not show it.
- Hosted shared sessions (Freenet-served page) skip the start chooser and enter the world directly; solo/local pages still show it first (reachable later from Profile).
- New namespace/opt-in: v2 saves use `freeworld-v2-*`; legacy v1 events are read-only and opened only with explicit opt-in; map import requires explicit confirmation; staged restore commits identity atomically and resumes outbox.
- Chat is ephemeral and never enters rules/WASM, outbox, saves, exports or roots; World tab uses contract `contracts/world-chat/` (key `FW_CHAT_KEY`) plus a This-device tab; no offline queue.
- Presence is separate from durable state/roots; local-only presence fallback unless a separate transport is injected.

## Work Guidance

- Keep UI aligned with Apple HIG principles and use Phosphor icons only.
- Legacy client: plain ES modules bundled by esbuild (`src/main.js` -> `src/legacy/view.js`). Do not touch the legacy pipeline while migrating; keep it green. Browser APIs and the Three.js renderer are wired as `RuntimePorts` in `legacy/view.js`; never add DOM queries or rules to `packages/game-runtime`. See `docs/architecture/game-runtime.md` for the runtime API and legacy→React feature map.
- `tests/ui/ui-surface.test.mjs` reads `apps/web/src/main.js` for integration markers and dynamic element ids (`big`, `restore`, `passphrase`); keep the small compatibility comment block in `main.js` or the test fails.
- Vite shell: React 19 + TS + Vite + TanStack Router hash history (`createHashHistory()`, no server rewrites, works from `file://` and Freenet `/v1/contract/web/<key>/`), `autoCodeSplitting: false`. Tokens live in `src/styles/tailwind.css` `@theme`; keep `world.css` importable. Generated `src/app/routeTree.gen.ts` is written by router-plugin without `@ts-nocheck` (configured via `routeTreeFileHeader`).
- Update labels here and in `packages/ui/src/strings.js` whenever a resource or action changes in `contracts/legacy-world/src/`.
- Rebuild after edits: `pnpm build` (legacy esbuild -> `artifacts/web/` and `artifacts/web/FreeWorld.html`). For the Vite shell: `npm run build:vite` -> `artifacts/web-vite/{index.html,world.js,world.css,FreeWorld.html}` (same constants/key validation/banner/escaping as legacy; deterministic; supports `FW_RELEASE`). `npm run dev:vite` serves `/` as a redirect to `/app.html`; app.html is the Vite entry because legacy `index.html` stays present.
- Never add Node-only imports to browser code; `packages/world-client/src/sync/atomic-file.js` is Node/host-map only.
- Legacy URL flags (`fwtest`, `denyStorage`, `lang`, `sample`) live in `location.search` in `src/main.js`; there is no legacy `location.hash` usage. New shell routes use the hash fragment, so do not put state in raw hash segments; see `docs/architecture/vite-shell.md`.

## Verification

- `pnpm build` — esbuild bundle must succeed.
- `npm run build:vite` — Vite shell build succeeds; two runs byte-identical; `npx tsc -p tsconfig.json` reports 0 errors under `apps/web/`. Hash routes verified from `file://` and static Freenet-path URL in headless Chromium.
- `bash scripts/release/build-clean.sh` — two clean builds must match repo artifacts.
- `pnpm start` — local static server at http://127.0.0.1:8080/ serving `artifacts/web/`.
- `pnpm test:all` — full Node/JS mirror suite; `pnpm test` — v1 rules.
- `bash scripts/freenet/test-chat-node.sh` — World channel on an isolated local node (needs `freenet`/`fdev`).
- `tests/browser.py` / Playwright browser session — Playwright absent here; **UNTESTED/BLOCKED**.

## Child DOX Index

Package-level docs live under `packages/*/AGENTS.md`.

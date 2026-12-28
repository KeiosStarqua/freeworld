# apps/web/

## Purpose

Playable FreeWorld browser application. It wires the client packages into a single esbuild bundle (`artifacts/web/` and standalone `artifacts/web/FreeWorld.html`), with a parallel React/TS/Vite shell (`artifacts/web-vite/`) under migration.

## Ownership

- `index.html` — legacy application shell markup (esbuild pipeline, untouched while the Vite shell migrates).
- `src/main.ts` — legacy esbuild entry; mounts the imperative DOM view (`src/legacy/**`). Game state, projections, gameplay/network/safety/chat logic live in `@freeworld/game-runtime` (`packages/game-runtime`).
- `src/legacy/dom.ts` — legacy DOM/HTML helpers; `src/legacy/view.ts` — DOM rendering, form inputs, canvas/pointer/keyboard listeners and runtime port injection. It only calls `runtime.commands.*` and reads `runtime.store`/selectors.
- `src/icons.ts` — legacy inline icons.
- `src/styles/world.css` — shared styles; also imported by the Vite shell's `src/styles/tailwind.css`.
- Vite shell (parallel migration, outputs `artifacts/web-vite/`): `app.html` (Vite entry), `vite.config.ts`, `globals.d.ts`, `src/main.tsx`, `src/app/` (`bootstrap.ts` runtime creation + browser ports, `runtime.tsx` `RuntimeProvider`/`useRuntime`/`useRuntimeStore`, `providers.tsx` router + boot overlay, `router.ts`, generated `routeTree.gen.ts`), `src/routes/` (hash-history file routes `/`, `/menu`, `/play/$worldId`, `/worlds`, `/character`, `/settings`), `src/screens/` (`GameScreen`, `MainMenu`, `WorldSelection`, `LoadingScreen`, plus re-exported `SettingsScreen`/`CharacterScreen`), `src/widgets/` (`game-canvas`, `hud`, `hotbar` hints/stick, `menu-bar`, `minimap`, `side-panel`, `toast`, `start-chooser` + welcome form, `network-status`, `corrections`, `key-capture`), `src/features/` (feature panels/screens, see `src/features/AGENTS.md`), `src/styles/tailwind.css` (Tailwind 4 + tokens ported from `world.css`, `world.css` imported unchanged).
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
- Legacy client: plain modules bundled by esbuild (`src/main.ts` -> `src/legacy/view.ts`). Do not touch the legacy pipeline while migrating; keep it green. Browser APIs and the Three.js renderer are wired as `RuntimePorts` in `legacy/view.ts`; the Vite shell creates the one runtime in `src/app/bootstrap.ts` (same ports: renderer factory, Web Audio, confirm, download, storage, location, websocket). Never add DOM queries or rules to `packages/game-runtime`.
- `tests/ui/ui-surface.test.ts` reads `apps/web/src/main.ts` for integration markers and dynamic element ids (`big`, `restore`, `passphrase`); keep the small compatibility comment block in `main.ts` or the test fails.
- Vite shell: React 19 + TS + Vite + TanStack Router hash history (`createHashHistory()`, no server rewrites, works from `file://` and Freenet `/v1/contract/web/<key>/`), `autoCodeSplitting: false`. Tokens live in `src/styles/tailwind.css` `@theme`; keep `world.css` importable. Generated `src/app/routeTree.gen.ts` is written by router-plugin without `@ts-nocheck` (configured via `routeTreeFileHeader`).
- Runtime/React boundary: `src/app/runtime.tsx` exports `RuntimeProvider`, `useRuntime`, `useRuntimeStore`; `useRuntimeStore` subscribes to the state object and applies the selector locally so zustand v5 selectors returning derived objects never loop. Components call `runtime.commands.*` only, never the engine or durable store. Features import context hooks from `../../app/runtime.tsx` per contract (see `docs/architecture/frontend.md`).
- React markup keeps legacy ids/classes (`#game`, `#hud`, `#bar`, `#panel`, `#start`, `#welcome`, `#toast`, `#chat`, `#mapButton`, `#big`, `#mini`) plus the `data-testid` contract in `tests/e2e/selectors.ts`; side panel maps `activePanel` to the feature panel (Traveler, Profile, Pack, Craft, Build, Village, Market, Map, Worlds, Workshop, Journal, Guide). Global keydown lives in `widgets/key-capture` and forwards to `commands.handleKeyDown`.
- Update labels here and in `packages/ui/src/strings.ts` whenever a resource or action changes in `contracts/legacy-world/src/`.
- Rebuild after edits: `pnpm build` (legacy esbuild -> `artifacts/web/` and `artifacts/web/FreeWorld.html`). For the Vite shell: `npm run build:vite` -> `artifacts/web-vite/{index.html,world.js,world.css,FreeWorld.html}` (same constants/key validation/banner/escaping as legacy; deterministic; supports `FW_RELEASE`). `npm run dev:vite` serves `/` as a redirect to `/app.html`; app.html is the Vite entry because legacy `index.html` stays present.
- Never add Node-only imports to browser code; `packages/world-client/src/sync/atomic-file.ts` is Node/host-map only.
- Legacy URL flags (`fwtest`, `denyStorage`, `lang`, `sample`) live in `location.search` in `src/main.ts`; there is no legacy `location.hash` usage. New shell routes use the hash fragment, so do not put state in raw hash segments; see `docs/architecture/vite-shell.md`.

## Verification

- `pnpm build` — esbuild bundle must succeed.
- `pnpm run build:vite` — Vite shell build succeeds; two runs byte-identical; `npx tsc -p tsconfig.json` reports 0 errors under `apps/web/src/{app,shared,widgets,screens,routes,main.tsx}`.
- `bash scripts/release/build-clean.sh` — two clean builds must match repo artifacts.
- `pnpm start` — local static server at http://127.0.0.1:8080/ serving `artifacts/web/`; `FW_WEB_DIR=artifacts/web-vite FW_PORT=<port> pnpm start` serves the React build.
- `pnpm test:all` — full Node/JS mirror suite; `pnpm test` — v1 rules.
- `FW_WEB_DIR=artifacts/web-vite pnpm exec playwright test` — Playwright e2e baseline against `artifacts/web-vite/` (all 9 specs pass as of the React shell + feature landing; run via pueue, kill headless browsers after).
- `bash scripts/freenet/test-chat-node.sh` — World channel on an isolated local node (needs `freenet`/`fdev`).

## Child DOX Index

- `src/features/AGENTS.md` — feature-panel public surfaces, runtime-hook import contract and per-feature docs.
- Package-level docs live under `packages/*/AGENTS.md`.

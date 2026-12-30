# apps/web/

## Purpose

Playable FreeWorld browser application. It wires the client packages into a single React/TS/Vite bundle (`artifacts/web/` and standalone `artifacts/web/FreeWorld.html`).

## Ownership

- `src/shared/` — leaf layer (`AGENTS.md` inside): `styles/world.css` and the Vite shell's `styles/tailwind.css`. Nothing under `shared/` may import features, widgets, screens, routes or app.
- React/TS/Vite app (outputs `artifacts/web/`): `app.html` (Vite entry), `vite.config.ts`, `globals.d.ts`, `src/main.tsx`, `src/app/` (`bootstrap.ts` runtime creation + browser ports, `vault.ts` encrypted identity vault bootstrap/saves, `runtime.tsx` `RuntimeProvider`/`useRuntime`/`useRuntimeStore`, `providers.tsx` router + boot overlay, `router.ts`, generated `routeTree.gen.ts`), `src/routes/` (hash-history file routes `/`, `/menu`, `/play/$worldId`, `/worlds`, `/character`, `/settings`), `src/screens/` (`GameScreen`, `MainMenu`, `WorldSelection`, `LoadingScreen`, plus re-exported `SettingsScreen`/`CharacterScreen`), `src/widgets/` (`game-canvas`, `hud` goal card, `hotbar` hints/stick, `menu-bar`, `minimap`, `side-panel`, `toast`, `start-chooser` optional setup sheet, `network-status` save pill, `corrections`, `key-capture`), `src/features/` (feature panels/screens including `combat/`, see `src/features/AGENTS.md`), `src/shared/styles/tailwind.css` (Tailwind 4 + tokens ported from `world.css`, `world.css` imported unchanged).
- It consumes packages: `@freeworld/game-runtime` (framework-agnostic session/store/commands), `@freeworld/world-client` (store/sync), `@freeworld/freenet-client` (network), `@freeworld/renderer-three` (scene/art/render; injected into the runtime as a port), `@freeworld/wasm-bindings` (WASM/signing), `@freeworld/identity` (passport), `@freeworld/motion`, `@freeworld/chat-client`, `@freeworld/safety`, `@freeworld/encounters`, `@freeworld/ui`.
- `src/assets/` — bundled UI thumbnails (`map-style-original.jpg`, `map-style-strata.jpg`, 320×200) shown on the Settings Map style cards; derived from the sanitized Strata evidence fixtures, imported through Vite and typed in `globals.d.ts`.

## Local Contracts

- Default world path is World Storage Protocol v1: `bootstrap.ts` passes `worldMode: 'ws1'` plus WSv1 WASM bytes (`FW_WS1_GAME_WASM`, `FW_WS1_ENGINE_WASM`, `FW_WS1_WORLDGEN_WASM`) through `RuntimePorts`; streamed terrain renders via `createStreamRenderer`. `bootstrap.ts` also creates the optional chunk-generator worker (`src/app/worldWorker.ts`) from the build-time `FW_GENERATOR_WORKER` define, alongside the renderer's inlined `FW_MESH_WORKER`; both are esbuild-single-file strings in `vite.config.ts` with main-thread fallbacks. Every traveler joins one fixed shared default open world (`resolveWorld`/`defaultWorld`; per-identity private worlds stay behind `IDENTITY_WORLDS_ENABLED = false`). Legacy v1 atlas remains reachable only through the explicit start-chooser/Worlds fallback and must show the "no longer maintained" notice.
- The browser runs shared rules via WASM (`artifacts/wasm/world-storage-engine.wasm` for WSv1; legacy `artifacts/wasm/engine.wasm` for the fallback); never duplicate durable game-rule logic in JS. v2 Rust authority is uncompiled here; P08/P10/P11 UI panels are previews with durable mutation/reward/contribution controls disabled.
- Solo mode must keep working without a socket; shared play must verify and replay incoming packets before rendering/persisting; reject unauthenticated/invalid packets and tolerate bad stored rows on reload.
- UI text is escaped for display; signed action messages stay within documented limits. Personal preferences/reports stay local and never enter replicated saves/exports.
- Solo sessions auto-show a persistent, click-dismissable notice to host a local node (`bash scripts/freenet/play-freenet.sh`) for multiplayer; shared sessions do not show it.
- Auto-entry: `runtime.start()` always enters the world directly (shared when hosted, solo/local otherwise) with a generated `Scout <id>` name and no blocking start chooser or welcome name form. Display name is editable in Profile → Traveler. The start chooser is an optional setup sheet opened from Profile (`Choose how to play`) with a close button; it keeps solo/shared/restore, collapsible session details, Reed Landing/legacy options and locale. No solo multiplayer nag toast is shown; the local-node multiplayer hint lives in Worlds.
- On a Freenet website path (`/v1/contract/web/...`) `bootstrap.ts` awaits `bootWebVault()` before `runtime.start()`: it passes the vault identity, `persistIdentity` (traveler restore updates the vault) and `volatileShared: true` into the session ports, and announces the `#vault=k.<token>` hash to the shell via `postMessage`. `FW_VAULT_WASM`/`FW_VAULT_DELEGATE_WASM` are baked from `artifacts/wasm/identity-vault*.wasm`; local/solo pages never touch the vault.
- No browser IndexedDB: `openDurableStorage` and `openWorldCache` are per-session memory; durability comes from Freenet contracts over WebSocket (`identity-vault`, `world-storage-game` / v1 atlas, `worldchat`); legacy v1 events are read-only and opened only with explicit opt-in; map import requires explicit confirmation; staged restore commits identity atomically and resumes outbox.
- Graphics controls in `ProfilePanel` (Settings, placed directly under Settings before Controls): Map style uses preview-card radio options (`Original` default with a Default tag, `Strata Surface` opt-in) showing real scene thumbnails from `src/assets/`; Local lighting is a segmented radio group (Day/Dawn/Dusk/Night); Detail is a select (auto or manual quality), with terrain status and Reset map graphics. Style/lighting/quality are local-only preferences (`fw-style` and existing keymap/quality storage), never world state; Strata is opt-in pending human visual review before becoming default. Strata view modules and contracts: `docs/architecture/strata-art-engine.md`.
- Deployed truth: the published website still serves the v1 atlas (`freeworld/v1/archipelago`, key `4JHzcwwiyor9…`, v1 `engine.wasm`); the React UI and separate `identity-vault`/`worldchat` contracts do not make it v2. Verify live `world.js` hash/embedded constants against `artifacts/web/world.js` before stating what runs; see `docs/architecture/overview.md` "Deployed runtime truth".
- Chat is ephemeral and never enters rules/WASM, outbox, saves, exports or roots; World tab uses contract `contracts/world-chat/` (key `FW_CHAT_KEY`) plus a This-device tab; no offline queue. A **Community room** link beside the chat toggle opens the external Freenet room (`HY5wV8…/#/room/FSEDE…`) in a new tab (`rel="noopener noreferrer"`); it is a plain outbound link outside the chat contract.
- Presence is separate from durable state/roots; the session heartbeat publishes signed v1 `Here` packets to the shared game log so other browsers see travelers, while the v2 `PresenceChannel` remains a same-page fallback.

## Work Guidance

- Keep UI aligned with Apple HIG principles and use Phosphor icons only.
- Vite + React 19 + TypeScript: `src/main.tsx` -> `src/app/bootstrap.ts` creates the one runtime; `src/app/runtime.tsx` exposes `RuntimeProvider`/`useRuntime`/`useRuntimeStore`. Features/widgets/screens read runtime state only through those hooks and `@freeworld/game-runtime` selectors, and mutate only through `runtime.commands.*`. Browser APIs and the Three.js renderer are wired as `RuntimePorts` in `src/app/bootstrap.ts` (`createWorldRenderer`, Web Audio, confirm, download, storage, location, websocket, matchMedia). Never add DOM queries or rules to `packages/game-runtime`.
- `tests/ui/ui-surface.test.ts` reads `apps/web/src/main.ts` for integration markers and dynamic element ids (`big`, `restore`, `passphrase`); keep the small compatibility comment block in `main.ts` or the test fails.
- Vite shell: React 19 + TS + Vite + TanStack Router hash history (`createHashHistory()`, no server rewrites, works from `file://` and Freenet `/v1/contract/web/<key>/`), `autoCodeSplitting: false`. Tokens live in `src/shared/styles/tailwind.css` `@theme`; keep `world.css` importable. Generated `src/app/routeTree.gen.ts` is written by router-plugin without `@ts-nocheck` (configured via `routeTreeFileHeader`).
- Runtime/React boundary: `src/app/runtime.tsx` exports `RuntimeProvider`, `useRuntime`, `useRuntimeStore`; `useRuntimeStore` subscribes to the state object and applies the selector locally so zustand v5 selectors returning derived objects never loop. Components call `runtime.commands.*` only, never the engine or durable store. Features import context hooks from `../../app/runtime.tsx` per contract (see `docs/architecture/frontend.md`).
- React markup keeps legacy ids/classes (`#game`, `#hud`, `#bar`, `#panel`, `#start`, `#welcome`, `#toast`, `#chat`, `#mapButton`, `#big`, `#mini`) plus the `data-testid` contract in `tests/e2e/selectors.ts`; side panel maps `activePanel` to the feature panel (Traveler, Profile, Pack, Craft, Build, Village, Market, Map, Worlds, Workshop, Journal, Guide). Global keydown lives in `widgets/key-capture` and forwards to `commands.handleKeyDown`.
- Update labels here and in `packages/ui/src/strings.ts` whenever a resource or action changes in `contracts/world/src/`.
- Rebuild after edits: `pnpm build` -> Vite build into `artifacts/web/{index.html,world.js,world.css,FreeWorld.html}` (key validation, `FW_*` defines, license/NOTICES banner, `</script` escaping, deterministic, supports `FW_RELEASE`). `pnpm run dev:vite` serves the app with HMR.
- Never add Node-only imports to browser code; `packages/world-client/src/sync/atomic-file.ts` is Node/host-map only.
- Query flags (`fwtest`, `denyStorage`, `lang`, `sample`) live in `location.search` and are read by the runtime location port. Routes use the hash fragment (`#/settings`, `#/play/<world>`), so do not put state in raw hash segments; see `docs/architecture/vite-shell.md`.

## Verification

- `pnpm build` — Vite bundle must succeed.
- `pnpm run build:vite` — Vite shell build succeeds; two runs byte-identical; `npx tsc -p tsconfig.json` reports 0 errors under `apps/web/src/{app,shared,widgets,screens,routes,main.tsx}`.
- `bash scripts/release/build-clean.sh` — two clean builds must match repo artifacts.
- `pnpm start` — local static server at http://127.0.0.1:8080/ serving `artifacts/web/`; `FW_PORT=<port> pnpm start` serves on another port.
- `pnpm test:all` — full Node/JS mirror suite; `pnpm test` — v1 rules.
- `pnpm run test:e2e` — Playwright e2e baseline against `artifacts/web/`, 11 specs incl. Graphics switch/reset (run via pueue; kill headless browsers after).
- `pnpm art:fixtures` / `node scripts/art/browser.ts` — Strata gallery/browser evidence (run via pueue).
- `bash scripts/freenet/test-chat-node.sh` — World channel on an isolated local node (needs `freenet`/`fdev`).
- `bash scripts/freenet/test-vault-node.sh` — identity vault contract PUT/GET/UPDATE/rollback on an isolated local node.

## Child DOX Index

- `src/features/AGENTS.md` — feature-panel public surfaces, runtime-hook import contract and per-feature docs.
- Package-level docs live under `packages/*/AGENTS.md`.

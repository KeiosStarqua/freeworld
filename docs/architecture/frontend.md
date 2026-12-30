# Target frontend architecture

Status: Accepted for the React/TS/Vite rewrite · Owner: frontend redesign · Date: 2026-12-29

Companion docs: `docs/architecture/monorepo.md` (package graph, contract compatibility),
`docs/architecture/game-runtime.md` (`@freeworld/game-runtime` public API, ports and state),
`docs/architecture/vite-shell.md` (parallel Vite shell until the `artifacts/web/` cutover).

## Stack and boundaries

- React 19 + TypeScript 7 + Vite 8, TanStack Router (hash history, **not** TanStack Start).
- Three.js stays imperative in `@freeworld/renderer-three`; React injects the renderer through
  the `@freeworld/game-runtime` port. No React Three Fiber.
- Zustand **vanilla** stores; Tailwind CSS 4 (tokens, custom variants and base/components layers
  in `apps/web/src/shared/styles/tailwind.css`, utility-first component markup) + Radix UI +
  Phosphor icons (`@phosphor-icons/react`). `world.css` keeps only legacy compatibility hooks.
- Rust/WASM rules in `contracts/` + `@freeworld/wasm-bindings` are unchanged and authoritative.
- React never owns the game engine: `packages/game-runtime` is framework-agnostic TypeScript
  (no React, TanStack, Three.js, DOM queries or `apps/*` imports).
- Deploy artifact stays a single self-contained `artifacts/web/FreeWorld.html` (split
  `index.html` + `world.js` + `world.css` alongside it).

## Application layers (`apps/web/src/`)

| Layer | Path | Responsibility |
| --- | --- | --- |
| App | `app/` | Composition root: bootstrap, providers, router, generated route tree. May import every layer. |
| Routes | `routes/` | TanStack Router file routes: thin wiring from URL to screens. Never imported by lower layers. |
| Screens | `screens/` | Page-level composition (game screen, menus, loading). May import widgets/features/shared. |
| Widgets | `widgets/` | Composite UI blocks owned by a page region (HUD, chat dock, side panel). |
| Features | `features/<name>/` | User-facing capabilities (pack, map, profile, chat, traveler, worlds…). Public surface only through `features/<name>/index.ts`. |
| Entities | `entities/` | Shared domain models only when real models emerge (currently unused; do not add empty folders). Never imports features or upper layers. |
| Shared | `shared/` | Leaf UI kit, hooks, formatters, selectors helpers, framework utilities and `shared/styles/` CSS. Never imports entities, features or upper layers. |

### Import rules (enforced by `.dependency-cruiser.cjs`)

Errors (fail `pnpm check:arch` and `tests/architecture/depcruise.test.ts`):

- `shared/` never imports `entities/`, `features/`, `widgets/`, `screens/`, `routes/` or `app/`.
- `entities/` never imports `features/`, `widgets/`, `screens/`, `routes/` or `app/`.
- `features/` never imports `widgets/`, `screens/`, `routes/` or `app/`.
- `features/<a>/` imports another feature only through `features/<b>/index.ts`.
- `widgets/` never imports `screens/`, `routes/` or `app/`.
- `screens/` never imports `routes/` or `app/`.
- No circular dependencies anywhere in `packages/` or `apps/`.
- Packages never import `apps/*`.
- Packages never import React / React DOM / TanStack / Radix / Phosphor libs (apps/web only).
- `packages/game-runtime` never imports React / React DOM / TanStack / Radix / Phosphor / Three
  directly, and never imports `packages/renderer-three` or `apps/*` (renderer is a port).
- `packages/protocol-types` is types/constants only: its `src/` imports nothing outside itself.
- `packages/freenet-client` is transport only: no UI, renderer, React or game layers
  (`renderer-three`, `ui`, `game-runtime`, `world-client`, `chat-client`, `apps/*`).
- `packages/renderer-three` never imports `freenet-client`, `world-client`, `chat-client`,
  `game-runtime`, `apps/*` or React-family libs.

Warn (reported now, flip to error after cleanup — existing deep imports):

- `cross-package-public-api`: packages import other packages only through `@freeworld/<pkg>` or
  `packages/<pkg>/src/index.ts`.
- `web-no-package-internals`: `apps/web` imports packages only through their public entry.

Current warn list (21 violations at 2026-12-29; baseline for the future error flip):

`cross-package-public-api`:
- `packages/chat-client/src/message.ts` → `freenet-client/src/packet.ts`, `safety/src/text.ts`
- `packages/chat-client/src/report.ts` → `safety/src/report.ts`
- `packages/chat-client/src/world.ts` → `freenet-client/src/{batch,packet,transport}.ts`
- `packages/world-client/src/store.ts` → `freenet-client/src/{batch,network,packet,transport}.ts`, `identity/src/passport.ts`, `wasm-bindings/src/core.ts`
- `packages/world-client/src/sync/index.ts` → `freenet-client/src/{batch,packet,transport}.ts`
- `packages/world-client/src/sync/map-import.ts` → `freenet-client/src/packet.ts`
- `packages/world-client/src/sync/outbox.ts` → `freenet-client/src/packet.ts`
- `packages/world-client/src/sync/presence.ts` → `freenet-client/src/packet.ts`
- `packages/world-client/src/sync/storage.ts` → `wasm-bindings/src/core.ts`
- `packages/world-client/src/sync/verify.ts` → `freenet-client/src/packet.ts`

`web-no-package-internals`:
- `apps/web/src/legacy/view.ts` → `packages/renderer-three/src/art.ts`

New packages (`packages/protocol-types`, `packages/game-runtime`) and `apps/web/src/features/*` are
covered by the same path-based rules as soon as their directories exist.

## State ownership

| Concern | Owner | Lives in / lifetime | Contract |
| --- | --- | --- | --- |
| Authoritative game rules & durable history | Rust/WASM engine through `@freeworld/wasm-bindings` + `@freeworld/world-client` store | Verified signed packets; durable state in Freenet contracts over WebSocket (`world-storage-game` / v1 atlas); per-session memory for `packets`, `heads`, `outbox`, `journal`, `meta` | Single source of truth for game rules, packet IDs, signing, economics, travel, saves. Never reimplement durable rules in TS/React; legacy v1 saves read-only with opt-in. |
| Realtime runtime | `@freeworld/game-runtime` (framework-agnostic TS; vanilla Zustand store + commands/selectors, ports for renderer/network/UI/storage) | In-memory session state; session lifecycle, interaction prompts, selection, encounter preview, chat transport wiring | Owns runtime mutations through `runtime.commands.*`; React reads via selectors. No DOM/React/Three imports; reconciler/store writes only through world-client. |
| Presentation state | React components + vanilla Zustand presentation store under `apps/web/src/{features,widgets,shared}` | Transient UI: active panel, filters, form drafts, toasts, chat dock open/tab, modal state | Reads runtime selectors and dispatches runtime commands; never writes durable state or packets directly. |
| Session memory + Freenet contracts | `@freeworld/world-client` sync storage and Freenet node WebSocket contract API | Per-session `identity`, `packets`, `heads`, `outbox`, `journal`; durable state reloaded from contracts (`identity-vault`, `world-storage-game` / v1 atlas); `forceDeny` → volatile temporary session | No browser IndexedDB; tolerate/reject bad stored/incoming rows, verify packets before replay/persist. |
| Local device preferences | `@freeworld/safety`, renderer accessibility, `apps/web` locale helpers | `localStorage` keys (`fw-locale`, `fw-keymap`, `fw-reduced-motion`, `fw-presence`, `fw-pos-*`); local only | Never replicated, never in exports/traveler/map files; personal preferences/reports stay local. |
| Ephemeral chat | `@freeworld/chat-client` + runtime chat state | Memory only, per tab (last 100 messages); World channel over contract transport, This device tabs | Never enters WASM/rules/outbox/saves/exports/roots; no offline queue; text rendered escaped. |
| Renderer | `@freeworld/renderer-three` injected imperative Three.js scene | WebGL scene, chunk/LOD/quality state; no persistent world state or networking | Reads projection passed by runtime; never imports network clients/React; owns no durable state. |

## E2E selector / data-testid contract

The baseline specs live in `tests/e2e/baseline.spec.ts` and run against `artifacts/web/` (legacy
build now, then the React build with the same specs). `tests/e2e/selectors.ts` is the single
contract; each selector accepts the legacy DOM hook **or** the React `data-testid` below.

Required `data-testid` values (React rewrite):

- Boot/shell: `boot`, `game-canvas` (WebGL canvas), `hud`, `game-menu-bar`, `side-panel`,
  `side-panel-heading`, `side-panel-body`, `side-panel-close`.
- Start/onboarding: `start-chooser` (optional setup sheet), `start-close`, `start-solo`,
  `start-shared`, `start-restore`, `start-reed`; `goal-card` (HUD next-step card). The blocking
  first-run name form was removed: the game enters with a generated `Scout <id>` name editable
  from Profile → Traveler.
- Game controls: `profile-button`, `map-button`, `menu-pack`, `menu-map`, `map-coords`,
  `bearing`, `realm`, `mode`, `toast`.
- Panels: `display-name`, `traveler-save`, `traveler-passphrase`, `map-canvas`.
- Chat: `chat-toggle`, `chat-room`, `chat-panel`, `chat-tabs`, `chat-tab-world`,
  `chat-tab-device`, `chat-log`, `chat-status`.

Semantics the specs rely on: the game auto-enters the world on load (no blocking start chooser
or name form); WebGL canvas + HUD mount with a generated `Scout <id>` name; WASD/arrow movement
updates HUD coordinates; the optional setup sheet opens from Profile ("Choose how to play") and
closes back to the game; Pack/Map/Profile panels open from the menu or profile button; Profile
exposes the "Save or restore traveler" button which opens Traveler with "Save traveler" +
passphrase input; solo chat shows the "This device" tab; solo play shows no multiplayer nag
toast (the local-node hint is in Worlds); solo state is in-memory only (no IndexedDB).
Labels come from `packages/ui/src/strings.ts` — keep them stable or update `TEXT` in
`tests/e2e/selectors.ts`. The static server maps only `/`, so specs never use query strings.

Screenshots/traces are Playwright failure artifacts under `tests/e2e/.output/` (gitignored).

## Quality tooling

- Styling: widgets/screens use Tailwind utilities with the `coarse`/`compact`/`narrow`/`tiny`/
  `short` shell variants; side-panel features use `.fw-panel` descendants and the shared
  `fw-row`/`fw-buttons`/`fw-pair`/`fw-btn-alt`/`fw-badge`/`fw-bar` components. Legacy DOM ids and
  `data-testid` hooks stay stable for e2e; do not add new rules to `world.css`.
- Biome (`biome.json`): 2 spaces, single quotes, no semicolons, trailing commas, LF, line width
  100, Tailwind CSS directives enabled; React/a11y recommended rules, `noExplicitAny` warn,
  `noDangerouslySetInnerHtml` error. Commands: `pnpm lint`, `pnpm format:check`.
  CSS entry/styles live in `apps/web/src/shared/styles/`. Existing legacy files have not been
  mass-reformatted; see the report/`biome` output for per-directory counts.
- dependency-cruiser: `pnpm check:arch` (`err-long`) and `node --test tests/architecture/depcruise.test.ts`.
- Playwright: `pnpm test:e2e` / `just test-e2e`; uses `scripts/dev/serve.mjs` on a dynamic free
  port (never 7509/7510) with Chromium + SwiftShader WebGL.
- Typecheck: `pnpm typecheck`; just recipes: `just typecheck`, `just lint`, `just check-arch`,
  `just test-e2e`.

## Implemented surfaces

Wave 2 R0 shell landed in `apps/web/src/{app,shared,widgets,screens,routes,main.tsx}`:

- `app/bootstrap.ts` — creates the one `GameRuntime` with browser ports (`createWorldRenderer`
  injected through the renderer port, Web Audio chime, `confirm`, file download, safe
  `localStorage`, `location`, window/matchMedia, `BroadcastChannel` websocket port) and calls
  `start()` once; `app/runtime.tsx` exports `RuntimeProvider`, `useRuntime`,
  `useRuntimeStore` (subscribes to the state object and applies the selector locally so zustand
  v5 derived-object selectors do not loop; StrictMode-safe deferred dispose on unmount);
  `app/providers.tsx` wraps the hash router and renders `LoadingScreen` (`data-testid="boot"`)
  until runtime status is `ready` (or error).
- Routes: `/` renders `GameScreen` (so the legacy baseline URL `/` still opens the game/start
  chooser), `/menu` renders `MainMenu`, `/play/$worldId` renders `GameScreen`, `/worlds`
  renders `WorldSelection`, `/character` and `/settings` render the feature screens.
- Widgets: `game-canvas` (plain `<canvas id="game" data-testid="game-canvas">`, attaches the
  renderer via `runtime.attachRenderer` and starts the renderer once ready),
  `hud` (`#hud`/`data-testid="hud"`, brand/worlds button, compass, goal task card, temporary
  traveler shortcut, live regions, interact prompt calling `commands.interact()`),
  `hotbar` (control hints + touch stick), `menu-bar` (`data-testid="game-menu-bar"` 8-tab bar
  with `menu-pack`/`menu-map`, utilities including `profile-button` and sound toggle) +
  `minimap` (`map-button` + `map-coords`), `side-panel` (`data-testid` side-panel/heading/body/
  close; maps `activePanel` to Traveler/Profile/Pack/Craft/Build/Village/Market/Map/Worlds/
  Workshop/Journal/Guide feature components), `toast` (`data-testid="toast"`, hold notices stay
  click-dismissable, timed notices clear after 3.4 s), `start-chooser` (optional setup sheet
  opened from Profile: `start-chooser`, `start-close`, `start-solo`, `start-shared`,
  `start-restore`, collapsible details, `start-reed`, legacy option, locale select),
  `network-status` (compact save pill for shared/pending/failures; click expands sync summary and
  reconcile/presence controls), `corrections` (bottom-center journal/retry/dismiss card), `key-capture` (global keydown wiring
  `commands.handleKeyDown` incl. editable/canvas detection and focus-chat handoff).
- `GameScreen` composes the canvas, HUD (with menu bar/hotbar/toast/corrections/network-status/
  chat dock+toggle inside `#hud`), side panel, start chooser and keyboard capture; chat lives in
  `<section id="chat">` with the R4 `ChatToggle`/`ChatDock`.
- Static server and Playwright: `scripts/dev/serve.ts` (and `serve.mjs` shim) reads `FW_WEB_DIR`
  (default `artifacts/web`) and `FW_PORT`/`FW_E2E_PORT`/`PORT` (default 8080); `playwright.config.ts`
  starts `node scripts/dev/serve.ts` with the dynamic port and inherits `FW_WEB_DIR`, so
  `FW_WEB_DIR=artifacts/web-vite pnpm exec playwright test` runs the same baseline against the
  React build. Burn-in result: 9/9 baseline specs pass on `artifacts/web-vite/`.
- Contract note: per the wave-2 hook contract, features/widgets/screens import
  `useRuntime`/`useRuntimeStore` from `apps/web/src/app/runtime.tsx`. `.dependency-cruiser.cjs`
  currently flags those imports under `features-layer-direction`, `widgets-layer-direction` and
  `screens-layer-direction` (32 error-severity violations, all pointing at that single context
  module). Allow `^apps/web/src/app/runtime\\.tsx$` as a target for those three rules (or move the
  context module into `shared/` and re-export it from `app/runtime.tsx`) to clear them.

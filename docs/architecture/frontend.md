# Target frontend architecture

Status: Accepted for the React/TS/Vite rewrite · Owner: frontend redesign · Date: 2026-12-29

Companion docs: `docs/architecture/monorepo.md` (package graph, contract compatibility),
`docs/architecture/game-runtime.md` (`@freeworld/game-runtime` public API, ports and state),
`docs/architecture/vite-shell.md` (parallel Vite shell until the `artifacts/web/` cutover).

## Stack and boundaries

- React 19 + TypeScript 7 + Vite 8, TanStack Router (hash history, **not** TanStack Start).
- Three.js stays imperative in `@freeworld/renderer-three`; React injects the renderer through
  the `@freeworld/game-runtime` port. No React Three Fiber.
- Zustand **vanilla** stores; Tailwind CSS 4 + Radix UI + Phosphor icons (`@phosphor-icons/react`).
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
| Shared | `shared/` | Leaf UI kit, hooks, formatters, selectors helpers; framework utilities. Never imports features or upper layers. |

### Import rules (enforced by `.dependency-cruiser.cjs`)

Errors (fail `pnpm check:arch` and `tests/architecture/depcruise.test.mjs`):

- `shared/` never imports `features/`, `widgets/`, `screens/`, `routes/` or `app/`.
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
- `apps/web/src/legacy/view.js` → `packages/renderer-three/src/art.ts`

New packages (`packages/protocol-types`, `packages/game-runtime`) and `apps/web/src/features/*` are
covered by the same path-based rules as soon as their directories exist.

## State ownership

| Concern | Owner | Lives in / lifetime | Contract |
| --- | --- | --- | --- |
| Authoritative game rules & durable history | Rust/WASM engine through `@freeworld/wasm-bindings` + `@freeworld/world-client` store | Verified signed packets; durable state in IndexedDB (`freeworld-v2-*` stores `packets`, `heads`, `outbox`, `journal`, `meta`); in-memory projection cache | Single source of truth for game rules, packet IDs, signing, economics, travel, saves. Never reimplement durable rules in TS/React; legacy v1 saves read-only with opt-in. |
| Realtime runtime | `@freeworld/game-runtime` (framework-agnostic TS; vanilla Zustand store + commands/selectors, ports for renderer/network/UI/storage) | In-memory session state; session lifecycle, interaction prompts, selection, encounter preview, chat transport wiring | Owns runtime mutations through `runtime.commands.*`; React reads via selectors. No DOM/React/Three imports; reconciler/store writes only through world-client. |
| Presentation state | React components + vanilla Zustand presentation store under `apps/web/src/{features,widgets,shared}` | Transient UI: active panel, filters, form drafts, toasts, chat dock open/tab, modal state | Reads runtime selectors and dispatches runtime commands; never writes durable state or packets directly. |
| Persistent IndexedDB | `@freeworld/world-client` sync storage (`freeworld-v2-<scope>` DBs, one logical writer) | Identity (`meta`), `packets`, `heads`, `outbox`, `journal`; survives reload; denied storage → volatile temporary session | Atomic transactions, tolerate/reject bad stored rows, verify packets before replay/persist. Never use other save namespaces for v2; legacy v1 untouched. |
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
- Start/onboarding: `start-chooser`, `start-solo`, `start-shared`, `start-restore`, `start-reed`,
  `welcome-form`, `welcome-name`, `welcome-submit`, `welcome-skip`.
- Game controls: `profile-button`, `map-button`, `menu-pack`, `menu-map`, `map-coords`,
  `bearing`, `realm`, `mode`, `toast`.
- Panels: `display-name`, `traveler-save`, `traveler-passphrase`, `map-canvas`.
- Chat: `chat-toggle`, `chat-panel`, `chat-tabs`, `chat-tab-world`, `chat-tab-device`,
  `chat-log`, `chat-status`.

Semantics the specs rely on: start chooser shown on local/solo loads; solo WebGL canvas + HUD
mount; WASD/arrow movement updates HUD coordinates; Pack/Map/Profile panels open from the menu
or profile button; Profile exposes the "Save or restore traveler" button which opens Traveler
with "Save traveler" + passphrase input; solo chat shows the "This device" tab; solo local-node
notice (`Play multiplayer: host a local node with bash play-freenet.sh…`) is visible and
click-dismissable; IndexedDB (`freeworld-v2-*-solo`) persists identity/name across reload.
Labels come from `packages/ui/src/strings.ts` — keep them stable or update `TEXT` in
`tests/e2e/selectors.ts`. The static server maps only `/`, so specs never use query strings.

Screenshots/traces are Playwright failure artifacts under `tests/e2e/.output/` (gitignored).

## Quality tooling

- Biome (`biome.json`): 2 spaces, single quotes, no semicolons, trailing commas, LF, line width
  100, Tailwind CSS directives enabled; React/a11y recommended rules, `noExplicitAny` warn,
  `noDangerouslySetInnerHtml` error. Commands: `pnpm lint`, `pnpm format:check`.
  Existing legacy files have not been mass-reformatted; see the report/`biome` output for
  per-directory counts.
- dependency-cruiser: `pnpm check:arch` (`err-long`) and `node --test tests/architecture/depcruise.test.mjs`.
- Playwright: `pnpm test:e2e` / `just test-e2e`; uses `scripts/dev/serve.mjs` on a dynamic free
  port (never 7509/7510) with Chromium + SwiftShader WebGL.
- Typecheck: `pnpm typecheck`; just recipes: `just typecheck`, `just lint`, `just check-arch`,
  `just test-e2e`.

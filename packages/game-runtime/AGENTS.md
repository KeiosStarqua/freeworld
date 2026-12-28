# packages/game-runtime/

## Purpose

Framework-agnostic FreeWorld game runtime extracted from the legacy imperative `apps/web/src/main.js`: session lifecycle, zustand vanilla presentation store, pure selectors, typed commands, chat/presence wiring, corrections, safety preferences, goals, local encounter preview, settings/keymap and HUD-derived state. No React, TanStack, Radix, Three.js, DOM queries or app imports; browser/renderer/network capabilities arrive through `RuntimePorts`.

## Ownership

- `src/types.ts` — `RuntimeState`, `SessionSummary`, view/renderer/chat/encounter types, `GameRenderer` structural port.
- `src/ports.ts` — `RuntimePorts` (storage, clock, crypto, websocket, location, window, matchMedia, session options, createRenderer, sound, confirm, download, onNotice).
- `src/runtime.ts` — `createGameRuntime()` and `RuntimeCommands`: wraps `@freeworld/world-client` `session()`, `@freeworld/ui` `createActionAdapter`/machines/projections, `@freeworld/safety` prefs/reports, `@freeworld/chat-client` channels and `@freeworld/encounters` local preview.
- `src/selectors.ts` — pure `(state) => value` selectors (HUD, prompt, inventory, market, progression, start, sync, safety, consent, travelers, journal, encounters, chat labels, backup reminder) and `RESOURCES`/`ITEM_DESCRIPTIONS`.
- `src/ui.ts` — typed re-export boundary for the existing pure packages (rules stay in Rust/WASM; never duplicated here).
- `src/input.ts` — remappable keymap (`fw-keymap`) and reduced-motion default matching the renderer accessibility contract.
- `src/index.ts` — public entry.

## Local Contracts

- `createGameRuntime({ ports })` is synchronous; `attachRenderer(container)` + `await start()` own boot; `dispose()` closes session/timers/renderer.
- Every gameplay command calls `createActionAdapter` / `store.act` → local WASM validation → sign → outbox → optimistic projection. Never call rules packages or duplicate Rust rules.
- Store state is serializable presentation state; the live `StoredSession` is exposed via `runtime.session` and never stored in the zustand state.
- Browser APIs are injected ports only (storage, clock, crypto, location, window, matchMedia, createRenderer, sound, confirm, download). Do not read `localStorage`, `location`, `window`, `document` or `crypto` directly.
- Notices/announcements use monotonic `seq`; `renderEpoch` bumps when a view must re-render its panel; `chat` is ephemeral and memory-only.
- Architecture boundary (`.dependency-cruiser.cjs`): runtime may compose the pure `@freeworld/ui` adapter/projections and `zustand/vanilla`, but must never import React/TanStack/Radix/Three.js, `renderer-three` or `apps/` (the renderer is the structural `GameRenderer` port; `tests/architecture/depcruise.test.mjs` enforces this).
- `tests/ui/ui-surface.test.mjs` scans `apps/web/src/main.js` for legacy integration markers; `main.js` keeps a small comment bridge and mounts `src/legacy/view.js`.

## Work Guidance

- Add new runtime behavior in `runtime.ts`/`selectors.ts` with typed command/selector signatures and update `docs/architecture/game-runtime.md`.
- Keep `packages/game-runtime` free of DOM/React/Three imports; the legacy view injects `createWorldRenderer` and DOM ports.
- When a UI section moves to React, replace legacy markup in `apps/web/src/legacy/view.js` with components reading `useStore(runtime.store, selector)` and calling `runtime.commands.*`; do not add logic to legacy view.
- Headless tests inject fake storage/clock/renderer and use the real WASM engine over volatile storage; dispose runtimes in `finally`.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^packages/game-runtime'` → 0 errors.
- `node --test tests/runtime/*.test.mjs` (headless boot/selectors/commands/dispose).
- `node --test tests/ui/*.test.mjs tests/rules.test.mjs`
- `npm run build` (legacy esbuild bundle from `apps/web/src/main.js` succeeds).

## Child DOX Index

No child documents.

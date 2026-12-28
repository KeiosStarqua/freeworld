# apps/web/

## Purpose

Playable FreeWorld browser application. It wires the client packages into a single esbuild bundle (`artifacts/web/` and standalone `artifacts/web/FreeWorld.html`).

## Ownership

- `index.html` — application shell markup.
- `src/main.js` — app state, menus, chat dock wiring, start chooser/profile disclosure, gameplay interactions, HUD, safety/economy/progression/encounter panel integration.
- `src/icons.js` — inline icons.
- `src/styles/world.css` — styles.
- It consumes packages: `@freeworld/world-client` (store/sync), `@freeworld/freenet-client` (network), `@freeworld/renderer-three` (scene/art/render), `@freeworld/wasm-bindings` (WASM/signing), `@freeworld/identity` (passport), `@freeworld/motion`, `@freeworld/chat-client`, `@freeworld/safety`, `@freeworld/encounters`, `@freeworld/ui`.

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
- The client is plain ES modules bundled by esbuild; there is no TypeScript/React layer.
- Update labels here and in `packages/ui/src/strings.js` whenever a resource or action changes in `contracts/legacy-world/src/`.
- Rebuild after edits: `npm run build` (bundles `apps/web/src/main.js` with `artifacts/wasm/engine.wasm`, `artifacts/keys/key`, `artifacts/genesis/atlas` into `artifacts/web/` and `artifacts/web/FreeWorld.html`).
- Never add Node-only imports to browser code; `packages/world-client/src/sync/atomic-file.js` is Node/host-map only.

## Verification

- `npm run build` — esbuild bundle must succeed.
- `bash scripts/release/build-clean.sh` — two clean builds must match repo artifacts.
- `npm start` — local static server at http://127.0.0.1:8080/ serving `artifacts/web/`.
- `npm run test:all` — full Node/JS mirror suite; `npm test` — v1 rules.
- `bash scripts/freenet/test-chat-node.sh` — World channel on an isolated local node (needs `freenet`/`fdev`).
- `tests/browser.py` / Playwright browser session — Playwright absent here; **UNTESTED/BLOCKED**.

## Child DOX Index

Package-level docs live under `packages/*/AGENTS.md`.

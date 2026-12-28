# src/

## Purpose

Browser client for FreeWorld: UI, rendering, local persistence, identity, sync, safety helpers, and Freenet networking.

## Ownership

- `main.js` — app state, menus, chat dock wiring, start chooser/profile disclosure, gameplay interactions, HUD, safety/economy/progression/encounter panel integration.
- `scene.js` — Three.js world rendering, camera, quality governor/settings wiring.
- `art.js` — procedural geometry and models (all art is original procedural geometry).
- `store.js` — saved world state (`freeworld-v2-*` namespace), v2 outbox/sync integration, staged traveler restore, explicit-confirmation map import, legacy v1 read-only opt-in, replay of the shared rules engine.
- `network.js` — Freenet stdlib low-level transport plus backward-compatible `connect()` facade; contract sync.
- `passport.js` — encrypted traveler identity files (PBKDF2-SHA-256, AES-256-GCM), staged restore, validation.
- `core.js`, `icons.js`, `index.html`, `world.css` — shared helpers, icons, markup, styles.
- `sync/` — P04 transport/storage/outbox/batching/presence/map-import/v2-adapter/projection/verify helpers (`sync/AGENTS.md`).
- `safety/` — P07 local preferences/visibility/moderation/report redaction/import validation (`safety/AGENTS.md`).
- `chat/` — ephemeral signed chat (validation, rate limits, bounded history, local/tab/World transports, local report helper) (`chat/AGENTS.md`).
- `motion/` — P06 movement/reach/prediction helpers (`motion/AGENTS.md`).
- `render/` — P12 chunk/LOD/quality/accessibility helpers (`render/AGENTS.md`).
- `encounters/` — P10 client encounter logic/content helpers (`encounters/AGENTS.md`).
- `ui/` — P13 action adapter, machine strings, corrections, economy/goals/encounters/progression projections (`ui/AGENTS.md`).

## Local Contracts

- The browser runs shared rules via `bin/engine.wasm` (currently preserved v1 baseline); never duplicate durable game-rule logic in JS. v2 Rust authority is uncompiled here; P08/P10/P11 UI panels are previews with durable mutation/reward/contribution controls disabled.
- Solo mode must keep working without a socket; shared play must verify and replay incoming packets (`sync/verify.js`) before rendering/persisting; reject unauthenticated/invalid packets and tolerate bad stored rows on reload.
- UI text is escaped for display; signed action messages stay within the documented limits. Personal preferences/reports stay local and never enter replicated saves/exports.
- Solo sessions auto-show a persistent, click-dismissable notice to host a local node (`bash play-freenet.sh`) for multiplayer; shared sessions do not show it.
- Hosted shared sessions (Freenet-served page) skip the start chooser and enter the world directly; solo/local pages still show it first (reachable later from Profile).
- Travelers with no saved name get a `#welcome` name prompt on entry (signed `Name` action; Skip allowed); the name can be changed later in the Profile panel (person button in the top-right utilities, key `P`), which also holds the sound setting and links to the traveler file and field guide.
- New namespace/opt-in: v2 saves use `freeworld-v2-*`; legacy v1 events are read-only and opened only with explicit opt-in; map import requires explicit confirmation for real/shared use; staged restore commits identity atomically and resumes outbox.
- Chat (`chat/`) is ephemeral and never enters rules/WASM, outbox, saves, exports or roots; solo shows a connect-to-a-node state; shared sessions get a World tab (contract `worldchat/`, key `FW_CHAT_KEY`) plus a This-device tab (same-origin tabs), with no offline queue; incoming chat is verified, throttled and filtered by local mute/block before display; HUD chat is toggled with `T`/Enter (movement suspended while typing).
- Presence is separate from durable state/roots; current browser uses local-only presence fallback unless a separate transport is injected; no authoritative presence clock; age by local receipt, 15 s stale/1 hz sweep.
- Renderer batches repeated scenery and adds detail near the player; keep it usable on desktop WebGL 2. Quality/accessibility/remap helpers exist; physical mobile/browser evidence remains UNTESTED.

## Work Guidance

- Keep UI aligned with the Apple HIG principles and use Phosphor icons only.
- The client is plain ES modules bundled by esbuild; there is no TypeScript/React layer.
- Update labels here whenever a resource or action changes in `rules/`.
- Rebuild after edits: `npm run build` (bundles `src/main.js` with `bin/engine.wasm`, `bin/key`, `bin/atlas` into `dist/` and `FreeWorld.html`). P16 rebuilds are recorded in `evidence/P16/`.
- Never add Node-only imports to browser code; `sync/atomic-file.js` is Node/host-map only.

## Verification

- `npm run build` — esbuild bundle must succeed (Node v22.23.4 here; Node 24 baseline).
- `bash scripts/release/build-clean.sh` — two clean builds must match repo artifacts.
- `npm start` — local static server at http://127.0.0.1:8080/ for manual/headless browser checks.
- `node --test tests/{sync,safety,motion,render,encounters,ui,browser-v2,governance}/**/*.test.mjs` — Node/JS mirror tests (full suite 190 pass baseline).
- `node --test tests/chat/*.test.mjs` — chat limits/throttle/escaping/bad packets/mute/block/store integration.
- `bash scripts/test-chat-node.sh` — World channel on an isolated local node (needs `freenet`/`fdev`).
- `tests/browser.py` / Playwright browser session — Playwright absent here; **UNTESTED/BLOCKED**.

## Child DOX Index

- `sync/AGENTS.md` — P04 browser sync/outbox/storage/presence/map-import/v2-adapter/projection/verify helpers.
- `safety/AGENTS.md` — P07 local safety, visibility, moderation report and import validation helpers.
- `chat/AGENTS.md` — ephemeral chat message/limits/transport/channel/report helpers.
- `motion/AGENTS.md` — P06 client movement/reach/prediction rules.
- `render/AGENTS.md` — P12 chunk/LOD/quality/accessibility rendering helpers.
- `encounters/AGENTS.md` — P10 client encounter content/engine helpers.
- `ui/AGENTS.md` — P13 UI action adapter, string tables, corrections and panel projections.

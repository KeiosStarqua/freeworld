# src/

## Purpose

Browser client for FreeWorld: UI, rendering, local persistence, identity, and Freenet networking.

## Ownership

- `main.js` — app state, menus, input, gameplay interactions, HUD.
- `scene.js` — Three.js world rendering and camera.
- `art.js` — procedural geometry and models (all art is original procedural geometry).
- `store.js` — saved world state and replay of the shared rules engine.
- `network.js` — Freenet stdlib connection and contract sync.
- `passport.js` — encrypted traveler identity files (PBKDF2-SHA-256, AES-256-GCM).
- `core.js`, `icons.js`, `index.html`, `world.css` — shared helpers, icons, markup, styles.

## Local Contracts

- The browser runs the same rules as the contract via `bin/engine.wasm`; never duplicate game-rule logic in JS.
- Solo mode must keep working without a socket; shared play must verify and replay incoming packets before rendering.
- UI text is escaped for display; signed action messages stay within the documented limits.
- Solo sessions auto-show a persistent, click-dismissable notice to host a local node (`bash play-freenet.sh`) for multiplayer; shared sessions do not show it.
- Travelers with no saved name get a `#welcome` name prompt on entry (signed `Name` action; Skip allowed); the name can be changed later in the Profile panel (person button in the top-right utilities, key `P`), which also holds the sound setting and links to the traveler file and field guide.
- Renderer batches repeated scenery and adds detail near the player; keep it usable on desktop WebGL 2.
- Same-realm presence renders as remote avatars, mini-map dots, big-map named markers and a live Map traveler list with Walk; age samples by local receipt, not sender clocks.

## Work Guidance

- Keep UI aligned with the Apple HIG principles and use Phosphor icons only.
- The client is plain ES modules bundled by esbuild; there is no TypeScript/React layer.
- Update labels here whenever a resource or action changes in `rules/`.
- Rebuild after edits: `npm run build` (bundles `src/main.js` with `bin/engine.wasm`, `bin/key`, `bin/atlas` into `dist/` and `FreeWorld.html`).

## Verification

- `npm run build` — esbuild bundle must succeed.
- `npm start` — local static server at http://127.0.0.1:8080/ for manual/headless browser checks.
- `tests/browser.py` — browser check script (see `tests/AGENTS.md`).

## Child DOX Index

No child documents.

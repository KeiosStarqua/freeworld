# packages/game-runtime/

## Purpose

Framework-agnostic FreeWorld game runtime extracted from the legacy imperative `apps/web/src/main.ts`: session lifecycle, zustand vanilla presentation store, pure selectors, typed commands, chat/presence wiring, corrections, safety preferences, goals, local encounter preview, settings/keymap and HUD-derived state. No React, TanStack, Radix, Three.js, DOM queries or app imports; browser/renderer/network capabilities arrive through `RuntimePorts`.

## Ownership

- `src/types.ts` — `RuntimeState`, `SessionSummary`, view/renderer/chat/encounter types, `GameRenderer` structural port (additive `setStyle?`/`setLighting?`), `ChunkSource`, `LightPreset`, `RendererFactoryOptions`.
- `src/ports.ts` — `RuntimePorts` (storage, clock, crypto, websocket, location, window, matchMedia, session options, createRenderer, sound, confirm, download, onNotice). `ws1` adds optional `terrainWasm`/`entityWasm` (shard contract WASM), `writers` allowlist, injected `node`/`patchReader` for headless runs, `onPatchStatus`, and the optional generator `worker` (`generate`/`dispose`).
- `src/runtime.ts` — `createGameRuntime()` and `RuntimeCommands`: wraps `@freeworld/world-client` `session()`, `@freeworld/ui` `createActionAdapter`/machines/projections, `@freeworld/safety` prefs/reports, `@freeworld/chat-client` channels and `@freeworld/encounters` local preview.
- `src/selectors.ts` — pure `(state) => value` selectors (HUD, prompt, inventory, market, progression, start, sync, safety, consent, travelers, journal, encounters, chat labels, backup reminder) and `RESOURCES`/`ITEM_DESCRIPTIONS`. Additive survival selectors (`selectSurvival`, `selectEquipment`) and progression selectors (`selectSkills`, `selectQuests`) consume the optional `RuntimePlayer.survival` / `.progress` / inventory projections and return `present: false` when a legacy engine omits them; skill levels use `content/gameplay-v1/skills.json` thresholds and quests use `content/gameplay-v1/quests.json` plus `progress.active_quests` counters/requirements.
- `src/ui.ts` — typed re-export boundary for the existing pure packages (rules stay in Rust/WASM; never duplicated here).
- `src/input.ts` — remappable keymap (`fw-keymap`) and reduced-motion default matching the renderer accessibility contract.
- `src/index.ts` — public entry.

## Local Contracts

- `createGameRuntime({ ports })` is synchronous; `attachRenderer(container)` + `await start()` own boot; `dispose()` closes session/timers/renderer.
- World modes: `ports.worldMode` selects `'ws1'` (default when `ports.ws1` is provided; browser app passes WSv1 WASM bytes) or `'v1'` (legacy). WSv1 uses the fixed shared default open world via `resolveWorld`/`defaultWorld` (same worldId/seed/owner for all travelers; traveler identity only signs actions), sets the session domain/key to the `world-storage-game` open signed game log contract (`gameDomain`/`gameParams`), best-effort publishes the game contract when shared through a persistent `WorldStorageNode`, opens `openBrowserWorldStorage` when terrain/entity WASM ports exist, injects its verified `NodePatchReader` into `WorldStreamer` only when no live watcher storage exists (injected headless `patchReader` path), renders locally generated chunks immediately when watcher storage is active and applies verified shard updates asynchronously from `watchChunk` (with `verified: true` patch status); watches loaded chunks and applies verified shard updates to the streamer/renderer subscription; `getWs1PatchStatus()` / `ws1.onPatchStatus` expose verified/degraded state and node failure falls back to locally generated chunks with a notice; passes a streamed chunk loader (`WorldGenerator` + `WorldStreamer`) to the renderer factory; per-identity private-world derivation (`deriveWorldForIdentity`) remains behind `IDENTITY_WORLDS_ENABLED = false`. `worldInfo` in the store describes the active world. `chooseStart('legacy')` returns to the unmaintained v1 atlas with an explicit hold notice; `useWorldStorage()` switches back to WSv1.
- Auto-entry: `start()` always enters the world directly (`startOpen` stays false; no solo multiplayer nag notice); `openStart()`/`closeStart()` expose the optional setup sheet from Profile. Loop/locale setup still works from that sheet.
- HUD goal task: `selectHud(state).task` carries `step`, `done`, `total`, `panel` (`Craft`/`Build`/`Guide`) and localized `cta`; scarcity hints only replace the gather instruction after the player has gathered/holds wood.
- Every gameplay command calls `createActionAdapter` / `store.act` → local WASM validation → sign → outbox → optimistic projection. Never call rules packages or duplicate Rust rules. Graphics preferences are local-only (`fw-style`): `setGraphics(style, quality?, lighting?)` calls renderer `setStyle`/`setQuality`/`setLighting` (or forwards lighting on legacy/no-stream renderers) and never alters session/rules.
- Survival/progression commands are thin action wrappers with no local success faking: `eat(item)` → `{ Eat: item }`, `rest()` → `{ Rest: [x, z] }` (target tile when a campfire/tent/hut/hall is selected within reach, otherwise rounded renderer position), `acceptQuest(id)` → `{ QuestAccept: id }`, `claimQuest(id)` → `{ QuestClaim: id }`. Empty food/quest ids reject locally with `FOOD_REQUIRED`/`QUEST_REQUIRED`; rule rejections come back through the adapter error translations (`packages/ui/src/strings.ts`).
- Authoritative gameplay-wire commands (docs/architecture/gameplay-wire.md) are thin `doAction` wrappers with reach validation for spatial commands (`dropItem`/`pickupItem`/`chestStore`/`chestTake`, `startWorldEncounter`): inventory (`moveStack`, `splitStack`, `mergeStack`, `equip`, `unequip`, `useItem`, `repair`, `salvage`), encounters (`startWorldEncounter` discovers template/site/generation from engine `sites`/`wildlife` ops near the target and requires reach, then `joinEncounter`, `beginEncounter`, `encounterChoice`, `resolveEncounterAction`, `retreatEncounter`, `peacefulEncounter`, `settleEncounter`, `claimEncounter`, `missingEncounter`, `respawnEncounter`), villages/projects (`foundVillage` defaults id/name/rect from target, `expandVillage`, join/request/approve/reject/invite/setRole/kick/leave, policy, owner transfer/recover, treasury deposit/withdraw, project create/contribute/block/cancel/complete), parties, markets (`depositMarket`/`withdrawMarket`/`createMarketOrder`/`fillMarketOrder`/`cancelMarketOrder`/`expireMarketOrder`) and signed handoffs (`openHandoff`, `depositHandoff`/`withdrawHandoff`, `proposeHandoff`/`acceptHandoff`/`cancelHandoff`). Handoff signatures sign canonical `{"id","proposer","counterparty","give","want"}` bytes (sorted BTreeMap keys) with the session identity through `signMessage` (wasm-bindings); no identity rejects with `SIGNER_UNAVAILABLE`. Local P10 preview commands (`startEncounter`/`chooseEncounter`/...) remain sandbox/debug only and are labelled preview in the UI.
- `sitesNear(x,z,r)` / `wildlifeInChunk(cx,cz)` on `GameRuntime` wrap the canonical engine ABI queries. Selectors: `selectInventory` returns the legacy bag projection plus `inventory` (`selectInventoryModel`: 24 cells/slots, weight, durability, equipped slots), `selectTargetTile` (building/chest/drops at renderer target), `selectWorldEncounters` (`selectEncounters().world`), `selectVillages`, `selectParties`, `selectMarkets`, `selectHandoffs`; all legacy views stay null/absent-safe.
- Store state is serializable presentation state; the live `StoredSession` is exposed via `runtime.session` and never stored in the zustand state.
- Browser APIs are injected ports only (storage, clock, crypto, location, window, matchMedia, createRenderer, sound, confirm, download). Do not read `localStorage`, `location`, `window`, `document` or `crypto` directly.
- Notices/announcements use monotonic `seq`; `renderEpoch` bumps when a view must re-render its panel; `chat` is ephemeral and memory-only.
- Architecture boundary (`.dependency-cruiser.cjs`): runtime may compose the pure `@freeworld/ui` adapter/projections and `zustand/vanilla`, but must never import React/TanStack/Radix/Three.js, `renderer-three` or `apps/` (the renderer is the structural `GameRenderer` port; `tests/architecture/depcruise.test.ts` enforces this).
- `tests/ui/ui-surface.test.ts` scans `apps/web/src/main.ts` for legacy integration markers; `main.js` keeps a small comment bridge and mounts `src/legacy/view.js`.

## Work Guidance

- Add new runtime behavior in `runtime.ts`/`selectors.ts` with typed command/selector signatures and update `docs/architecture/game-runtime.md`.
- Keep `packages/game-runtime` free of DOM/React/Three imports; the legacy view injects `createWorldRenderer` and DOM ports.
- When a UI section moves to React, replace legacy markup in `apps/web/src/legacy/view.ts` with components reading `useStore(runtime.store, selector)` and calling `runtime.commands.*`; do not add logic to legacy view.
- The WSv1 stream passed to the renderer is a `ChunkSource` with optional `subscribe`; pass through `WorldStreamer` update events to the renderer and dispose the generator worker plus the WSv1 persistent node/readers/watchers in `runtime.dispose()` (and on session restart). Only verified shard reads/callbacks (`NodePatchReader`/`openShardReconcile`) are applied to the streamer. The bounded `WorldPatchWriter` is exposed by `openBrowserWorldStorage`, not yet wired to UI edits.
- Headless tests inject fake storage/clock/renderer and use the real WASM engine over volatile storage; dispose runtimes in `finally`.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^packages/game-runtime'` → 0 errors.
- `node --test tests/runtime/*.test.ts` (headless boot/selectors/commands/dispose).
- `node --test tests/ui/*.test.ts tests/rules.test.ts`
- `npm run build` (legacy esbuild bundle from `apps/web/src/main.ts` succeeds).

## Child DOX Index

No child documents.

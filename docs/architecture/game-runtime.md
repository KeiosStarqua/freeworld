# Game runtime (`@freeworld/game-runtime`)

Status: Accepted · Owner: React/TS rewrite · Date: 2026-12-29

`packages/game-runtime` extracts the non-DOM game runtime out of the old
imperative `apps/web/src/main.ts`. It is framework-agnostic TypeScript:
no React, TanStack, Radix, Three.js, DOM queries or app imports. The browser
app injects every browser capability and the renderer through `ports`;
React components read the zustand vanilla store with selectors and call
`runtime.commands.*`.

The old DOM view still runs from `apps/web/src/legacy/view.ts` and calls the
same runtime. React feature agents replace the legacy view section by section.

## Public API

```ts
import { createGameRuntime, selectors } from '@freeworld/game-runtime'

const runtime = createGameRuntime({ ports })
runtime.attachRenderer(document.getElementById('game'))
await runtime.start()

runtime.store            // zustand/vanilla StoreApi<RuntimeState>
runtime.commands         // typed commands (see below)
runtime.selectors        // all pure selectors (also named exports)
runtime.session          // current StoredSession | null (non-serializable client)
runtime.getRenderer()    // GameRenderer | null
runtime.getActionsAdapter()
runtime.tr(key, params)  // localized string for current locale
runtime.errText(error)   // localized error string for current locale
runtime.notice(message, hold?) // push a toast/live announcement
runtime.getDraft(key)    // legacy form draft read
runtime.draftSnapshot()  // all form drafts
runtime.who(pk)          // safety-filtered traveler label (raw text; UI escapes)
runtime.dispose()        // closes session, clears timers, disposes renderer
```

### Ports (`RuntimePorts`)

All browser/network/renderer dependencies are optional injected ports. In
Node tests pass fakes; in the browser `apps/web/src/legacy/view.ts` wires the
DOM implementations.

| Port | Shape | Purpose |
| --- | --- | --- |
| `storage` | `{ getItem, setItem, removeItem? }` | `fw-locale`, `fw-presence`, `fw-reduced-motion`, `fw-pos-*`, keymap, safety prefs |
| `clock` | `{ now?, setTimeout?, clearTimeout?, setInterval?, clearInterval? }` | heartbeat (1800 ms), presence feed (250 ms), session timers |
| `crypto` | `{ newIdentity?, random? }` | Reed sample identity + scope randomness |
| `websocket` | `{ openTransport?, BroadcastChannel? }` | passed to `session()` |
| `location` | `{ pathname, protocol, host, search }` | hosted/shared detection, query flags (`lang`, `sample`, `denyStorage`, `fwtest`), canOpenShared |
| `window` | window-like | passed to `session()` for focus/unload listeners |
| `matchMedia` | `(query) => { matches }` | reduced-motion default |
| `session` | `Partial<SessionOptions>` | extra session options (storage, transports, timeouts, key/domain/wasm overrides) |
| `createRenderer` | `({ container, runtime: { engine }, onChange, stream? }) => GameRenderer` | app injects `createWorldRenderer` from `@freeworld/renderer-three`; `stream` is a `ChunkSource` with optional `subscribe` |
| `ws1` | `{ gameContractWasm, engineWasm, worldgenWasm, worker? }` | WSv1 artifacts; optional `worker.generate(world,cx,cz)` chunk generator disposed with the runtime |
| `sound` | `(notes) => void` | Web Audio chime (523/784/1046 Hz) |
| `confirm` | `(message) => boolean` | restore/import/remove confirmation |
| `download` | `(data, filename) => void` | traveler/map/archive/report exports |
| `onNotice` | `(notice) => void` | optional toast hook; notice is also in store |

### Lifecycle

1. `createGameRuntime({ ports })` — synchronous; loads preferences, keymap,
   locale, encounter registry and builds the store. No network/DOM touch.
2. `attachRenderer(container)` — stores the host canvas/container. The renderer
   is created lazily once a session provides `store.engine`.
3. `await start()` — start the initial session (`?sample=reed` selects the
   isolated Reed Landing demo), start the renderer, close the start sheet
   (auto-entry for every mode; `openStart()`/`closeStart()` expose setup from
   Profile), install the 1800 ms heartbeat and position persistence plus the
   250 ms `presenceUpdate` feed for WSv1 presence, set
   `status: 'ready'`. Throws on boot failure (`status: 'error'`, `error` message).
4. `dispose()` — close session, clear heartbeat and presence timers, unsubscribe chat, dispose the
   renderer. Idempotent.

Events are exposed through the store: `notice`/`announcement` carry monotonic
`seq`, `chat`, `corrections`, `renderEpoch`, `status`, and all state fields
update reactively. Legacy DOM code may also use `ports.onNotice`.

### Store shape (`RuntimeState`)

| Field | Type | Notes |
| --- | --- | --- |
| `status` | `'idle' \| 'starting' \| 'ready' \| 'error'` | boot lifecycle |
| `error` | `string \| null` | boot error message |
| `locale` | `'en' \| 'vi'` | player copy locale |
| `profileKind` | `'solo' \| 'shared' \| 'reed' \| 'restored' \| string` | active profile kind |
| `startOpen` | `boolean` | optional setup sheet visible (false after auto-entry) |
| `activePanel` | `string` | open panel tab (`''` when closed) |
| `sound` | `boolean` | chimes on successful actions |
| `reducedMotion` | `boolean` | motion preference |
| `rebinding` | `string` | key action waiting for a key |
| `keymap` | `{ bindings: Record<string, string[]> }` | remappable keys |
| `journey` | `JourneyState` | P13 journey machine |
| `gate` | `IdentityGate` | consent/spending gate |
| `session` | `SessionSummary` | `pk, key, domain, shared, temporary, mode, presenceEnabled, presenceAvailable, presenceDisclosure, storageAvailable, stats` |
| `view` | `RuntimeView \| null` | engine view with merged presence visitors |
| `realm` | `string` | active realm id |
| `rendererInfo` | `RendererInfo \| null` | `target, resource, height, pos, dir, yaw, peers, travelers, distance` |
| `harvest` | `{ target, resource, progress } \| null` | active timed tree-harvest channel (2 s); cleared on completion/cancel |
| `rendererStats` | `RenderStatsLike \| null` | renderer stats for Profile |
| `quality` | `RenderQuality \| null` | `{ level, name, manual }` |
| `encounterRegistry` | `unknown \| null` | loaded content registry |
| `goal` | `starterGoalModel` result \| null | starter goal projection |
| `goalState` | `GoalState` | next goal choice |
| `taskDismissed` | `boolean` | HUD goal card hidden |
| `book` | `{ craft, build } \| null` | engine recipe book |
| `confirmedBag` | `Record<string, number> \| null` | last acknowledged bag |
| `outboxRecords` | `OutboxRecord[]` | outstanding rows |
| `pendingCount` | `number` | unsynced action count |
| `failures` | `unknown[]` | outbox visible failures |
| `prefs` | `PreferencesSnapshot` | local-only muted/blocked/hidden |
| `notice` | `{ message, hold, seq } \| null` | toast queue head |
| `announcement` | `{ message, alarm, seq } \| null` | screen-reader live region |
| `corrections` | `CorrectionWithMessage[]` | detected outcome corrections |
| `correctionDismissed` | `string[]` | dismissed correction ids |
| `reportDraft` | `LocalReport \| null` | local report draft |
| `pendingRestorePk` | `string \| null` | identity pending consent after a restore |
| `adapter` | `AdapterStateSnapshot` | `selectedListingId, pendingImport, stagedRestore, selectedTarget, lastActionId` |
| `encounter` | `{ activeId, view, journal }` | local P10 preview snapshot |
| `chat` | `ChatSnapshot` | `open, tab, unread, active/world/device tabs (incl. error), messages` |
| `renderEpoch` | `number` | bumps whenever the legacy view must re-render its panel |
| `preventUnload` | `boolean` | reserved; unload guard is owned by session |

### Selectors (`selectors.ts`)

Pure functions `(state: RuntimeState) => value`:

- `selectGame`, `selectView`, `selectRealm`, `selectBook`, `selectPk`,
  `selectShared`, `selectPresenceEnabled`, `selectMe`, `selectWorld`
- `selectPrompt(state)` → `{ kind, label, target, action, openTab, buildingKind }`
- `selectHud(state)` → `{ realmName, modeText, isFreenet, coords, bearing, compass, promptLabel, promptKey, harvest, note, task }`; while a tree harvest channel is active `harvest` carries `{ progress, label }` and `promptLabel` shows the harvesting copy.
- `selectPlayerName(state, pk)`, `selectWho(state, pk)`,
  `selectPlainItem(state, k)`, `selectItemText(state, k, n)`,
  `selectHave(state, k)`, `selectWorldName(state, id)`
- `selectCorrections(state)`, `selectActiveCorrection(state)`
- `selectTravelers(state)` / `selectPeerRows(state)` → rows with pk/label/hidden/blocked/muted
- `selectInventory(state)` → `inventoryProjection` rows/parked/flags
- `selectMarket(state)` → listings, selected, selectedGone, trades, postings
- `selectProgression(state)` → P11 level/quests/season/projects/unlocks
- `selectJournalRows(state)` → reversed chronicle rows with safety hiding
- `selectSync(state)` → pending/failures/presence summary
- `selectStart(state)` → start chooser localized rows and flags
- `selectConsent(state)` → `{ body, current }` when identity consent is required, else `null`
- `selectBackupReminder(state)` → temporary-session traveler backup reminder
- `selectSafety(state)` → muted/blocked/categories
- `selectChatLabel(state, entry)`
- `selectEncounters(state)` → registry, list, active view/journal
- `selectEncountersNpcs(state)` → projected NPC rows
- `selectViewSummary(state)` → realm/history/building counts
- `selectTr(state)` → bound translator, `selectErrorText(state, error)`
- constants: `RESOURCES`, `ITEM_DESCRIPTIONS`, `CATEGORIES`, `reasonCodesFor`

### Authoritative gameplay-wire extensions

`runtime.ts` adds typed action wrappers for the gameplay-wire JSON in
`gameplay-wire.md`: inventory/equipment (`moveStack`, `splitStack`, `mergeStack`,
`equip`, `unequip`, `useItem`, `repair`, `salvage`, `dropItem`, `pickupItem`,
`chestStore`, `chestTake`), authoritative encounters (`startWorldEncounter`,
`joinEncounter`, `beginEncounter`, `encounterChoice`, `resolveEncounterAction`,
`retreatEncounter`, `peacefulEncounter`, `settleEncounter`, `claimEncounter`,
`missingEncounter`, `respawnEncounter`; local preview commands stay panel-only),
villages/projects (`foundVillage` … `completeVillageProject`), parties
(`createParty`/`inviteParty`/`acceptParty`/`kickParty`/`leaveParty`), markets
(`depositMarket`/`withdrawMarket`/`createMarketOrder`/`fillMarketOrder`/
`cancelMarketOrder`/`expireMarketOrder`) and signed handoffs (`openHandoff`,
`depositHandoff`, `withdrawHandoff`, `proposeHandoff`, `acceptHandoff`,
`cancelHandoff`). Spatial commands reuse renderer-target reach validation.
`runtime.sitesNear(x,z,r)` / `runtime.wildlifeInChunk(cx,cz)` wrap the canonical
engine ABI queries. Selectors add `selectInventory(...).inventory`
(`selectInventoryModel`), `selectTargetTile`, `selectWorldEncounters`
(`selectEncounters(...).world`), `selectVillages`, `selectParties`,
`selectMarkets` and `selectHandoffs`; legacy views remain null/absent-safe.

## Commands (`runtime.commands`)

Every gameplay command routes through `createActionAdapter` and `store.act`,
which validates locally against the WASM engine, signs, writes the outbox and
applies the optimistic projection. No game rules are duplicated in TypeScript.

Session / lifecycle:

| Command | Args | Returns |
| --- | --- | --- |
| `start()` | — | `Promise<void>` |
| `startSession(opts)` | `{ profileKind?, reed?, sharedOverride? }` | `Promise<void>` |
| `chooseStart(action)` | `'solo' \| 'shared' \| 'restore' \| 'reed'` | `Promise<void>` |
| `openStart()` / `closeStart()` | — | `void` |
| `openPanel(name)` / `closePanel()` / `togglePanel(name)` / `refreshPanel()` | panel id | `void` |
| `setLocale(locale)` | `'en' \| 'vi'` | `void` |
| `confirmConsent()` | — | `void` |
| `setDraft(key, value)` | strings | `void` |
| `selectionToken(value, kind?)` | tile/value | current `SelectionToken` for stale-target guard |

Gameplay (all return `Promise<ActionOut>` where `ActionOut = { ok, code?, message?, id?, label?, committed?, error? }`):

| Command | Args | Notes |
| --- | --- | --- |
| `act(action, options?)` | raw engine action + adapter options (`exit`, `selectionToken`, `requireConsent`, `consent`) | one door for every action |
| `doAction(action, exit?, options?)` | same + chime on success | legacy HUD/buttons path |
| `checkReach()` | — | throws `MOVE_CLOSER` if target distance > 2.22 |
| `interact()` | — | runs `selectPrompt` action (walk/inspect/enter/harvest/water/gather/build); pine/oak gather starts the 2 s timed harvest channel (progress in `harvest`/HUD, cancels on move/target change/panel) |
| `gather(tile, {check?, selectionToken?, timed?})`, `harvest(tile)`, `water(tile)`, `travel(tile)`, `craft(recipe)` | tile/recipe | `{ Gather/Reap/Tend/Travel/Craft }`; `timed: true` uses the same 2 s tree-harvest channel, other resources/options stay immediate |
| `build(tile, kind, arg?, {selectionToken?})` | arg = portal destination / hall name / `''` | checks reach, exits panel |
| `placeDesign(tile, design, {selectionToken?})` | custom design place | checks reach, exits |
| `remove(tile, {selectionToken?})` | confirm port | checks reach |
| `postNote(tile, text, {selectionToken?})` | note action | checks reach, exits |
| `setName(name)` | display name | throws `NAME_EMPTY`, signs Name |
| `markHome()` / `recallHome()` | — | Home action / teleport to home |
| `setLaw(closed)`, `joinNation(founder)`, `leaveNation()`, `foundNation(name)` | village/nation actions | |
| `postListing({give,n,want,count,title})`, `buyListing(id)`, `cancelListing(id)`, `selectListing(id)` | market | buy/cancel go through adapter listing guards |
| `createRealm({name,seed,yieldRate,grow,open})`, `publishDesign({name,shape,ingredient,cost})` | Workshop | Realm/Design actions |
| `backupTraveler(password)` | passphrase | downloads `FreeWorld-<pk8>.traveler`, local notice |
| `stageRestore(text, password)` / `confirmRestore()` / `cancelRestore()` | traveler restore | explicit confirmation; adapter commits atomically and resumes outbox |
| `restoreFromFile(text, password)` | full file-flow | stage + confirm + open Pack |
| `exportMap()` / `exportArchive()` | — | sanitized map export download |
| `stageImport(text)` / `confirmImport()` / `cancelImport()` | map import | validates, previews, confirmation required |
| `reconcile()` | — | manual forced reconcile |
| `togglePresence()` | — | opt in/out, persists `fw-presence`, disclosure notice |
| `mute/unmute/block/unblock(pk)` | public key | local-only prefs; notice for mute/block |
| `createReport({category?, reasonCode?, subjectId, details?})` | local report | throws `REPORT_FIELDS` |
| `exportReport()` | — | redacted report download |
| `reportFromChat(action, entryId)` | `'mute' \| 'block' \| 'report'` | report opens Profile |
| `dismissCorrection()` | corrections | marks all detected corrections dismissed in the runtime store |
| `chooseGoal(code)`, `toggleTaskDismissed()`, `hideTip()` | goals | starter/next goal state |
| `startEncounter(id,{peaceful?})`, `chooseEncounter(action)`, `resolveEncounter()`, `retryEncounter()`, `closeEncounter()` | local P10 preview | via adapter local preview (never signs rewards) |
| `setChatOpen(open)`, `setChatTab(tab)`, `sendChat(text)` | ephemeral chat | `sendChat` → `{ ok, clearInput }` |
| `toggleSound()`, `setReducedMotion(v)`, `toggleReducedMotion()`, `cycleQuality()` | settings | persist `fw-reduced-motion`, renderer sync |
| `setGraphics(style, quality?, lighting?)` | local graphics | `'original'`/`'strata'` (persist `fw-style`), optional quality name/`'auto'`, Day/Dawn/Dusk/Night; calls renderer `setStyle`/`setQuality`/`setLighting`; never changes rules/session |
| `beginRebind(action)`, `resetKeymap()` | controls | persist `fw-keymap` |
| `handleKeyDown(ev)` | `KeyInput` | returns `{ preventDefault, focusChat, handled }` for chat/game shortcuts, rebinding, movement |
| `moveKey(ev)`, `stopMovement()`, `setStick(x,z)`, `zoom(step)` | motion input | renderer port |
| `walkTo(x,z)`, `walkToPeer(pk)` | teleport | uses selection guard, closes panel |
| `drawMap(canvas, big?)` | canvases | passes through to renderer |

### React usage

```tsx
import { useEffect } from 'react'
import { useStore } from 'zustand'
import { selectHud, selectInventory } from '@freeworld/game-runtime'
import type { GameRuntime } from '@freeworld/game-runtime'

export function Hud({ runtime }: { runtime: GameRuntime }) {
  const hud = useStore(runtime.store, selectHud)
  const inventory = useStore(runtime.store, selectInventory)
  return (
    <header>
      <h1>{hud.realmName}</h1>
      <p>{hud.modeText} · {hud.coords} · {hud.bearing}</p>
      <button onClick={() => void runtime.commands.interact()}>
        {hud.promptKey} {hud.promptLabel}
      </button>
      <ol>{inventory.rows.map((r) => <li key={r.item}>{r.item}: {r.predicted}</li>)}</ol>
    </header>
  )
}
```

`useStore(runtime.store, selector)` (or `useStore(store, s => s.hud)`) is the
only bridge: feature components never call engine/store packages directly.

## Legacy `apps/web/src/main.ts` → runtime → React feature map

| Legacy section in main.js (approx. lines) | Runtime API | Target React feature folder |
| --- | --- | --- |
| Globals/helpers, storage/query/locale (1–183) | `createGameRuntime({ports})`, `store`, `commands.setLocale`, `tr` | `features/settings` / `shared/i18n` |
| Toast + live announcements + chime (185–219) | `store.notice`, `store.announcement`, `ports.onNotice`, `ports.sound` | `widgets/toast` / `shared/a11y` |
| `who` / item labels (221–244) | `selectors.selectWho`, `selectPlainItem`, `selectItemText` | `features/social` / `shared/labels` |
| Outbox pending/failures/grid/update (245–377) | `store.pendingCount/outboxRecords/failures`, `selectSync`, `store.view`, `store.corrections` | `features/network-status` / `features/hud` |
| `check`/`doAction`/prompt (379–433) | `commands.checkReach`, `act`, `doAction`, `interact`, `selectPrompt` | `features/hotbar` / `features/hud` |
| Goal projection + HUD (435–522) | `selectHud`, `selectors.goal`, `commands.markHome` | `features/hud` / `features/minimap` |
| Corrections (524–578) | `store.corrections`, `selectActiveCorrection`, `commands.dismissCorrection` | `features/world-map` / `widgets/corrections` |
| Travelers list + map helpers (580–710) | `selectTravelers`, `commands.walkToPeer`, `commands.mute/block` | `features/social` / `features/world-map` |
| Form drafts + consent + locale select (712–796) | `commands.setDraft`, `store.journey`, `store.gate`, `commands.confirmConsent`, `commands.setLocale` | `features/settings` / `features/character` |
| Sync section (798–871) | `selectSync`, `commands.reconcile`, `commands.togglePresence` | `features/network-status` / `features/worlds` |
| Safety section (873–971) | `selectSafety`, `commands.mute/unmute/block/unblock`, `commands.createReport`, `commands.exportReport`, `store.reportDraft` | `features/settings` / `features/social` |
| Start chooser + profile disclosure (977–1090) | `store.startOpen`, `selectStart`, `commands.openStart/closeStart/chooseStart/confirmConsent` | `features/worlds` / `screens/MainMenu` |
| Panel render: Traveler (1119–1187) | `commands.backupTraveler/stageRestore/confirmRestore/cancelRestore`, `store.adapter.stagedRestore`, `selectSync` | `features/character` |
| Panel render: Profile (1188–1318) | `store.keymap`, `store.quality`, `selectSafety`, `selectSync`, `commands.beginRebind/resetKeymap/cycleQuality/toggleSound/toggleReducedMotion/setName/setLocale` | `features/settings` |
| Panel render: Pack/inventory (1319–1408) | `selectInventory`, `selectTravelers`, `store.confirmedBag`, `commands.mute/block` | `features/inventory` |
| Panel render: Craft (1409–1431) | `store.book`, `store.view.game.designs`, `commands.craft` | `features/crafting` |
| Panel render: Build/notes (1432–1531) | `selectPrompt`, `store.book`, `store.view`, `commands.build/placeDesign/remove/gather/postNote/interact` | `features/building` |
| Panel render: Village (1532–1587) | `store.view.game.realms`, `selectMe`, `commands.setLaw/joinNation/leaveNation/foundNation/walkTo` | `features/governance` |
| Panel render: Market (1588–1669) | `selectMarket`, `commands.postListing/buyListing/cancelListing/selectListing` | `features/trading` |
| Panel render: Map + encounters (1670–1892) | `selectTravelers`, `selectEncounters`, `selectEncountersNpcs`, `commands.startEncounter/chooseEncounter/resolveEncounter/retryEncounter/closeEncounter/walkTo/walkToPeer/markHome/recallHome/drawMap` | `features/exploration` / `features/world-map` / `features/combat` |
| Panel render: Worlds/map import (1893–1991) | `selectViewSummary`, `store.adapter.pendingImport`, `commands.exportMap/stageImport/confirmImport/cancelImport/openPanel` | `features/worlds` |
| Panel render: Workshop (1992–2059) | `commands.createRealm/publishDesign` | `features/building` / `features/crafting` |
| Panel render: Journal/progression (2060–2258) | `store.view.game.history`, `store.view.rejected`, `selectProgression`, `commands.refreshPanel` | `features/character` / `features/goals` |
| Panel render: Guide (2259–2366) | `selectors.goal`, `commands.chooseGoal/toggleTaskDismissed/hideTip/zoom/interact` | `features/goals` |
| Panel events: file/map/category/locale (2370–2436) | `commands.restoreFromFile`, `commands.stageImport`, `commands.setDraft`, `commands.setLocale`, `commands.drawMap`, `commands.walkTo` | `features/character` / `features/world-map` / `features/settings` |
| Download/export helpers (2438–2458) | `commands.exportMap`, `backupTraveler`, `exportReport`, `ports.download` | `features/worlds` / `features/character` |
| Ask-name welcome (2459–2482) | `commands.setName`, `selectPlayerName`, `selectMe` | `features/character` |
| Session start + hosted detection (2484–2580) | `commands.startSession`, `commands.chooseStart`, `store.session`, `store.startOpen` | `screens/MainMenu` / `features/worlds` |
| Chat (2582–2834) | `store.chat`, `commands.setChatOpen/setChatTab/sendChat/reportFromChat/openPanel`, `selectChatLabel` | `features/chat` |
| Main bootstrap, DOM events, keys, stick, heartbeat/presence timers (2836–3107) | `start()`, `commands.handleKeyDown/moveKey/setStick/zoom/stopMovement/interact`, `ports.createRenderer/clock/storage/location` | `app/bootstrap` + `features/settings` + `features/hotbar` |

## Legacy DOM view

`apps/web/src/main.ts` is the esbuild entry (`scripts/build/build.ts`) and now
only mounts the legacy view from `apps/web/src/legacy/view.ts` (DOM helpers in
`apps/web/src/legacy/dom.ts`). The legacy view owns DOM queries, HTML escaping,
toasts/live regions, audio, file inputs, canvas pointer/keyboard listeners,
downloads and the start chooser markup. Every piece of state, projection and
gameplay/network/safety/chat logic comes from the runtime above.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^packages/game-runtime'` → 0 errors.
- `node --test tests/runtime/*.test.mjs tests/ui/*.test.mjs tests/rules.test.ts`
- `npm run build` (esbuild legacy bundle) succeeds.
- `tests/runtime/game-runtime.test.ts` boots the runtime headless with a fake
  session/ports/renderer and checks store/selectors/commands/start-dispose.

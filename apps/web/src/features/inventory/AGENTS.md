# apps/web/src/features/inventory/

## Purpose

Pack and Craft side-panel features ported from the legacy `view.js` `Pack`/`Craft` cases. They render inventory/economy state and call runtime commands only; no game rules live in React.

## Ownership

- `index.ts` — public surface: `PackPanel`, `CraftPanel` (both take no props).
- `PackPanel.tsx` — legacy Pack tab: `SurvivalStatus` (from `../character/index.ts`), inventory counts (predicted/confirmed) with item descriptions/durability and Eat buttons for berries/bread/stew (`commands.eat`), `EquipmentList`, parked items, tools, movement/action cost, available action, session phase, sync section, own traveler row, nearby travelers (via `../social/index.ts` `PeerSafetyRow`).
- `EquipmentList.tsx` — equipped/carried unique items with durability bars (`selectEquipment`) and item descriptions; renders nothing when the projection is absent; exports `DurabilityBar` reused by PackPanel bag rows.
- `CraftPanel.tsx` — legacy Craft tab: field recipes from `store.book.craft`, community designs from `view.game.designs`; Craft buttons are disabled until projected counts cover the recipe cost so no dead-end rejected action is submitted.
- `InventoryGrid.tsx` — 24-slot authoritative grid from `selectInventory(state).inventory` (`selectInventoryModel`) with weight/capacity bar, equipped rows (Unequip), selected-slot Use/Equip/Repair/Salvage/Drop and Move/Split/Merge inputs; calls `moveStack/splitStack/mergeStack/equip/unequip/useItem/repair/salvage/dropItem`.
- `ChestSection.tsx` — selected target chest contents and drops from `selectTargetTile`; calls `chestStore/chestTake/pickupItem`. Reach is enforced by runtime commands and failures surface through `runtime.notice`.
- `ConsentBlock.tsx`, `SyncSection.tsx` — internal parity components for legacy `consentBlock` / `syncSection` (not exported from `index.ts`).
- `DESIGN_STYLES` in `CraftPanel.tsx` mirrors `packages/renderer-three/src/art.ts` style names because features may not import `renderer-three`; move it to a runtime label export if design styles change.

## Local Contracts

- Components read `useRuntime()` / `useRuntimeStore((s) => s)` from `app/runtime.tsx` and selectors from `@freeworld/game-runtime`; they never import world-client, wasm-bindings or renderer-three.
- State-changing UI calls `runtime.commands.*` only (`openPanel`, `craft`, `eat`, `rest`, `confirmConsent`, `reconcile`, `togglePresence`) and surfaces errors with `runtime.notice(runtime.errText(err))`.
- Eat buttons appear only for `berries`/`bread`/`stew` present in inventory rows; Rest lives in `SurvivalStatus`. Both buttons stay usable when uncertain and rely on translated contract rejections (`errors.NO_FOOD`, `errors.NO_CAMP`, etc.) instead of faking success.
- Labels use `runtime.tr(...)` keys from `packages/ui/src/strings.ts`; the inventory heading must stay `Your inventory` (`economy.inventory`) for e2e `TEXT.inventoryHeading`.
- Legacy hardcoded copy with no string key ("Your pack is empty…", "Field recipes", "Community designs", "Your traveler", "Nearby travelers") is kept verbatim until keys exist in `strings.ts`.
- Markup uses the shell Tailwind component classes (`fw-row`, `fw-buttons`, `fw-pair`, `fw-btn-alt`, `fw-badge`, `fw-bar`) inside `.fw-panel`; keep legacy DOM ids and e2e text matching identical.

## Work Guidance

- Keep `Row`/`Buttons` markup aligned with the `fw-row`/`fw-buttons` components; use Phosphor icons if adding icons.
- Craft submits through `commands.craft(recipe)` (same action as legacy `doAction({ Craft })`); Rust owns the rules — the disabled state only mirrors the projected `have/need` counts already shown in the row and never fakes success.
- No `dangerouslySetInnerHTML`; React escapes item/design/player text.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^apps/web/src/features/inventory'` → 0 errors.
- `pnpm run check:arch` — no new errors from this folder.
- e2e Pack opens the panel and `side-panel-body` contains `Your inventory`.

## Child DOX Index

No child documents.

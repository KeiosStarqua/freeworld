# features/building/

## Purpose

React panels ported from the legacy `Build` and `Workshop` side-panel sections
(`apps/web/src/legacy/view.js`): selected-tile building/gathering/design placement and
field notes (`BuildPanel`), create-realm and publish-design forms (`WorkshopPanel`).

## Ownership

- `BuildPanel.tsx` — selected-tile actions, build/design lists, field notes and drafts.
- `WorkshopPanel.tsx` — Create a world and Invent a placeable item forms.
- `fields.tsx` — shared draft-backed fields, number validation, row/helper markup and shape labels.
- `index.ts` — public surface (`BuildPanel`, `WorkshopPanel`); only exports these components.

## Local Contracts

- Components take no props; state comes from `useRuntimeStore` selectors and actions via
  `runtime.commands.*` from `@freeworld/game-runtime`. No game rules or engine calls in React.
- Form fields keep the legacy `form:<id>` draft keys (`town`, `destination`, `message`, `newrealm`,
  `seed`, `yield`, `grow`, `land`, `recipe`, `shape`, `ingredient`, `price`) via
  `runtime.getDraft`/`commands.setDraft`, so values survive panel switches like the legacy view.
- Number fields keep the legacy validation (empty, non-integer or out of range throws
  `NUMBER_RANGE`, shown via `runtime.notice(runtime.errText(e))`).
- Build/design/note actions pass the current `runtime.commands.selectionToken(target,'tile')` to
  guard stale targets; command errors are surfaced with `runtime.notice(runtime.errText(e))`.
- The resource Gather button calls `gather(t, { check: true, selectionToken, timed: true })` so tree
  harvesting uses the same timed HUD progress channel as the HUD interact button.
- A building whose projected `have/need` is short swaps its Build button for a guidance button
  (`Craft first` → Craft panel when a recipe exists, else `Gather first` → Guide); it submits no
  rejected action.
- Shape labels mirror `styles` in `@freeworld/renderer-three` order; features must not import
  renderer-three directly (architecture rule). Keep them in sync if art styles change.
- Markup uses the shell Tailwind component classes (`fw-panel`, `fw-row`, `fw-buttons`,
  `fw-pair`, `fw-btn-alt`) plus base-layer heading/input/select styling, and keeps the legacy
  copy and element ids. React escapes all text.

## Work Guidance

- Panel styling comes from the shell SidePanel `.fw-panel` context in `tailwind.css`; use utilities/components for new visuals.
- Use Phosphor icons only if an icon is added (none currently, matching legacy).
- Update this file when panel contracts, drafts or labels change.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep -E '^apps/web/src/features/building'` → 0 errors.
- `pnpm run check:arch` reports no new errors.
- `pnpm run build:vite` succeeds.

## Child DOX Index

No child documents.

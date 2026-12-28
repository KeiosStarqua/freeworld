# features/worlds/

## Purpose

React `WorldsPanel` ported from the legacy `Worlds` side-panel section
(`apps/web/src/legacy/view.js`): realm overview, map export/import with preview + confirm gate,
archive export, restore-traveler link and the save/sync section.

## Ownership

- `WorldsPanel.tsx` — Atlas overview, realms list, map share/import preview, archive/restore and
  sync rows.
- `index.ts` — public surface (`WorldsPanel`).

## Local Contracts

- Component takes no props; reads runtime state/selectors (`selectViewSummary`, `selectSync`,
  `state.adapter.pendingImport`) and calls only `runtime.commands.*` (`exportMap`, `stageImport`,
  `confirmImport`, `cancelImport`, `exportArchive`, `openPanel`, `doAction`, `reconcile`,
  `togglePresence`).
- Map import keeps the legacy 8,000,000-byte limit (`MAP_TOO_LARGE` notice) and requires the
  preview → `Confirm merge` / `Cancel` step; import errors surface via
  `runtime.notice(runtime.errText(e))`.
- Restore traveler opens the `Traveler` panel (`commands.openPanel('Traveler')`), never restores
  inline.
- Sync rows mirror legacy: mode, save state (temporary offers Back up traveler), unsynced actions
  (shared offers Reconcile now), failures, and shared-only presence toggle + disclosure.
- Copy, labels from `packages/ui/src/strings.ts` (`worlds.*`, `sync.*`), draft-independent controls,
  and `world.css` classes/ids match legacy. React escapes all text; file input stays hidden behind
  the Merge map button.

## Work Guidance

- Keep `world.css` parity; `#page` scoped styles come from the shell SidePanel.
- Update this file when import rules, sync rows or labels change.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^apps/web/src/features/worlds'` → 0 errors.
- `pnpm run check:arch` reports no new errors.
- `pnpm run build:vite` succeeds.

## Child DOX Index

No child documents.

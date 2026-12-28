# features/social

## Purpose

Traveler rows and local safety actions shared by Map, Pack and other panels.

## Ownership

- `TravelerList.tsx` — `selectTravelers` rows: safety-filtered label, rounded coords, Walk
  (`walkToPeer`), block/unblock, mute/unmute. Reused by the Map panel.
- `PeerSafetyRow.tsx` — `selectPeerRows` rows (nearby travelers) with label, pk prefix and
  mute/unmute + block/unblock actions. Reused by the Pack panel; renders the legacy
  "No other travelers in sight." fallback when empty.
- `index.ts` — public surface: `TravelerList`, `PeerSafetyRow` (both take no props).

## Local Contracts

- State comes from `useRuntimeStore` + `@freeworld/game-runtime` selectors; actions are
  `runtime.commands.mute/unmute/block/unblock/walkToPeer` only. Labels are safety-filtered by
  selectors and escaped by React.
- Buttons keep legacy text (`tr('safety.*')`, `Walk`) and `data-peer`/`data-mute`/`data-block`/
  `data-unmute`/`data-unblock` hooks for parity; `type="button"` and keyboard focusable.
- The report form and muted/blocked list management stay in the owning Profile/settings panel.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^apps/web/src/features/social'` → 0 errors.
- `pnpm run check:arch` → no error-severity violations.

## Child DOX Index

None.

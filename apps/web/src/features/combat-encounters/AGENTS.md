# features/combat-encounters

## Purpose

Local P10 encounter preview UI (`EncounterSection`), embedded in the Map panel.

## Ownership

- `EncounterSection.tsx` — port of the encounter block in legacy `view.js` `case 'Map'`:
  NPC rows, active encounter view (phase, turn, enemy HP, telegraph, members, controls),
  resolve/reward/retry/close actions, journal row, and the available encounter list with
  start / peaceful entries.
- `index.ts` — public surface: `EncounterSection` (no props).

## Local Contracts

- Reads `selectEncounters` / `selectEncountersNpcs` and calls only `runtime.commands`
  (`startEncounter`, `chooseEncounter`, `resolveEncounter`, `retryEncounter`, `closeEncounter`).
  Renders `null` when no encounter registry is loaded.
- The runtime exposes the P10 view/journal as loose records; local interfaces in the component
  mirror `createEncounterView` / `projectEncounterJournal` (no game logic).
- Hidden NPC/journal rows render `safety.placeholder` and their settlement ref; never raw data
  through `dangerouslySetInnerHTML`.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^apps/web/src/features/combat-encounters'` → 0 errors.
- `pnpm run check:arch` → no error-severity violations.
- Playwright baseline "opens the Map panel" mounts the section without console errors.

## Child DOX Index

None.

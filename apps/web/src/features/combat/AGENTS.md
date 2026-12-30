# features/combat

## Purpose

Authoritative Rust encounters plus the clearly-labelled local P10 preview (`EncounterSection`), embedded in the Map panel.

## Ownership

- `EncounterSection.tsx` — authoritative encounter section from `selectEncounters(state).world`
  (`selectWorldEncounters`): start-world form (template/site/generation via engine `sites`/`wildlife`
  lookup and reach check), join/begin/light/heavy/guard/dodge/use-item/support/retreat/resolve/
  peaceful/settle/claim/missing/respawn controls, participants/enemy/telegraph/rewards; plus the
  legacy P10 preview block (NPC rows, preview controls, journal) labelled `map.localPreview`/`map.previewTag`.
- `index.ts` — public surface: `EncounterSection` (no props).

## Local Contracts

- Reads `selectEncounters` / `selectEncountersNpcs` / `selectors.selectTargetTile` and calls only `runtime.commands`
  (`startWorldEncounter`, `joinEncounter`, `beginEncounter`, `encounterChoice`, `resolveEncounterAction`,
  `retreatEncounter`, `peacefulEncounter`, `settleEncounter`, `claimEncounter`, `missingEncounter`,
  `respawnEncounter`, and local preview `startEncounter`/`chooseEncounter`/`resolveEncounter`/`retryEncounter`/
  `closeEncounter`). Renders `null` when no encounter registry is loaded.
- The runtime exposes the P10 view/journal as loose records; local interfaces in the component
  mirror `createEncounterView` / `projectEncounterJournal` (no game logic).
- Hidden NPC/journal rows render `safety.placeholder` and their settlement ref; never raw data
  through `dangerouslySetInnerHTML`.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^apps/web/src/features/combat'` → 0 errors.
- `pnpm run check:arch` → no error-severity violations.
- Playwright baseline "opens the Map panel" mounts the section without console errors.

## Child DOX Index

None.

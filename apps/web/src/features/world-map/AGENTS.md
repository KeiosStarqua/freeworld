# features/world-map

## Purpose

World map side panel (`MapPanel`): big map canvas, travelers list, home mark/recall, landmarks
and the encounters section.

## Ownership

- `MapPanel.tsx` — port of legacy `view.js` `case 'Map'`. Reads `useRuntime`/`useRuntimeStore`
  from `src/app/runtime.tsx` and pure selectors from `@freeworld/game-runtime`; draws the canvas
  only through `commands.drawMap(canvas, true)`.
- `index.ts` — public surface: `MapPanel` (no props).
- Map interactions (`walkTo` from canvas click/keyboard, `markHome`/`recallHome`, landmark
  `Walk`) go through `runtime.commands`; no game logic lives here.

## Local Contracts

- Renders `data-testid="map-canvas"` (also legacy id `big`) with the 145-tile click mapping and
  Enter/Space walk-to-target from the legacy view. Heading "Map" is drawn by the side panel.
- Composes `TravelerList` from `features/social/index.ts` and `EncounterSection` from
  `features/combat-encounters/index.ts`; never imports their internals.
- Copy and CSS classes (`.row`, `.buttons`, `.alt`, `<h2>`, `<small>`) mirror the legacy panel;
  all labels use `runtime.tr`. No `dangerouslySetInnerHTML`.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^apps/web/src/features/world-map'` → 0 errors.
- `pnpm run check:arch` → no error-severity violations.
- Playwright baseline "opens the Map panel" (`tests/e2e/baseline.spec.ts`).

## Child DOX Index

None.

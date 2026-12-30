# features/settings

## Purpose

Profile/settings panel and routes for FreeWorld: traveler display name, sound, motion and
quality controls, key rebinding, locale, sync summary, consent, safety lists/reports, plus the
standalone `/settings` and `/character` route screens.

## Ownership

- `ProfilePanel.tsx` — profile/settings body rendered by the side panel and `/settings`,
  including the Graphics section (`GraphicsSection`: Map style preview-card radios for Original
  vs Strata Surface, Local lighting segmented radios, Detail select, terrain status, experimental
  solo `strata-terrace-1` test-world enter/leave control per ADR 0016, Reset).
  Exposes `data-testid="display-name"` and the "Save or restore traveler" / "Field guide"
  navigation buttons. Also composes the sync and safety sections.
- `SettingsScreen.tsx` — standalone `/settings` page frame around `ProfilePanel`.
- `CharacterScreen.tsx` — composition of `TravelerPanel` + `JournalPanel` from
  `features/character/index.ts` for the standalone `/character` route.
- `index.ts` — public surface (`ProfilePanel`, `SettingsScreen`, `CharacterScreen`).
- `apps/web/src/screens/SettingsScreen.tsx` and `CharacterScreen.tsx` re-export these screens
  for routes.

## Local Contracts

- Components take no props; read `useRuntime()` / `useRuntimeStore(selector)` from
  `apps/web/src/app/runtime.tsx` and call `runtime.commands.*`. No game rules or store package
  imports in React.
- Zustand v5 selectors must return primitives or existing state references (never fresh objects
  per read) to avoid `useSyncExternalStore` loops.
- Import other features only through their `index.ts` (`../character/index.ts`).
- Radix `Switch` for boolean settings with `aria-label`; text inputs/selects have explicit
  `<label htmlFor>`. Graphics choices are native radio groups with visually hidden inputs:
  Map style is a `fieldset`/`legend` of preview cards (`Original`, `Strata Surface`) and Local
  lighting is a `role="radiogroup"` of segments (`Day`/`Dawn`/`Dusk`/`Night`); keep those
  accessible names and visible selected/focus states. Standalone screens add `fw-panel` next to
  `id="page"`; side-panel styling comes from the shell `.fw-panel` context in `tailwind.css`.
- Style card previews use the bundled thumbnails in `apps/web/src/assets/` (derived from
  `verification/evidence/strata-v1/original.jpg` and `river.jpg`); card/segment visuals are
  Tailwind utilities with `has-[:focus-visible]` rings on the labels.
- User-facing profile copy matches the legacy Profile panel; localized strings come from
  `runtime.tr` (`locale.*`, `sync.*`, `safety.*`, `journey.*`).

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep -E '^apps/web/src/(features/settings|screens/(SettingsScreen|CharacterScreen))'` — 0 errors.
- `pnpm run check:arch` — no new errors.
- `pnpm run build:vite` — succeeds.
- Playwright baseline: open Profile, click "Save or restore traveler", expect Traveler panel
  with `traveler-save` + `traveler-passphrase`; `display-name` shows the saved name; the
  streamed-graphics spec switches `Strata Surface`/`Dusk`/`foliage-low` by accessible radio and
  select, then asserts Reset returns to `Original`/`Day`/`auto`; the terrace spec enters and
  leaves the solo `strata-terrace-1` test world and asserts `worldInfo.terrainProfile`.

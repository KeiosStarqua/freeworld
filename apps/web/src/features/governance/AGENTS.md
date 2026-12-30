# features/governance/

## Purpose

React `VillagePanel` ported from the legacy `Village` side-panel section
(`apps/web/src/legacy/view.js`): land rules, halls, nation founding, joining/leaving and law toggles.

## Ownership

- `VillagePanel.tsx` — Land and membership section; hall rows, nation status/membership actions; renders `VillageGovernance` and `PartySection`.
- `VillageSections.tsx` — authoritative village/project/policy/owner/treasury controls (`selectVillages`) and party controls (`selectParties`) via runtime commands.
- `index.ts` — public surface (`VillagePanel`).

## Local Contracts

- Component takes no props; reads runtime state through `useRuntimeStore` and `selectors`, calls
  only `runtime.commands.*` (`openPanel`, `walkTo`, `setLaw`, `joinNation`, `leaveNation`,
  `foundNation`). No game rules in React.
- Nation name keeps the legacy `form:nation` draft key via `runtime.draftSnapshot()` /
  `commands.setDraft`; `Found nation` trims the name like legacy `val()`.
- `setLaw` receives the current `closed` flag (runtime sends the inverse `Law` action) so button
  labels match legacy (`Open land` ↔ `Reserve for members`).
- Command errors surface through `runtime.notice(runtime.errText(e))`; copy and legacy DOM ids
  match legacy; markup uses the shell Tailwind components (`fw-row`, `fw-buttons`, `fw-pair`,
  `fw-btn-alt`). React escapes all text.

## Work Guidance

- Panel styling comes from the shell SidePanel `.fw-panel` context in `tailwind.css`; use utilities/components for new visuals.
- Update this file when the panel contract or labels change.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^apps/web/src/features/governance'` → 0 errors.
- `pnpm run check:arch` reports no new errors.
- `pnpm run build:vite` succeeds.

## Child DOX Index

No child documents.

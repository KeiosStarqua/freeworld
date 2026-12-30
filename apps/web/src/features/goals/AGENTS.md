# apps/web/src/features/goals/

## Purpose

Full Guide side-panel feature ported from the legacy `view.js` `Guide` case: starter goal steps, alternative-path hints, next-goal chooser, task dismiss toggle, travel/community/saves help. The compact HUD goal card stays in `widgets/hud` (owned by R0).

## Ownership

- `index.ts` — public surface: `GuidePanel` (takes no props).
- `GuidePanel.tsx` — renders starter steps with Phosphor status icons (`Check`/`CaretRight`/`Circle`, `aria-hidden`), alternative wood hints, `NEXT_GOALS` rows when complete, the durable quest board (`QuestBoard` from `../character/index.ts`, hidden when the engine omits `progress`), zoom/hide-tip/open-panel actions and static help copy.

## Local Contracts

- Reads `useRuntimeStore((s) => s)` from `app/runtime.tsx`; selectors `selectMe` and `selectors.NEXT_GOALS` come from `@freeworld/game-runtime`; commands only (`chooseGoal`, `toggleTaskDismissed`, `hideTip`, `zoom`, `openPanel`).
- Goal model shape is narrowed locally (`GoalView`/`GoalStep`) from opaque `state.goal`; never compute goal completion in React.
- `tr` keys: `goals.*`, `economy.movementValue`, `economy.actionCost`, `traveler.notice`. Legacy static help paragraphs without string keys stay verbatim.
- Icons come only from `@phosphor-icons/react`; no emoji or `dangerouslySetInnerHTML`.

## Work Guidance

- Keep next-goal list driven by `selectors.NEXT_GOALS` from runtime so new goals added in `packages/ui` appear automatically.
- Keep step codes (`gather_wood`, `craft_planks`, else build) and needs counts (2 wood/planks/stone) in sync with legacy Guide.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^apps/web/src/features/goals'` → 0 errors.
- `pnpm run check:arch` — no new errors from this folder.
- `pnpm run build:vite` succeeds.

## Child DOX Index

No child documents.

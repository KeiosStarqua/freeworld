# features/character

## Purpose

Character domain UI: the Traveler backup/restore panel and the Journal panel (chronicle,
conflicts, encounter preview journal, P11 progression preview), ported from legacy `view.js`
panels `Traveler` and `Journal` and the `askName`/restore handlers.

## Ownership

- `TravelerPanel.tsx` — `traveler-passphrase` input and `traveler-save` ("Save traveler")
  button, restore file picker (`#restore`), staged-restore preview/confirm/cancel, temporary
  session backup reminder and identity consent block. Uses `commands.backupTraveler`,
  `restoreFromFile`, `confirmRestore`, `cancelRestore`, `confirmConsent` and
  `selectBackupReminder` / `selectConsent`.
- `JournalPanel.tsx` — `Chronicle · N actions`, Guide/Workshop jumps, encounter preview
  journal, `selectJournalRows` (safety-filtered, `selectWho`/`selectWorldName`), rejected
  actions, `CharacterProgress` (durable skills/quests) and the `selectProgression` preview
  (level bar, first-session steps, quests, season objectives, community projects with
  disabled contribution buttons, unlock tiers).
- `SurvivalStatus.tsx` — survival HUD section (`selectSurvival`): HP/hunger/stamina bars with
  numeric text and `role="progressbar"` ARIA values, low-stat/downed warnings (text + icon,
  never color alone), spawn anchor and the `commands.rest()` action; when downed it shows the
  `commands.respawn()` action instead of Rest. Renders nothing when a legacy engine omits
  `survival`.
- `CharacterProgress.tsx` — `SkillsSection` (`selectSkills`: per-skill level, XP and progress
  bar from the authoritative Rust `book.skills` thresholds/milestones), `QuestBoard`
  (`selectQuests`: active objectives/counters from `book.quests`, Accept →
  `commands.acceptQuest`, Claim → `commands.claimQuest`, completed/unlocked lists) and
  `CharacterProgress` combining both. Exports `QuestBoard` for `features/goals`.
- `index.ts` — public surface: `TravelerPanel`, `JournalPanel`, `SurvivalStatus`,
  `CharacterProgress`, `QuestBoard`, `SkillsSection` (all take no props).

## Local Contracts

- No game logic: reads runtime store/selectors via `useRuntime` / `useRuntimeStore` from
  `src/app/runtime.tsx` and `@freeworld/game-runtime`; all mutations go through
  `runtime.commands`. File/text restore keeps the legacy 4 KB guard and confirmation flow.
  Survival/quest UI renders only when `selectSurvival`/`selectSkills`/`selectQuests` report
  `present: true` (legacy v1 engines stay unchanged); errors are surfaced with
  `runtime.notice(runtime.errText(error))` and success is never faked locally.
- Copy comes from `runtime.tr` (`traveler.*`, `safety.consent*`, `progression.*`); legacy
  hardcoded copy (Chronicle heading, conflict heading, empty chronicle line, Guide/Workshop
  buttons) is kept verbatim. React escapes all text; no `dangerouslySetInnerHTML`.
- Uses the shell Tailwind component classes (`fw-row`, `fw-buttons`, `fw-btn-alt`, `fw-bar`,
  `fw-badge`) with `.fw-panel` descendants for headings/`small`, and keeps legacy ids
  `passphrase` / `restore` on inputs.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^apps/web/src/features/character'` → 0 errors.
- `pnpm run check:arch` → no new errors.
- Playwright baseline "opens Profile and the traveler export control" (Profile → Save or
  restore traveler → Traveler heading, `traveler-save`, `traveler-passphrase`).

## Child DOX Index

None.

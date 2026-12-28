# packages/ui/src/

## Purpose

Pure UI-facing P13 modules: localized strings, explicit UI state machines, the
single UI action adapter, goal planner, correction diffing, economy/progression
projections and the local encounter preview controller.

## Ownership

- `strings.js` — English + Vietnamese player copy, stable error codes and
  `translateError`; all display text stays out of reducers.
- `machine.js` — journey/identity state machines, selection epoch guard, draft
  store and profile-scoped reset helper.
- `adapter.js` — one action entry point for game actions, purchases, retries,
  map import/export, staged restore and local preview actions; ports are
  injected so Node tests need no DOM.
- `goals.js` — three-step starter goal, nearest-resource/renewable alternative
  planner (FW-041) and next-goal choices.
- `corrections.js` — old/new outcome comparison by stable action/listing ID.
- `economy.js` — P08 inventory projection (confirmed vs predicted, parked
  items), listing visibility and stable-ID purchase state.
- `progression.js` — P11 level/quest/season/community UI projection from the
  frozen `content/seasons/registry.json`; durable authority remains Rust/P00.
- `encounters.js` — P10 local preview controller wrapping `packages/encounters/src/**`;
  never signs rewards or mutates durable state.

## Local Contracts

- No DOM or Three.js access in these modules; `apps/web/src/main.js` renders them.
- Stable machine codes (`LISTING_CLOSED`, `STALE_TARGET`, `CONSENT_REQUIRED`,
  etc.) stay separate from localized text in `strings.js`.
- `main.js` routes player actions through `createActionAdapter`; buttons may not
  call `store.act` directly.
- Durable v2 authority (P08/P10/P11/P12 Rust/WASM) is not compiled in this
  environment; UI panels label P10/P11/P08 surfaces as previews and disable
  client minting/contribution.
- Do not add network or publication behavior here.

## Work Guidance

- Add new player-facing strings to both `en` and `vi`; `missingKeys` must stay
  empty.
- Keep JSON imports (`with { type: 'json' }`) so esbuild and Node agree.
- Record any behavior change in `verification/reports/P13.md`.

## Verification

- `node --test tests/ui/*.test.mjs`
- `node --test tests/browser-v2/fw040.test.mjs tests/browser-v2/fw041.test.mjs`

## Child DOX Index

No child documents.

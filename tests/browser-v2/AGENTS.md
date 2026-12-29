# tests/browser-v2/

## Purpose

P13 acceptance scripts that run in Node at the store + UI-adapter level because
Playwright/browser automation is unavailable in this environment. They cover
FW-040 (solo and two-profile signed shared journey, consent, restore, conflict
persistence) and FW-041 (depleted starter world alternative trace).

## Ownership

- `fw040.test.mjs` — solo/shared `session()` + `createActionAdapter` journey
  against the memory session store and `MockContractWorld`; staged restore, import
  consent, persisted conflicting packets across reload.
- `fw041.test.mjs` — drained-spawn plan from real v1 engine grid, P06 route
  validation, renewable grove path without reset; writes `fw-041.json` when
  `P13_WRITE_EVIDENCE=1`.

## Local Contracts

- Synthetic identities via `tests/fixtures/identity.ts`; no live Freenet node,
  no network, no browser launch, no real player data.
- Evidence gates write under `verification/evidence/P13/` only when
  `P13_WRITE_EVIDENCE=1`.
- These are Node/store/adapter tests, not browser DOM tests; reports must mark
  browser/Playwright and device checks UNTESTED/BLOCKED until run.

## Work Guidance

- Keep the store tests closing sessions and unref'ing timers so the suite exits.
- When Playwright becomes available, add browser specs next to these tests and
  record real viewport/keyboard/mobile evidence separately.

## Verification

- `P13_WRITE_EVIDENCE=1 node --test tests/browser-v2/fw040.test.ts tests/browser-v2/fw041.test.ts`

## Child DOX Index

No child documents.

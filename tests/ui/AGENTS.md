# tests/ui/

## Purpose

Node-level tests for P13 pure UI modules: strings/errors, state machines,
goal planning and FW-041 alternatives, economy visibility, correction diffing,
action adapter consent/staleness, P10 preview and static HTML/CSS wiring.

## Ownership

- `strings.test.mjs` — en/vi parity, translated errors, P11/P10 preview smoke.
- `machine.test.mjs` — journey/identity gates, selection epoch, profile reset,
  adapter spend consent.
- `goals.test.mjs` — starter three steps, next goals, FW-041 depleted spawn.
- `economy.test.mjs` — confirmed vs predicted, vanished listing, visibility.
- `corrections.test.mjs` — outcome ID comparison, correction/journal/retry.
- `adapter.test.mjs` — listing checks, consent, sanitized export/preview import.
- `ui-surface.test.mjs` — index.html/world.css accessibility hooks, main wiring,
  literal `tr(...)` keys present in strings.

## Local Contracts

- Synthetic IDs and deterministic fixtures only; no keys/travelers/node data.
- Browser DOM/Playwright behavior is not claimed here; browser gates stay
  UNTESTED until Playwright runs in an allowed environment.

## Work Guidance

- Keep tests fast and side-effect free; no network and no shipped output writes.

## Verification

- `node --test tests/ui/*.test.mjs`

## Child DOX Index

No child documents.

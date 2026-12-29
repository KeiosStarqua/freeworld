# tests/regression/

## Purpose

P15 independent release-review regression checks and positive security controls.
Tests under this directory use synthetic identities, mock contracts and the
per-session memory store only; no live node, network or real identity is used.

## Ownership

- `fw046-review-regressions.test.mjs` — regression tests for P15-01..P15-07
  and P15-12 plus stored-invalid-row tolerance, unavailable legacy IndexedDB saves,
  identity-persistence failure and v1/v2 envelope verification. All tests are
  normal passing checks after the remediation fixes.
- `review-controls.test.mjs` — passing positive controls for credential,
  export, import, presence-context and secret-handling separation.

## Local Contracts

- Do not weaken existing tests. Findings fixed by P15 remediation are asserted
  as normal passing tests; do not re-add `todo` markers for them.
- Source fixes for P15 are recorded in `verification/reports/P15-remediation.md`; original
  review reports under `verification/reports/security/` and `verification/reports/P15.md` stay untouched.

## Verification

- `node --test tests/regression/*.test.mjs` (expected: all regression tests
  and positive controls pass, exit 0).

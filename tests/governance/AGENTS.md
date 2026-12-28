# tests/governance/

## Purpose

P07 acceptance and safety verification: permission matrix, invitations/membership roles, hide+cancel policy trace, reversal/appeal, offline merge, local-only preferences, report/map export redaction, and passport restore hardening (FW-022..FW-024).

## Ownership

- `governance.mjs` — test-only JS mirror of `contracts/legacy-world/src/v2/governance.rs` (permission matrix, invites, membership recovery, signed governance replay, trade hide/cancel root).
- `governance.test.mjs` — Node tests for FW-022/FW-023, permission matrix, reversed role/policy revision, hide+cancel, reversal/appeal, offline merge, same display-name distinction, local block persistence/root independence, export redaction/import bounds/text escaping.
- `passport.test.mjs` — Node Web Crypto tests for v1 traveler compatibility and FW-024 identity/outbox preservation with staged restore.

## Local Contracts

- The JS mirror is verification scaffolding only; Rust remains production authority. `contracts/legacy-world/src/v2/governance.rs` Rust tests are checked in but uncompiled while local Rust builds are blocked.
- Synthetic identities only (`tests/fixtures/identity.mjs`); no live network/publication, no browser launch required.
- Evidence writes are gated by `P07_WRITE_EVIDENCE=1` and go to `verification/evidence/P07/`.

## Work Guidance

- Keep mirror semantics aligned with `contracts/legacy-world/src/v2/governance.rs` when either changes; record any discrepancy as a blocking integration note.
- FW-024 browser-level acceptance remains UNTESTED without Playwright; Node-level passport tests cover the logic.

## Verification

- `P07_WRITE_EVIDENCE=1 node --test tests/governance/governance.test.mjs tests/governance/passport.test.mjs`
- `node --test tests/rules.test.mjs` (v1 traveler compatibility regression)

## Child DOX Index

No child documents.

# evidence/P07/

## Purpose

Sanitized P07 verification evidence for FW-022, FW-023, FW-024, permission matrix, moderation/visibility and export redaction.

## Ownership

- P07-generated artifacts only: Node test logs, `fw-022.json`, `fw-023.json`, `fw-024.json`, `permissions-matrix.json`, `report-export.json`, `commands.txt`, `environment.txt`.

## Local Contracts

- Append-only for the task; never rewrite raw output to hide failures.
- No private keys, traveler files, node data or real traces; synthetic identities only.
- Rust native/WASM tests are not claimed here; they remain BLOCKED.

## Work Guidance

- Regenerate with `P07_WRITE_EVIDENCE=1 node --test tests/governance/governance.test.mjs tests/governance/passport.test.mjs`.

## Verification

- Reviewed by `reports/P07.md` claim table.

## Child DOX Index

No child documents.

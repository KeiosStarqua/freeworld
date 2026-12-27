# reports/release/

## Purpose

P16 release-engineering decisions and packaging records: per-tier/profile gate
decisions, known limitations, release-specific rollback/ops/incident pointers
and release notes for the 0.2.0-proposed candidate.

## Ownership

- `DECISION.md` — authoritative gate-by-gate decisions for Open/Stewarded and local/pilot/canary/broad, unresolved risks, demonstrated player count and next-step owners.
- `KNOWN-LIMITATIONS.md` — consolidated limits/blocked/untested items for this candidate.
- `ROLLBACK.md`, `OPS.md`, `INCIDENT-MODERATION.md` — release-specific procedures pointing to `docs/runbooks/`.
- `RELEASE-NOTES.md` — package contents, change summary, build identity, migration/recovery notes and limits.

## Local Contracts

- Never claim PASS for an unrun case or fabricate security/approval signoff.
- Keep tier/profile decisions separate; external actions require explicit additional authorization.
- Reference sanitized evidence paths only; no private keys, traveler files, node data or real identities.

## Verification

- `bash scripts/release/gate-all.sh` reproduces the tier decisions (expected NO-GO).
- `bash scripts/release/verify-release.sh` checks candidate integrity offline.

## Child DOX Index

No child documents.

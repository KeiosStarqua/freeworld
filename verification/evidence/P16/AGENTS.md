# evidence/P16/

## Purpose

Sanitized P16 release-engineering evidence: integration/static wiring checks,
clean JS build comparison, checksums/manifest verification, Node test reruns,
SBOM, release gate decisions, hygiene scan and environment/blocked records.

## Ownership

- P16 owns this directory; no prior evidence was modified.

## Local Contracts

- Raw sanitized logs only; use relative paths, no private keys, traveler files,
  node data, real identities or machine-specific secrets.
- Do not rewrite logs to hide failures; BLOCKED/UNTESTED/NO-GO remain labeled.

## Verification

- `bash scripts/release/build-clean.sh`; `bash scripts/release/verify-release.sh`;
  `bash scripts/release/gate-all.sh || true`; `npm test`; full Node suite;
  `node scripts/release/sbom.mjs`; see `reports/P16.md` for commands/results.

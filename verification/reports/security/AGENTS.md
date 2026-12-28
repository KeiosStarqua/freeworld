# reports/security/

## Purpose

P15 independent release-review outputs: review report, retained-data inventory,
dependency/provenance inventory and machine-readable security issue ledger.

## Ownership

- `REVIEW.md` — independent code/configuration review, trust boundaries,
  FW-046/FW-047/FW-048 assessment and per-tier GO/NO-GO recommendation.
- `DATA-INVENTORY.md` — inventory of data retained by browser, traveler files,
  exports, host-map backups, contract state and evidence.
- `DEPENDENCY-INVENTORY.md` — npm/Cargo/third-party dependency and notice
  summary referencing `evidence/P15/dependency-inventory.json`.
- `issues.json` — machine-readable issue ledger (severity, file/line,
  reproduction, impact, status, evidence, owner, retest, recommended fix).

## Local Contracts

- Sanitized only: no private keys, passphrases, traveler files, node data or
  real player traces. Synthetic fixtures only.
- Do not fabricate an external security signoff. FW-048 remains UNTESTED until
  an independent human/external review is actually performed.
- Do not fix source modules from this directory; recommended fixes are owned
  by the named component owners.

## Verification

- Issue reproductions: `node --test tests/regression/*.test.mjs` (positive
  controls pass; open finding reproductions report `todo` failures).
- Evidence: `evidence/P15/`.

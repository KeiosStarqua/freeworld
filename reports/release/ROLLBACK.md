# Release rollback record (candidate 0.2.0-proposed)

Status: NO-GO; rollback rehearsal FW-050 **UNTESTED** · Owner: release owner

Full procedure: `docs/runbooks/rollback-recovery.md`. This record states the
release-specific rollback decisions for the candidate.

- Stop promotion/publication; do not delete or rewrite history, backups or evidence.
- Pause steward writes only if a future P05 operator exists (Stewarded unavailable).
- Warn users with affected build/manifest digest and recovery instructions.
- Preserve both history branches/exports (map exports, encrypted traveler files,
  host-map backups) and the previous checksum-verified client/contract bundle.
- Restore previous trusted UI only from checksum-verified artifacts; keep
  `fixtures/v1-baseline/` immutable (v1 baseline fallback/reference).
- Open replicas can continue writing after the official client stops; never promise
  deletion/revocation of replicated bytes.
- Migrate only after a reviewed diff and owner approval; never silently upgrade an
  Open save to Stewarded.
- Successor site: only the designated release owner holding the offline website
  signing key signs it; publish successor `release-manifest.json` SHA-256 and
  `SHA256SUMS` through the prior trusted page plus out-of-band channel; players
  verify website key/address and embedded atlas contract ID (`bin/key`) before use.

## FW-050 rehearsal (not run)

Procedure is in `docs/runbooks/rollback-recovery.md` §3. Required outcome: both
branches retained, reconciliation report and owner recorded, no unexplained value
drift. Current status: **UNTESTED / BLOCKED** (no local-node/browser session run in
P16; no live publication authorized). Evidence slot: `evidence/P16/fw-050.txt`
(records blocked/untested status only).

## Candidate rollback / removal

- P16-created paths can be removed to revert release engineering work: `scripts/release/`,
  `docs/runbooks/`, `reports/release/`, `evidence/P16/`, `tools/gate.py`,
  `acceptance.csv`, `results-open.csv`, `results-stewarded.csv`,
  `release-manifest.json`, regenerated `SHA256SUMS`/`dist/`/`FreeWorld.html`,
  `reports/P16.md`, `reports/P16.json`. Restore previous `dist/`/`FreeWorld.html` from
  the prior trusted release archive if reverting.
- Integration wiring in `rules/lib.rs`, `rules/v2/mod.rs`, `rules/v2/economy.rs`
  (refund_community) can be reverted separately; v1 modules/fixtures unchanged.
- Preserve `fixtures/v1-baseline/`, P00–P15 artifacts, user pack inputs and pre-existing
  user changes.

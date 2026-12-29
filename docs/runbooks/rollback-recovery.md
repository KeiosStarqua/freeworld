# Rollback and recovery runbook

Status: procedure only; FW-050 rollback rehearsal **UNTESTED** on this candidate · Owner: release owner / incident owner

## 1. Rollback principles

Rollback is explicit and preserves evidence. Open is hostless: after the official
client stops or a successor site is published, existing Open replicas can continue
writing. Never promise deletion or revocation of already replicated data.

1. **Stop promotion**: halt website/atlas publication and stop pointing players at the
   new site; leave the previous trusted client/artifact available.
2. **Pause steward writes where supported**: Stewarded is unavailable/disabled (P05
   absent). If a future P05 operator exists, pause operator ordering/writes and keep
   decision/audit records; never claim network consensus.
3. **Warn users**: post a clear notice on the current site/channel with the incident
   reference, affected build/manifest IDs, what data is safe, and the rollback target.
4. **Preserve both histories**: keep the old and new signed logs/exports, node data
   backups (sanitized from evidence), host-map backups and both traveler identities;
   do not overwrite or prune either branch.
5. **Restore the previous trusted UI**: use the checksum-verified prior release
   artifact (or `tests/fixtures/legacy/v1/` for the v1 baseline) with its matching
   `artifacts/wasm/contract.wasm`, `artifacts/genesis/atlas` and `artifacts/keys/key`; verify checksums before serving.
6. **Retain exports**: keep map exports and encrypted traveler files; remind players
   that passphrases are unrecoverable if lost.
7. **Migrate only after a reviewed diff**: compare roots, balances/escrow totals,
   applied/rejected actions and reconciliation report; obtain owner approval; never
   silently upgrade an Open save to Stewarded.
8. **Successor site trust**: only the designated release owner (holder of the offline
   website signing key) may sign the successor website. Publish the successor build's
   `artifacts/manifests/release-manifest.json` SHA-256 and `SHA256SUMS` through the previously trusted page
   and an out-of-band channel; players verify the website address/key and the embedded
   atlas contract ID (`artifacts/keys/key`) before restoring travelers. Keep `releaseAuthorized:
   false` in the candidate manifest until approvals are recorded.

Open data cannot be recalled from peers. Moderation hides are visibility-only and
never delete or rewrite history (`verification/reports/P07-moderation-runbook.md`).

## 2. Incident branches and reconciliation

- Keep both branches as signed histories; do not delete tombstones or use arrival-order
  eviction.
- Produce a reconciliation report naming: build/manifest digest, incident owner,
  branch IDs/roots, balances/escrow totals before/after, unexplained differences,
  retained backups, and the named owner who approves the next step.
- If roots diverge or corruption/exposure is suspected, stop promotion and follow
  `incident-moderation.md`; preserve raw evidence sanitized.
- Recover a client save via encrypted traveler (staged restore with explicit
  confirmation) and a map via preview/confirm import (solo/shared consent). A shared
  import publishes signed events to that atlas; export/import never includes private
  keys or live presence.

## 3. FW-050 rehearsal procedure (not yet run)

Use synthetic identities only on a disposable local node/private loopback lab; no
publication and no real data.

1. Start from a verified candidate or preserved v1 baseline; record its manifest/
   checksums and build identity.
2. Create new synthetic writes on the node (e.g. gather/craft/trade/home with a
   synthetic identity); export map/traveler and record roots/balances/escrow.
3. Simulate a failed upgrade/rollback trigger: stop promotion, keep the new branch
   export, restore the previous trusted UI/artifact and verify checksums.
4. Restore synthetic traveler/map to a third disposable profile; compare durable roots,
   balances and escrow against pre-rollback totals; document any expected provisional
   differences.
5. Write a reconciliation report with both branch exports retained and name an owner
   for cleanup/next step; store sanitized evidence under `verification/evidence/`.
6. Record PASS only if both branches are retained, no unexplained value drift occurs,
   and the report/owner are recorded; otherwise mark FAIL/BLOCKED. P16 did not run
   this rehearsal (no live local node/browser session authorized in this environment),
   so FW-050 remains **UNTESTED**.

## 4. Tooling references

- Migration/snapshot tooling: `tools/migration/` (`--dry-run`, `verify`, `cutover`
  with explicit confirmation) and `scripts/restore/restore-v2.ts`; see
  `docs/runbooks/migration-recovery.md`.
- Host-map read-only subscriber: `FW_PORT=<port> npm run host-map [-- --once]`.
- Rollback artifacts: keep `tests/fixtures/legacy/v1/` immutable; retain prior
  checksum-verified `artifacts/web/`/`artifacts/web/FreeWorld.html` archive separately, never by editing
  shipped artifacts in place.

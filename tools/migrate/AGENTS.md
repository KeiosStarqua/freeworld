# tools/migrate/

## Purpose

P09 runnable Node tooling for SnapshotV2 archives, legacy v1 map migration and restore/rollback preparation (Rust authority lives in `contracts/legacy-world/src/v2/snapshot.rs`, currently uncompiled).

## Ownership

- `canonical.mjs` — canonical JSON, SHA-256, profile/domain derivation and Ed25519 verify/sign helpers mirroring `contracts/legacy-world/src/v2/profile.rs` and `protocols/world/v2/specification.md`.
- `snapshot-format.mjs` — SnapshotV2 header/section framing, archive container (raw/gzip), Open checkpoint decisions, successor atlas descriptors, Stewarded operator anchors/bundles, max verified total order, rotation/deletion guards and covered-record dedupe.
- `archive-store.mjs` — temp+fsync+atomic rename store, one good predecessor, crash recovery, stale-backup rejection and reconciliation-gated rollback.
- `legacy-migration.mjs` — pinned v1 engine replay/classification, explicit mapping/diff/claims, deterministic report/genesis binding, idempotent opt-in cutover, verify.
- `migrate.mjs` — CLI: `dry-run`, `verify`, `cutover` (`--confirm-cutover` required; local namespace only).

## Local Contracts

- Additive snapshot revision `freeworld.snapshot.p09.v1`; migration revision `freeworld.migration.p09.v2` (adds initialized P10/P11 extension sections); frozen protocol fixture version 1 and `protocols/world/v2/specification.md` are not reinterpreted.
- Pinned extension payload schemas (snake_case canonical fields): `ext.p10.encounters` (`freeworld.snapshot.p10.encounters.v1`) and `ext.p11.progression` (`freeworld.snapshot.p11.progression.v1`); malformed/missing/unknown fields are rejected.
- Legacy v1 files are read-only: never rewrite `examples/Reed-Landing.json` or any player save; migration writes only a new v2 profile directory.
- No private keys, presence/transient avatars or personal preferences in snapshots; validation rejects forbidden sections/fields.
- No network, publication or live deployment; cutover is explicit/local. Stewarded without P05/operator falls back to Open with explicit `STEWARDED_UNSUPPORTED`, never fake consensus.
- Open checkpoints are acceleration caches and never authorize pruning the original signed log. Missing archive copies prevent deletion of covered hot segments.

## Work Guidance

- Keep JS/Rust snapshot framing and the pinned `tests/migrations/fixtures/p09-snapshot-vector.json` aligned when schemas change (requires a reviewed snapshot revision).
- gzip is provided by Node `zlib` with bounded `maxOutputLength`; Rust/WASM gzip requires a P00-approved standard codec seam (`encode_archive_with`/`decode_archive_with`).
- P10/P11 re-run completed; re-run P09 again if P10/P11 fields or content versions change (extension hooks `ext.<owner>.<name>`).

## Verification

- `node --test tests/migrations/migrations.test.mjs`
- `P09_WRITE_EVIDENCE=1 node --test tests/migrations/migrations.test.mjs` — regenerates `verification/evidence/P09/` artifacts.
- `node tests/migrations/make-fixtures.mjs` — regenerates the pinned P09 snapshot vector.
- `node tools/migrate/migrate.mjs dry-run --legacy examples/Reed-Landing.json`

## Child DOX Index

No child documents.

# scripts/restore/

## Purpose

P09 restore/archive CLI for SnapshotV2 archives and Stewarded certified bundles. Node-only; no network or publication.

## Ownership

- `restore-v2.mjs` — CLI commands `verify`, `restore`, `status`, `recover`, `rollback`, `verify-bundle`, `restore-bundle`.

## Local Contracts

- Validate archives/bundles completely before writing; activation uses temp+fsync+atomic rename and keeps one good predecessor.
- Interrupted/truncated/corrupted archives are never activated; recovery promotes only a valid predecessor and never resurrects a stale backup over valid newer state.
- Rollback after new writes requires a reconciliation report (`freeworld.rollback-reconciliation.v1`) and retains both branch archives; no silent pointer rewind.
- Uses shared modules under `tools/migration/`; never edits legacy v1 saves or publishes.

## Work Guidance

- Commands print machine-readable JSON; errors use literal codes on stderr and exit code 2.
- Archive layout: `snapshots/<snapshotDigest>.snapshot`, `active.json`, `predecessor.json`, `rollback-verification/reports/`.

## Verification

- `node --test tests/migrations/migrations.test.ts`
- `node scripts/restore/restore-v2.ts status <dir>`

## Child DOX Index

No child documents.

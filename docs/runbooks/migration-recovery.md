# Migration and recovery runbook

Status: tooling/Node smoke only; live migration and browser restore **UNTESTED** · Owner: P09/P16 operations

## 1. Preserved v1 baseline

- `fixtures/v1-baseline/` is immutable read-only rollback reference (57 files, 56
  checksums; `SHA256SUMS` digest `e0391f6f4d8191b47a6e02dedc267822dca5d6aca97db64e4d7cfe3568eec0b2`).
- v1 domain `freeworld/v1/archipelago`, atlas ID
  `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, 41-action Reed Landing sample preserved.
- Never edit v1 packets/domain/saves to reinterpret old history. Changing action meaning
  requires a new domain, release manifest and contract ID.

## 2. Save namespaces and opt-in rules

- v2 durable saves live in a new namespace (`freeworld-v2-*`); legacy v1 events are
  read-only and opened only with explicit `importLegacy`/opt-in. Default sessions never
  create/write the v1 database or auto-merge v1 events (decisions 0007/0008).
- Map import is explicit preview/confirm (default `confirmed:false`; shared sessions need
  explicit confirmation) and bounded (8 MB / event/depth/schema/control-char checks).
- Traveler restore is staged: validate/wrap file, show old/new identity and outstanding
  claims, require explicit confirmation, atomically persist identity; failure preserves
  old identity/queue. Wrong passphrase or truncated file changes nothing.
- Presence is separate from durable saves/roots; export excludes private keys and live
  presence.

## 3. Snapshot/archive/migration tooling (Node CLI mirror, smoke-tested only)

Commands (run only on disposable copies; never on live production saves):

```bash
node tools/migrate/migrate.mjs --help        # dry-run / verify / cutover (--confirm-cutover)
node scripts/restore/restore-v2.mjs --help   # archive verify / restore / status
```

- Always run `dry-run` and inspect the diff first; cutover requires explicit confirmation.
- Verify archive integrity before activation; a truncated/corrupt archive must be refused
  and the previous good copy retained.
- Re-run snapshot coverage after P10/P11 fields/content changes (P09 follow-up).
- Rust snapshot/replay authority in `contracts/legacy-world/src/v2/snapshot.rs` is wired but uncompiled/
  unverified in this environment; Node tooling is a mirror, not a production authority.
- Local node migration/restore rehearsal is **UNTESTED**; no real node/save was touched.

## 4. Recovery checklist (synthetic/local only until approved)

1. Record current build manifest digest, atlas contract ID and backup paths.
2. Preserve encrypted traveler file and map export; never delete originals before verification.
3. Restore traveler in a fresh profile via staged confirmation; verify public ID and
   inventory reconstructed from map.
4. For archive restore, verify checksum/stream/decode first; restore to a new path;
   compare roots, balances/escrow and open offers.
5. If anything differs unexplained: stop, keep both branches/exports, follow
   `docs/runbooks/rollback-recovery.md` and record a reconciliation report.

## 5. Known limits

- No server-side key recovery; lost passphrases cannot be recovered.
- Open history is append-only/unbounded; no promise of deletion/revocation.
- Host-map backup is local only; recovery edge cases (P15-11) remain open.

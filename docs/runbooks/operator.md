# Operator runbook

Status: **NO-GO / not authorized for any external publication** · Candidate: `0.2.0-proposed` · Owner: release owner (P16)

This runbook is the operational procedure for building, verifying and staging the
FreeWorld candidate. It never authorizes publication. Any external step additionally
requires an explicit human approval reference (see `canary-approval.md` and
`wan-test-ticket.md`).

## 1. Preconditions and honest environment state

- Fresh checkout of the candidate tree; keep local secrets, node data, traveler files and other untracked user files out of git.
- Pin versions: Node 24 is the project baseline; this environment has Node v22.23.4 (deviation).
  `npm ci` needs network access and is not run offline; lockfiles must match P00 digests.
- Rust: use a permitted hosted/remote build only as project rules allow. In this environment
  `cargo`/`rustc`/`justrust` local builds are prohibited/unavailable, so `npm run compile`
  and Rust/WASM tests are **BLOCKED**. The shipped `artifacts/wasm/engine.wasm` and `artifacts/wasm/contract.wasm`
  are the preserved v1 baseline artifacts, not a v2 build.
- Freenet tools: `freenet 1.0.0 (7907b3fce619)`, `fdev 0.3.344` (installer `scripts/setup/install-tools-linux.sh`
  pins and SHA-256-verifies the two Linux musl binaries into `.tools/`).
- Browser checks need Python Playwright/Chromium; absent in this environment (**UNTESTED/BLOCKED**).
- Never start a live public node, publish a website/atlas, use real identities or paste
  untrusted content into logs/evidence.

## 2. Build identity and offline verification

Run from the repository root. Heavy builds go through pueue per project rules.

```bash
# 1. v1 rollback fixture integrity (must stay immutable)
(cd tests/fixtures/legacy/v1 && sha256sum -c SHA256SUMS)

# 2. If a permitted Rust toolchain exists, rebuild both WASM targets and key:
#    (blocked in this environment; do not substitute a fake build)
#    npm run compile

# 3. Two clean JS builds + compare to repo artifacts/web/FreeWorld.html
bash scripts/release/build-clean.sh            # or via pueue task

# 4. Regenerate candidate checksums and deterministic manifest after assembly
node scripts/release/manifest.ts
bash scripts/release/update-checksums.sh
bash scripts/release/verify-release.sh

# 5. Evidence gate (all profiles x tiers; exits 1 for NO-GO)
bash scripts/release/gate-all.sh || true
```

Expected candidate identity fields live in `artifacts/manifests/release-manifest.json` (schema
`freeworld.release-manifest.v1`): source digest, contract/browser WASM digests, `artifacts/keys/key`
(`4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`), `artifacts/genesis/atlas` literal domain
(`freeworld/v1/archipelago`), dist and standalone HTML digests, lockfile digests,
v1 baseline digest, gate inputs and `releaseAuthorized: false`.

The release identity used by `tools/verification/gate.py` is `sha256sum artifacts/manifests/release-manifest.json`.
If any source, artifact, lockfile or doc changes after assembly, regenerate checksums
and the manifest; never hand-edit a digest. `scripts/release/manifest.ts --check`
must pass before staging.

## 3. Gate rules and decisions

`tools/verification/gate.py` is an evidence inventory only; it never authorizes deployment.
It requires every scenario at or below the requested tier for the profile to be
`PASS` with matching build digest, profile, reviewer/observed fields and evidence
file SHA-256. Missing/non-PASS outcomes produce `NO-GO`. Current candidate results
are recorded in `verification/results/open.csv` and `verification/results/stewarded.csv`; the per-tier
decision and unresolved risks are in `verification/reports/release/DECISION.md`.

- Local, pilot, canary, broad: **NO-GO** (both profiles).
- Stewarded: **unsupported/disabled** (P05 absent; never enable silently).
- `verification/reports/release/DECISION.md` is the authoritative decision record; a gate tool
  returning "EVIDENCE COMPLETE — HUMAN REVIEW REQUIRED" is still not publication approval.

## 4. Local disposable staging (not run by P16; requires local-only authorization)

Perform only with synthetic identities and disposable folders/ports; never publish
to a public/network node during staging.

1. Use a disposable node directory/port (for example `FW_NODE_DIR=/tmp/opencode/fw-p16-node`,
   `FW_PORT=17510`; local node never uses 7509). Keep node control API on loopback.
2. Publish the game/site only to that local node (`FW_PORT=17510 bash scripts/freenet/publish.sh --local`
   with `FW_RELEASE` pointing at the built tree, or `scripts/lab/netns.sh` for the isolated
   private lab). Record the **website identifier** and the distinct **atlas data contract ID**.
3. Script and record: first visit in two independent profiles, duplicate order race,
   lost connection/reconnect, export map/traveler, node restart, third-profile restore,
   old-client compatibility (restore from `tests/fixtures/legacy/v1/`), and failed-upgrade
   recovery. Use synthetic keys only; keep raw logs sanitized.
4. Run the read-only subscriber (`FW_PORT=<port> npm run host-map -- --once`) and verify it
   fetches data by contract identity. Backups are local (`0600`, predecessor file).
5. Compare total balances and escrow before/after recovery, durable roots, and retained
   map exports. Mark each unrun step UNTESTED/BLOCKED in evidence.
6. Clean up only the disposable node processes/workdirs you created; verify no leftovers.

Current P16 environment: local node/browser staging was **not run** (constraints: no live
publication, Playwright absent); record this as BLOCKED/UNTESTED, not PASS.

## 5. Publication (manual, never automatic)

- `scripts/freenet/publish.sh --network` targets a network node (default port 7509) and makes the
  site/atlas publicly discoverable. Never run it without a separate approval reference
  and a current gate decision + clean manifest verification.
- The publisher prints the website address and the atlas instance ID. Give players the
  website URL; the atlas ID in `artifacts/keys/key` identifies the data contract. A different
  website signing key does not isolate world data.
- Keep the website signing key backup outside the repo (`~/.config/freenet/website-keys`);
  never commit keys or node data.
- Stop on: data corruption, exposure, divergent roots, unsupported node behavior,
  capacity/resource threshold breach, or missing approval. See `rollback-recovery.md`
  and `incident-moderation.md`.

## 6. Replica backup and recovery

- `FW_PORT=<port> npm run host-map` keeps a read-only replica; `--once` writes one snapshot.
- Backup files are local only; use Map import / explicit reviewed restore to bring data
  back. Never promise network retention or deletion.
- Keep `tests/fixtures/legacy/v1/` intact as the rollback client/contract reference.

## 7. Evidence hygiene

- Store sanitized evidence under `verification/evidence/P16/` or per-task evidence directories; no
  machine-specific secrets, private keys, passphrases, traveler files or node data.
- Avoid absolute home paths in new logs; use relative paths/commands.
- Report exact commands, exit codes, durations/units and environment versions.

## 8. Related documents

- `docs/runbooks/rollback-recovery.md`, `docs/runbooks/wan-test-ticket.md`,
  `docs/runbooks/canary-approval.md`, `docs/runbooks/incident-moderation.md`,
  `docs/runbooks/migration-recovery.md`, `docs/runbooks/player-guide-vi.md`,
  `docs/runbooks/consent-and-support.md`
- `docs/build-manifest.md`, `docs/module-ownership.md`, `docs/dependency-ledger.md`,
  `verification/reports/release/DECISION.md`, `verification/reports/release/RELEASE-NOTES.md`

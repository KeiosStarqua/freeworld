# FreeWorld 0.2.0-proposed — release notes (candidate, NO-GO)

Date: 2026-12-27 · Package: source + built solo client (`dist/`, `FreeWorld.html`) +
preserved v1 contract/WASM + fixtures/tests/runbooks/evidence · Status: **local
candidate only; NO-GO for local/pilot/canary/broad; no publication authorized**

## Package contents

- Source: `rules/`, `src/`, `content/`, `balance/`, `scripts/`, `tools/`, `tests/`,
  `examples/`, `fixtures/` (including immutable `fixtures/v1-baseline/`), `docs/`,
  `reports/`, `evidence/`.
- Built solo client: `dist/index.html`, `dist/world.css`, `dist/world.js`,
  `FreeWorld.html` (rebuilt offline from the candidate source; includes license/notices).
- Contract/browser WASM: `bin/engine.wasm`, `bin/contract.wasm` (preserved v1 baseline;
  not rebuilt), `bin/atlas` (24 literal bytes), `bin/key`, `bin/genesis.json`.
- Release identity: `release-manifest.json` (`schema freeworld.release-manifest.v1`),
  `SHA256SUMS`, `results-open.csv`, `results-stewarded.csv`, `acceptance.csv`,
  `tools/gate.py`, `scripts/release/`.
- Documentation: `README.md`, `ARCHITECTURE.md`, `VERIFICATION.md`, `docs/runbooks/**`
  (operator, rollback/recovery, WAN/canary tickets, incident/moderation, migration,
  Vietnamese player guide, consent/support), `reports/release/**`.

## Changes since v1 baseline (0.1.0)

- v2 protocol/reducer/incremental replay/sync (P02/P03 JS verified; Rust uncompiled),
  P04 sync/outbox/presence/storage/map import, P06 motion, P07 governance/safety,
  P08 economy ledger, P09 snapshots/archive/migration tooling, P10 encounters,
  P11 progression/seasons/community, P12 rendering/accessibility, P13 playable UI/
  save UX incl. start chooser, staged restore, explicit import consent, P14 private
  multi-node lab, P15 independent review + remediation, P16 release engineering
  (module wiring, rebuilt bundle, manifest/checksums/gate/runbooks).
- v1 packets/domain/ID/saves and `fixtures/v1-baseline/` preserved unmodified; v2 saves
  use a new namespace; v1 import is explicit opt-in only.
- P15 remediation fixed unverified-packet persistence/dedup issues, staged-restore
  outbox pause, import confirmation default, legacy v1 DB auto-open, legacy presence
  verification, staged restore persistence errors and nation-scope moderation flattening.

## Build identity and verification

- Two clean-directory JS builds matched and matched repo artifacts; `SHA256SUMS`
  regenerated to current tree; `tools/local-gate.sh` PASS; v1 fixture 56/56 OK;
  `release-manifest.json` self-check passes; 192 Node tests pass (Node v22.23.4,
  includes P14 lab model; `npm test` 11 pass; Reed Landing 5 pass).
- See `evidence/P16/build-clean.txt`, `evidence/P16/all-node-tests.txt`,
  `evidence/P16/verify-release.txt`, `evidence/P16/release-gate.txt`,
  `reports/P16.md` for exact digests/commands/results. Build identity digest is printed
  by `node scripts/release/manifest.mjs --check`.

## Gate decisions (summary)

| Tier | Open | Stewarded |
| --- | --- | --- |
| local | NO-GO | NO-GO (unsupported) |
| pilot | NO-GO | NO-GO (unsupported) |
| canary | NO-GO | NO-GO (unsupported) |
| broad | NO-GO | NO-GO (unsupported) |

Gate-by-gate evidence and next-step owners: `reports/release/DECISION.md`.
Unresolved risks/limits: `reports/release/KNOWN-LIMITATIONS.md`.

## Migration and recovery

- Preserve traveler/map exports; staged traveler restore with explicit confirmation;
  map import preview/confirm; v2 namespace; never auto-import/merge old saves.
- Node migration/archive tooling: `tools/migrate/`, `scripts/restore/`; run dry-run/
  verify first on copies (`docs/runbooks/migration-recovery.md`).
- Rollback: `docs/runbooks/rollback-recovery.md` and `reports/release/ROLLBACK.md`.
  No promise of deletion/revocation of replicated Open history.

## Known limitations (short)

Rust v2/WASM uncompiled (only v1 baseline binaries); no proven admission/capacity
envelope (public writes NO-GO); no browser/Playwright/live-node/WAN/physical-device
evidence for this candidate; no external independent security review; Stewarded/ P05
unavailable; v2 action extensions not in frozen protocol fixture version 1; CSP not
yet shipped; dependency advisory audit offline blocked; Node 22 deviation.

## Support / consent / change log

`docs/runbooks/consent-and-support.md`, `docs/runbooks/player-guide-vi.md`;
change log above and in `reports/P16.md`; status history in `reports/`.

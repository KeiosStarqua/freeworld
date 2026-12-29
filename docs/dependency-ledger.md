# Dependency ledger (P00 / FW-001; P16 release update)

Status: Accepted (P16 actual release/interop status) · Owner: P00/P16 · Date: 2026-12-27

## Immutable input references

| Input | Location | Digest / value | Status |
| --- | --- | --- | --- |
| v1 reference tree | `FreeWorld-Agent-Pack/FreeWorld/` | 57 files; `SHA256SUMS` digest `e0391f6f4d8191b47a6e02dedc267822dca5d6aca97db64e4d7cfe3568eec0b2` | Verified: 56 listed files OK, exit 0 |
| v1 rollback fixture | `tests/fixtures/legacy/v1/` (read-only) | same 57 files and digest; sorted file-list digest `bc2e65ad9f1f6d324fd86de006311d44c3ee40af4fc1c736ec8d6de3024a9e13` | Created and verified |
| v1 archive hash named by pack | not present in workspace | `991704a70f64606cdbbec47732e2f4c372ede3fcb35145a0d122b99228d4c52b` | BLOCKED: archive bytes not supplied; extracted tree verified instead; workspace pack zip digest is `fe1024c1699afa53636912cb20845b871690ecf36f3ea19afcdd95c7e531ab34` |
| Pack manifest | `FreeWorld-Agent-Pack/PACK-SHA256SUMS` | `237cc3f4905794552db9cd59bb3218e4f304aa677c9e69de7f6c5cc7b5b4000f` | Verified: 85 entries OK, exit 0 |
| Roadmap | `FreeWorld-Agent-Pack/ROADMAP.json` | `1924d71fc3c484bf9196e8bc057420c423c10609a97af87ba5394473fd5fb726` | Read |
| Acceptance matrix | `FreeWorld-Agent-Pack/verification/acceptance/acceptance.csv` | `a59ab3f88c191b4a23e0878ac1d1e2609476029bb8d0df0a754d1798de129e6a` | Read |
| P00 prompt | `FreeWorld-Agent-Pack/prompts/P00.md` | `44650a5258b9b31881f1753fdff09cf04442d83bfa1957b6794b2f36fdb016af` | Read |
| v1 atlas domain | `tests/fixtures/legacy/v1/bin/atlas` | 24 bytes `freeworld/v1/archipelago`, no trailing newline; sha256 `d76e07f5db0fa9fef027dc5bb8fabdeb7d9837dd162dc89bb60101645ce10227` | Verified |
| v1 atlas ID | `tests/fixtures/legacy/v1/bin/key` | `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3` | Verified |
| v1 contract WASM | `tests/fixtures/legacy/v1/bin/contract.wasm` | `afa0034f91836b427f554ad6f960376caf883c24a2059ea32e356c4c6e2e9df2` | Verified |
| v1 browser WASM | `tests/fixtures/legacy/v1/bin/engine.wasm` | `a35ccf8c85ae1de9e768a8a5391d615f504b42a7a03bcfb6ab29cf23970801a2` | Verified |
| v1 genesis | `tests/fixtures/legacy/v1/bin/genesis.json` | `[]` (sha256 `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945`) | Verified |
| v1 example export | `tests/fixtures/legacy/v1/examples/Reed-Landing.json` | `6cec65a7c713aed3a05804df2344cab58b2847884db4f311298a1a7ec1adde5d` | Verified |
| Dependency locks | `Cargo.lock`, `package-lock.json` | `75647d80f8157f64a2571d8ba1eaccd743fb8ce4d763a7f13abfb166d8113738`, `22c74802b7ac0cd55e9813b11146798ab361eb33312fc902d79b0d872dfd9d3e` | Match v1 baseline; unchanged by P01–P16 |
| Candidate release manifest | `artifacts/manifests/release-manifest.json` | Generated 2026-12-27 by `scripts/release/manifest.ts`; release identity is its SHA-256 (see `verification/evidence/P16/verify-release.txt`) | Actual candidate tree; `releaseAuthorized: false`; NO-GO |
| Candidate checksums | `SHA256SUMS` | Regenerated 2026-12-27 by `scripts/release/update-checksums.sh`; verified by `sha256sum -c SHA256SUMS` | Covers candidate tree; input pack excluded (has own `PACK-SHA256SUMS`) |
| Candidate SBOM | `verification/evidence/P16/sbom.json` | Generated from `package-lock.json`, `Cargo.lock` and `third_party/NOTICES.txt`; advisory audit offline BLOCKED | Inventory only; not a vulnerability audit |

> Note (2026-12-29): the supplied `FreeWorld-Agent-Pack` snapshot was removed from the working tree during repository cleanup; its original input digests stay recorded above and the snapshot is recoverable from git history.

Raw checksum log: `verification/evidence/P00/fixture-sha256-verify.txt`; details: `verification/evidence/P00/v1-verification.txt`, `verification/evidence/P16/verify-release.txt`; tool versions: `verification/evidence/P00/environment.txt`, `verification/evidence/P16/environment.txt`.

## Work-package dependency ledger

Every package has an owner (its ID), immutable input reference (`FreeWorld-Agent-Pack/prompts/Pxx.md` + `verification/acceptance/acceptance.csv`), dependency IDs, report path and rollback path. A package with `if_stewarded` dependencies is evaluated for Stewarded only when P05 is enabled; Open never requires P05.

| ID | Owner | Direct required | if_stewarded | Optional | Scenarios | Test report | Rollback path |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P00 | P00 | none | none | no | FW-001 | `verification/reports/P00.md`, `verification/reports/P00.json` | revert P00 docs/ledger; `tests/fixtures/legacy/v1/` |
| P01 | P01 | P00 | none | no | FW-002, FW-003 | `verification/reports/P01.*` | revert P01 benchmark/fixture batch |
| P02 | P02 | P01 | none | no | FW-004–FW-007 | `verification/reports/P02.*` | revert v2 protocol batch; v1 fixture untouched |
| P03 | P03 | P02 | none | no | FW-008–FW-010 | `verification/reports/P03.*` | revert replay/index batch |
| P04 | P04 | P03 | none | no | FW-011–FW-014 | `verification/reports/P04.*` | revert sync/presence batch; keep v1 store |
| P05 | P05 | P03 | none | yes | FW-015–FW-017 | `verification/reports/P05.*` | disable P05/local stub; Open unaffected |
| P06 | P06 | P02 | P05 | no | FW-018–FW-021 | `verification/reports/P06.*` | revert motion batch; Open path independent |
| P07 | P07 | P02 | P05 | no | FW-022–FW-024 | `verification/reports/P07.*` | revert governance batch |
| P08 | P08 | P06, P07 | P05 | no | FW-025–FW-027 | `verification/reports/P08.*` | revert economy batch; preserve v1 atlas |
| P09 | P09 | P03, P08 | P05 | no | FW-028–FW-031 | `verification/reports/P09.*` | revert snapshot/migration batch; v1 save intact |
| P10 | P10 | P08 | none | no | FW-032, FW-033 | `verification/reports/P10.*` | revert encounter batch |
| P11 | P11 | P10 | none | no | FW-034–FW-036 | `verification/reports/P11.*` | revert progression batch |
| P12 | P12 | P01 | none | no | FW-037–FW-039 | `verification/reports/P12.*` | revert render batch; old bundle restorable |
| P13 | P13 | P04, P09, P11, P12 | P05 | no | FW-040, FW-041 | `verification/reports/P13.*` | revert UI integration; v1 client/fixture fallback |
| P14 | P14 | P13 | P05 | no | FW-042–FW-045 | `verification/reports/P14.*` | stop local lab; revert lab scripts |
| P15 | P15 | P13 | P05 | no | FW-046–FW-048 | `verification/reports/P15.*` | publish review findings; block release |
| P16 | P16 | P14, P15 | P05 | no | FW-049–FW-052 | `verification/reports/P16.*` | NO-GO; retain both histories and prior client |

Integration obligations from `ROADMAP.json`: P00 setup unblocks P01; P00 signs off after P16; P09 reruns after P10/P11 fields before P13 closes; P05 stays isolated and optional.

## Interface handoff ledger

| Provider | Interface contract | Consumer(s) | Status |
| --- | --- | --- | --- |
| P02 | Canonical v2 packet/result types, profile/domain derivation, `protocols/world/v2/specification.md` fixture version 1, v2 codec/profile/reference Rust modules and JS bridge fixtures | P03–P13 | IMPLEMENTED for P02 scope (interface freeze 1); JS signing bridge + reference mirror tests PASS; Rust/WASM build verification BLOCKED by environment (`verification/evidence/P02/`, `verification/reports/P02.*`) |
| P03 | Incremental `ReplayIndex`/checkpoints/signature cache; 64-bucket/fingerprint summaries/deltas; zero-byte equal delta; merge/update laws; stateless `contract_*` seam; JS mirror + `p03-sync-vectors.json` | P04, P05, P06, P09 | IMPLEMENTED for P03 scope (`contracts/world/src/v2/{cache,index,sync}.rs`, `tests/convergence/`); JS mirror FW-008..FW-010 + 1,000 fault schedules PASS; Rust native/WASM build and v2 contract/fdev BLOCKED (`verification/evidence/P03/`, `verification/reports/P03.*`) |
| P04 | Durable + presence transport, reconnect/outbox, storage/map-import, browser verification | P13/P07/P14/P16 | Implemented + Node/mock tests PASS (`verification/reports/P04.*`); `contracts/world/src/presence.rs` wired by P16, **uncompiled**; separate presence contract/v2 contract sync injection remain seam/BLOCKED |
| P06 | Validated paths and reach 222 hundredths boundary | P08, P10, P13 | Implemented JS mirror PASS + `contracts/world/src/v2/motion.rs` wired by P16, **uncompiled**; protocol revision proposed |
| P07 | Permissions/membership/moderation, safety helpers, staged restore | P08, P13 | Implemented JS/Node PASS + `contracts/world/src/v2/governance.rs` wired by P16, **uncompiled**; browser FW-024/runtime UNTESTED |
| P08 | Atomic inventory/escrow, approved reward delta application | P09, P10, P11, P13 | Implemented JS mirror PASS + `contracts/world/src/v2/economy.rs` wired by P16 (incl. `refund_community`), **uncompiled**; protocol revision proposed |
| P09 | Checkpoints, archive, migration/restore, snapshot fields | P10/P11/P13/P16 | Implemented Node CLI smoke/tests PASS + `contracts/world/src/v2/snapshot.rs` wired by P16, **uncompiled**; live migration UNTESTED |
| P10/P11 | Reward delta intents through P08; snapshot fields; progression/community/seasons | P08, P09, P13 | Implemented JS mirror PASS + `contracts/world/src/v2/{encounter,progression}.rs` wired by P16, **uncompiled**; P11 `refund_community` additive helper added to economy.rs; P09 Node rerun includes fields |
| P12 | Rendering/accessibility helpers | P13/P16 | Node render tests PASS; P12 UI patch integrated by P13 in shared files; browser/GPU/mobile UNTESTED |
| P13 | Playable integration/save UX/browser-v2 | P14/P15/P16 | Node UI/browser-v2 tests PASS; generated outputs rebuilt by P16; browser/Playwright LIVE UNTESTED |
| P14 | Multi-node/partition/capacity lab | P16 | Real 3-peer/8-actor lab PASS on preserved v1 contract (`verification/reports/perf/`, `verification/evidence/P14/`); v2 contract deployment BLOCKED; WAN UNTESTED/not authorized |
| P15 | Independent security review + remediation | P16 | Review/ledger delivered; remediation fixed P15-01..07/12; P15-08/10 remain open high; P15-09 addressed by P16 rebuild/manifest pending re-review; P15-11/13/14 open low; external review FW-048 UNTESTED |
| P16 | Release packaging, manifest, gate, runbooks | P00 signoff | Manifest/checksums/JS rebuild/tier decisions complete (NO-GO); Rust/WASM/browser/local-node/WAN/external-review evidence BLOCKED/UNTESTED; no publication |
| P05 | Optional Stewarded receipt adapter (synthetic reducer first; no browser/private key) | P06–P09, P13–P16 if Stewarded | ABSENT/DISABLED; explicit unsupported controls; off by default; never enable silently |

Any unresolved interface is replaced locally with an explicitly named mock; integration is not claimed passed until the real seam exists.

## External dependency and tool inventory

| Dependency | Pinned by | Version / digest | Status |
| --- | --- | --- | --- |
| Node runtime | `README.md`, `pnpm-lock.yaml` | installed `v22.23.4`; project baseline/README expects Node 24 | WARNING/BLOCKED for full compile verification; Node JS/module build/tests run on v22.23.4 |
| pnpm | `package.json` (`packageManager`), `pnpm-workspace.yaml` | `12.9.0`, `node_modules` linked | Present; `pnpm install` and workspace scripts run offline |
| Turborepo | `package.json`, `turbo.json` | `2.11.17` | Present; `pnpm build` runs `turbo run build` |
| Release gate tooling | `tools/verification/gate.py`, `verification/acceptance/acceptance.csv`, `verification/results/open.csv`, `verification/results/stewarded.csv` | Python `3.14.8`; gate logic copied unchanged from pack | Present; expected NO-GO for all tiers/profiles (`verification/evidence/P16/release-gate.txt`) |
| JS packages | `pnpm-lock.yaml` | three `^0.188.0`, esbuild `^0.28.2`, @freenetorg/freenet-stdlib `^0.4.0`, React/Vite/TS toolchain | Locked; packages declare their direct deps |
| Rust toolchain | `Cargo.lock` | `rustc 1.93.1`, `cargo 1.93.1` (version only; never run local cargo) | justrust MISSING, rustup MISSING, wasm32 target unknown; Rust native/WASM/v2 contract build BLOCKED |
| Freenet / fdev | shipped tool versions | `freenet 1.0.0 (7907b3fce619)`, `fdev 0.3.344` | Present on PATH |
| Python | `tests/browser.py`, `tools/verification/gate.py` | `Python 3.14.8`; Playwright CLI MISSING | Browser tests UNTESTED |
| Chromium | browser tests | Chromium `157.0.8103.38`, Chrome `156.0.8078.79` | Present; no browser launched by P00 |
| Git | workspace | `git 2.56.0`; branch `main`, HEAD recorded in `verification/evidence/P00/live-repo-state.txt` | Present; no commit/push by P00 |
| v1 third-party crates/licenses | `third_party/` | `freenet-macros-0.3.2.crate`, `freenet-stdlib-0.12.4.crate`, GPL/LGPL/NOTICES | Present in fixture with checksums |

No live secrets appear in the fixture or evidence: no private key blocks, signing keys, traveler files, node data or real player traces; `artifacts/keys/key` is the public contract key. The live root has preserved pre-existing user commits/untracked pack files; `SHA256SUMS` mismatches in `verification/evidence/P00/live-repo-state.txt` are user work after the v1 baseline, not part of the fixture.

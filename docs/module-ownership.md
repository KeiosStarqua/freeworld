# Module ownership table

Status: Accepted (P16 integration status updated) · Owner: P00/P16 · Date: 2026-12-27

## Monorepo module ownership (2026-12-29 reorg)

Current boundaries follow ADR 0011 and `docs/architecture/monorepo.md`:

- `apps/web/` owns the playable shell (`main.js`, `icons.js`, `index.html`, `styles/world.css`).
- `packages/freenet-client` owns `network.js`, `packet.js`, `transport.js`, `batch.js`.
- `packages/world-client` owns `store.js` and `sync/*` (storage/outbox/presence/map-import/verify/adapters).
- `packages/renderer-three` owns `scene.js`, `art.js`, `render/*`; `packages/motion` owns movement helpers.
- `packages/identity` owns `passport.js`; `packages/wasm-bindings` owns `core.js`.
- `packages/chat-client`, `packages/safety`, `packages/encounters`, `packages/ui` own their respective client modules.
- `contracts/legacy-world/` owns the existing `freeworld` crate (rules + ABIs); `contracts/world-chat/` owns the independent World-channel contract.
- `protocols/` owns normative specs; `content/` owns data; `verification/` owns historical evidence/reports; `artifacts/` owns generated outputs only.
- `docs/decisions/`, `docs/architecture/`, `docs/*.md`, `tools/verification/*`, `fixtures/v1-baseline/` remain P00/P16 release-boundary owned.

Historical work-package ownership below is retained for traceability; paths are updated where they were purely mechanical moves.

One package owns each module boundary. Shared seams are proposed as a small integration patch to P00; P00/P16 controls central schemas, dispatch tables, dependency/lock files, release keys and generated outputs. An agent must not edit a file owned by another package without an interface record and P00/P16 coordination.

## Central files controlled by P00/P16

| Path | Responsibility | Rule / current state |
| --- | --- | --- |
| `contracts/legacy-world/src/game.rs`, `contracts/legacy-world/src/lib.rs`, `contracts/legacy-world/src/presence.rs` | Authoritative v1 rules, packet log and projection; separate presence channel | v1 parser/domain/hash/order/behavior unchanged; P16 wired `pub mod presence;` in `contracts/legacy-world/src/lib.rs` (uncompiled) |
| `contracts/legacy-world/src/contract.rs`, `contracts/legacy-world/src/browser.rs` | Freenet contract and browser WASM ABIs | v1 ABI unchanged; v2 contract seam not built/wired to ABI (BLOCKED) |
| `contracts/legacy-world/src/v2/mod.rs` | Versioned v2 module wiring/re-exports | P16 wired `economy`, `encounter`, `governance`, `motion`, `progression`, `snapshot`; duplicate `CancelResult` kept on `economy` only (`progression::CancelResult` qualified); uncompiled/unrun |
| `packages/wasm-bindings/src/core.js` | WASM bridge and signing helpers | P00 integration owner; no client-side durable effects |
| `scripts/build/build.mjs`, `scripts/build/compile.sh` | Build/compile entrypoints and generated outputs | `build.mjs` offline esbuild bundle; `compile.sh` Rust/WASM path BLOCKED here; P16 rebuilt `artifacts/web/`/`artifacts/web/FreeWorld.html` |
| `scripts/release/**` | Release manifest, clean build, checksums, verification, gate driver | P16-owned; offline only, never publish/Rust build |
| `tools/verification/gate.py`, `verification/acceptance/acceptance.csv`, `verification/results/open.csv`, `verification/results/stewarded.csv` | Pack evidence gate and per-profile result records | Copied from pack; results reflect actual candidate evidence (currently NO-GO) |
| `Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json` | Dependency and lock files | P00/P16 approval; no new dependencies added |
| `artifacts/manifests/release-manifest.json` | Deployment/release identity manifest | P16 generated from clean build evidence via `scripts/release/manifest.mjs`; `releaseAuthorized: false` |
| `SHA256SUMS` | Candidate tree checksums | P16 regenerated with `scripts/release/update-checksums.sh`; covers tree excluding VCS/deps/input pack/secret/transient files and itself |
| `fixtures/v1-baseline/` | Read-only v1 rollback fixture | Immutable; never edited |
| `docs/decisions/`, `docs/module-ownership.md`, `docs/dependency-ledger.md`, `docs/build-manifest.md`, `tools/verification/local-gate.sh` | Release boundaries, ledger and local gate | P00 owns; P16 amended with actual release evidence |

## Work-package ownership (from ROADMAP.json)

| Package | Owned modules / outputs | Existing or planned paths | Depends on | Integration contract / seam |
| --- | --- | --- | --- | --- |
| P00 | Decisions, reports, integration, registry, release boundaries, gate | `docs/decisions/`, `docs/*.md`, `verification/reports/P00.*`, `tools/verification/local-gate.sh`, `fixtures/v1-baseline/` | none | Unblocks P01; signs off after P16 |
| P01 | Reproduction, fixtures, budgets, baseline evidence | `tests/fixtures/`, `tests/perf/`, `scripts/bench/` | P00 | Freezes v1 measurements and proposed budgets for P00 approval |
| P02 | Versioned protocol and reference reducer | `contracts/legacy-world/src/v2/{codec,reference,profile,mod,nfc,nfc_data,tests}.rs`, `protocols/world/v2/specification.md` | P01 | Interface freeze fixture version 1; JS signing bridge verified under `tests/v2/`; Rust/WASM build BLOCKED |
| P03 | Incremental replay, summaries, deltas | `contracts/legacy-world/src/v2/{index,cache,sync,convergence_tests}.rs`, `tests/convergence/`, `tests/fixtures/v2/p03-sync-vectors.json` | P02 | JS mirror FW-008..FW-010 + 1,000 fault schedules PASS; Rust/WASM and v2 fdev BLOCKED |
| P04 | Browser sync, presence, recovery | `packages/world-client/src/sync/`, `packages/freenet-client/src/network.js`, `packages/world-client/src/store.js`, `contracts/legacy-world/src/presence.rs`, `scripts/freenet/host-map.mjs` | P03 | Sync/outbox/storage/presence/map-import Node tests PASS; `contracts/legacy-world/src/presence.rs` wired uncompiled; separate presence transport/v2 sync injection still seam |
| P05 | Optional steward and signed settlement | `services/steward/`, `contracts/legacy-world/src/v2/steward/`, `tests/steward/` | P03 | ABSENT/DISABLED; explicit unsupported controls; never auto-enable |
| P06 | Movement, reach, collision, action cost | `contracts/legacy-world/src/v2/motion.rs`, `packages/motion/src/`, `tests/motion/` | P02 (+P05 if Stewarded) | Wired uncompiled; JS mirror tests PASS; protocol revision proposed, fixture 1 unchanged |
| P07 | Identity, moderation, membership | `contracts/legacy-world/src/v2/governance.rs`, `packages/safety/src/`, `packages/identity/src/passport.js`, `tests/governance/` | P02 (+P05 if Stewarded) | Wired uncompiled; JS tests PASS; moderation runbook exists; no live service |
| P08 | Conservation, farming, inter-realm trade | `contracts/legacy-world/src/v2/economy.rs`, `tests/economy/`, `content/economy/trade.json` | P06, P07 (+P05 if Stewarded) | Wired uncompiled; JS mirror PASS; P11 additive `refund_community` helper added to economy.rs; protocol revision proposed |
| P09 | Checkpoints, archiving, migration | `contracts/legacy-world/src/v2/snapshot.rs`, `tools/migrate/`, `scripts/restore/`, `tests/migrations/` | P03, P08 (+P05 if Stewarded) | Wired uncompiled; Node CLI smoke PASS; P10/P11 extension fields validated in snapshot mirror; rerun required on Rust build |
| P10 | NPCs and cooperative encounters | `contracts/legacy-world/src/v2/encounter.rs`, `packages/encounters/src/`, `content/encounters/`, `tests/encounters/` | P08 | Wired uncompiled; JS mirror PASS; client previews only |
| P11 | Progression, seasons, community goals | `contracts/legacy-world/src/v2/progression.rs`, `content/seasons/`, `tests/progression/` | P10 | Wired uncompiled; JS mirror PASS; `refund_community` helper in economy.rs; P09 rerun done in Node |
| P12 | Rendering, mobile, accessibility | `packages/renderer-three/src/scene.js`, `packages/renderer-three/src/art.js`, `packages/renderer-three/src/render/`, `tests/render/` | P01 | Node render tests PASS; UI/accessibility patch already integrated by P13 (`setKeymap`, quality, reduced motion, 44 px CSS); browser/GPU/mobile UNTESTED |
| P13 | Playable integration and save UX | `apps/web/src/main.ts`, `apps/web/index.html`, `apps/web/src/styles/world.css`, `packages/ui/src/`, `tests/browser-v2/` | P04, P09, P11, P12 (+P05 if Stewarded) | Node/store/adapter tests PASS; explicit import/staged restore/safety UI present; browser/Playwright LIVE UNTESTED |
| P14 | Multi-node, partitions, capacity | `tests/lab/`, `scripts/lab/`, `verification/reports/perf/` | P13 (+P05 if Stewarded) | Private 3-peer/8-actor lab PASS on preserved v1 contract; v2 deployment BLOCKED; FW-045 UNTESTED/not authorized |
| P15 | Independent release review | `verification/reports/security/`, `tests/regression/`, dependency inventory | P13 (+P05 if Stewarded) | Review + 16 findings; remediation fixed P15-01..07/12; remaining high P15-08/10; FW-048 external review UNTESTED |
| P16 | Release engineering and pilot decision | `scripts/release/`, `docs/runbooks/`, `verification/reports/release/`, `verification/evidence/P16/`, `artifacts/manifests/release-manifest.json` | P14, P15 (+P05 if Stewarded) | Applied integration wiring; rebuilt JS artifacts; generated manifest/checksums/gate; decisions NO-GO all tiers/profiles; no auto publish |

## Notes

- P02/P03 added `pub mod v2;` to `contracts/legacy-world/src/lib.rs`, `Clone` derives in `contracts/legacy-world/src/game.rs`, and widened `reference.rs` helper visibility; v1 parser/domain/hash/order/behavior unchanged.
- P04–P11 integration patches applied/consolidated by P16: `contracts/legacy-world/src/lib.rs` (`pub mod presence;`), `contracts/legacy-world/src/v2/mod.rs` (all six v2 modules + re-exports; `CancelResult` re-export kept from `economy`, use `progression::CancelResult`), `contracts/legacy-world/src/v2/economy.rs` (`refund_community`). `verification/reports/P07-integration.patch` was malformed (bad hunk count, `git apply --check` failed) and applied manually as just `pub mod governance;`. `verification/reports/P12-ui.patch` no longer applies because P13 integrated its UI/accessibility changes in shared files; verified present in source.
- All Rust customizations remain **uncompiled/unrun** in this environment (local cargo/rustc/justrust prohibited/unavailable); `artifacts/wasm/*.wasm` are unchanged v1 baseline and v1 modules/fixtures stay untouched. Protocol action-meaning revisions for P06/P08/P10/P11 remain proposed and require a new fixture/protocol revision, namespace/profile ID and release manifest before wire use.
- If an upstream interface is missing, the dependent package uses an explicitly named mock/fixture, records the dependency in its report, and does not claim integration/compile passed.

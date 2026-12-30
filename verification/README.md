# verification/

Archived verification records and release-gate inputs. Nothing here is source code.

- `acceptance/acceptance.csv` — acceptance scenarios per owner/tier/profile.
- `results/open.csv`, `results/stewarded.csv` — per-scenario result records.
- `evidence/P00…P17/` — raw sanitized logs and summaries (historical, append-only).
- `reports/` — task handoff reports and release decisions.

Gate commands:

```bash
bash tools/verification/local-gate.sh
python3 tools/verification/gate.py --profile open --tier local \
  --build "$(sha256sum artifacts/manifests/release-manifest.json | cut -d' ' -f1)" \
  --results verification/results/open.csv
bash scripts/release/gate-all.sh || true
```

Evidence paths in `results/*.csv` are relative to `verification/results/`
(e.g. `../evidence/P16/...`). Historical records retain the paths that were
current when they were authored.

---

### Verification log — FreeWorld 0.1.0 verification

Tested on Linux x86-64 on 27 December 2026 with the Freenet 1.0.0 release, fdev 0.3.344, Rust 1.101.0, Node 24.24.0 and Chromium 158 in a headless software WebGL environment.

| Check | Observed result |
| --- | --- |
| Rust native tests with contract feature | 4 passed. Includes out-of-range coordinates, invalid profiles, simultaneous harvesting and delta order, duplicate and partial-summary behavior. |
| Browser WASM game rules under Node | 11 passed. Covers gathering, construction, farming, claims, barter races, escrow, travel, item creation, forgery, orphan recovery, presence, traveler files and atlas configuration. |
| Freenet local node | Two real SDK connections subscribed, exchanged actions and observed each other's state. Modified signature rejected. Repeated harvesting gave no additional yield. Conflicting buyers produced a single exchange. |
| Freenet merge verifier | 58 cases generated from four states and two transitions, 58 held, zero violations and zero inconclusive results. This state corpus supplied no standalone delta fixtures for two dedicated fdev properties. The native Rust test exercised duplicate and reordered deltas directly. |
| Solo hosting notice | Opened the built standalone game in headless Chromium; the HUD showed Solo and the persistent toast told the player to host a local node with `bash scripts/freenet/play-freenet.sh` for multiplayer. |
| Standalone UI | Launched the single-file game, harvested a tree, crafted planks, navigated menus, designed a recipe, mined stone via the atlas, erected a hut, downloaded a five-event map and confirmed inventory and home after reload. Checked the menu width at a simulated 390-pixel viewport. |
| Freenet web UI | Published a signed web container to the local node. Two independent browser profiles saw the same harvest and journal entry and each other as travelers on the world map. Crafted planks, published a recipe, saved an encrypted traveler, opened a fresh profile and recovered that inventory. |
| Independent instance | Created and locally published a distinct atlas with seed 81233, triple yield, two waterings and common land. |
| Clean directory and recovery | Installed pinned npm dependencies, rebuilt the browser bundle, ran rules and node tests. Published the 41-action starter map, stopped the local node, restarted it, updated the website and retrieved all 41 actions with the read-only map subscriber. |
| Linux installer | Downloaded and verified both pinned release archives and checked tool versions. |

### World Storage v1 UI cutover (local, 29 December 2026)

| Check | Observed result |
| --- | --- |
| WSv1 game contract + engine build | `bash scripts/build/compile-world-storage.sh` built six contract WASMs (`world-storage-{head,epoch,terrain,entities,manifest,game}.wasm`) and `world-storage-engine.wasm`; exports verified. |
| Rust WSv1 game/protocol tests | `cargo test --offline --locked -p freeworld-world-types -p freeworld-world-game -p freeworld-world-protocol` passed (4/11/1). |
| TS client + renderer/runtime tests | `node --test tests/world-storage/*.test.ts tests/runtime/*.test.ts` passed (21 pass): params kind 6/domain key vectors, streamed chunk renderer helpers, headless runtime WSv1 default + legacy fallback warning. |
| Typecheck/arch/build | `pnpm run typecheck`, `pnpm run check:arch`, `pnpm build:vite` passed. |
| Browser e2e baseline | `pnpm test:e2e` 10/10 passed after persisting the WSv1 identity in the session IndexedDB; headless browsers cleaned up. |
| Network publication | `FW_PORT=7509 bash scripts/freenet/publish.sh --network` published website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR`, legacy atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, world-chat `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt`; live sandbox page + `world.js` sha256 `c4ad479ad55c17454168bea457376296fda64f0595b54841728c559ec983af87` matched the local bundle. Live multi-node WSv1 shared contract test pending. |

### P02 v2 protocol verification (local, 27 December 2026)

| Check | Observed result |
| --- | --- |
| v2 JS signing bridge + reference tests | `P02_WRITE_EVIDENCE=1 node --test tests/v2/protocol.test.ts`: 9 pass, 0 fail. Covers profile/domain and 21 byte-exact golden vectors, NFC decomposition rejection, malformed/oversized/wrong-context rejection, FW-004..FW-007, concurrent buys, edge codes and 1,000 seeded traces. |
| FW-004 duplicate/wrong context | 3 duplicate packets -> 1 effect/history entry, wood 3; wrong-context packet `BAD_DOMAIN`, state/roots unchanged and zero effects alone (`verification/evidence/P02/fw-004.json`). |
| FW-005 all 24 orders | 24/24 permutations identical game/protocol roots, order, outcomes, effects and inventory; item drift 0 (`verification/evidence/P02/fw-005-permutations.json`). |
| FW-006 author fork | 120/120 arrival orders identical: canonical seq2 contender applied, loser `SEQ_CONFLICT`; only canonical child applied, losing child `BAD_PREV` (`verification/evidence/P02/fw-006-fork.json`). |
| FW-007 pending restart | Child before parent stays `Pending` through restart (persisted 482-byte packet JSON), then executes once after parent via plan/commit; duplicates change nothing (`verification/evidence/P02/fw-007-restart-trace.json`). |
| Seeded random traces | 1,000/1,000 equal roots, outcomes/effects and order under two shuffled arrivals; 7,505 unique events including 200 pending traces, 334 injected wrong-context admission rejections (`verification/evidence/P02/random-traces-summary.json`, `random-traces.ndjson`). |
| v1 regression | v1 fixture 56/56 checksums OK; v1 rules tests 11/11 pass; Reed Landing fixture tests 5/5 pass (`verification/evidence/P02/v1-*.txt`). No v1 binaries/artifacts changed. |
| Rust native/contract tests, WASM compile, v2 WASM vectors | **BLOCKED**: local cargo/rustc/build execution prohibited and justrust unavailable; `contracts/world/src/v2` Rust tests are checked in but unrun, and the JS mirror is verification scaffolding, not a Rust/WASM pass. |

P02 evidence is under `verification/evidence/P02/`; handoff report `verification/reports/P02.{md,json}`.

### P03 incremental replay, summaries and deltas (local, 27 December 2026)

| Check | Observed result |
| --- | --- |
| P03 JS mirror convergence suite | `P03_WRITE_EVIDENCE=1 node --test tests/convergence/convergence.test.ts`: 10 pass, 0 fail (~24 s). Covers FW-008..FW-010, tail extension, prefix/restore, corrupt/stale cache fallback, framing bounds, pending/rejected durability, 1,000 fixed fault schedules and sync framing fixture. |
| FW-008 late earlier branch | Both Open and Stewarded: late earlier root gives common prefix 0, `cache_invalidations=4`, `full_reducer_calls=2` (from 1), cache hit false, root/order/outcomes equal full `reference_replay` (`verification/evidence/P03/fw-008.json`). |
| Tail extension | Both profiles: checkpoint length 6 reused, common prefix 6, `replayed_records=1`, `cache_hits` +1, `full_reducer_calls` +0 (`verification/evidence/P03/tail-extension.json`). |
| FW-009 reconcile/merge | Full/delta/State+Delta converge from empty; equal peer emits 0-byte delta; identity/commutative/associative/idempotent merge laws hold; empty/unknown/missing-bucket catch-up verified (`verification/evidence/P03/fw-009.json`, `framing-bounds.json`). |
| FW-010 benchmark | 2,000 durable records: summary 2,435 bytes (gate 3,072, bucket mode); sparse 1-record divergence delta 17,025 B/37 packets (Open) and 14,731 B/32 packets (Stewarded); full empty-peer worst-case delta 916,326 B/2,000 packets; equal delta 0 B (`verification/evidence/P03/fw-010-benchmark.json`). |
| Fixed fault schedules | 1,000 schedules (500 Open / 500 Stewarded), 3,041 reference comparisons, 77 restores, 105 injected cache corruptions; all match full replay (`verification/evidence/P03/fault-schedules-summary.json`, `fault-schedules.ndjson`). |
| Corrupted/stale cache + signature cache | Both profiles invalidate checkpoint and re-verify corrupt signature cache entry; roots match full replay (`verification/evidence/P03/corrupt-cache-fallback.json`). |
| Sync framing vectors | `tests/fixtures/v2/p03-sync-vectors.json` pinned summary/delta/contract-state/prefix digest bytes; JS test passes; Rust test checked in but unrun. |
| Rust native/contract tests, WASM compile, v2 contract/fdev | **BLOCKED**: local cargo/rustc prohibited and justrust unavailable; `contracts/world/src/v2/{cache,index,sync,convergence_tests}.rs` uncompiled/unrun. v2 contract WASM/ABI not built; `contracts/world/src/contract.rs` v1 unchanged. |
| Preserved v1 regression | v1 fixture 56/56 checksums OK; v1 rules 11/11; Reed Landing 5/5; local v1 fdev verify-merge re-check recorded under `verification/evidence/P03/` (preserved v1 contract, not v2). |

P03 evidence is under `verification/evidence/P03/`; handoff report `verification/reports/P03.{md,json}`.
Release status remains NO-GO; no v2 contract/WASM artifact, release manifest or
publication was produced.

### P04–P15 verification summary (recorded in verification/reports/evidence)

- Full Node suite (P15 remediation baseline; P16 rerun **192 pass / 0 fail** adding P14
  lab model tests): across rules, P01 fixtures, v2 protocol JS mirror, convergence JS
  mirror, governance/passport, render, encounters, motion, sync, economy, progression,
  migrations, UI, browser-v2, lab model and regression suites (Node v22.23.4;
  `verification/evidence/P15/remediation/all-node-tests.txt`, `verification/evidence/P16/all-node-tests.txt`).
  These are Node/JS-mirror and mock-engine tests, not Rust/WASM or browser passes.
- P14 private lab: FW-042/043/044 **PASS on preserved v1 compiled contract** in an
  isolated user+network namespace (3 real peers, 60 s partition/race, 8 synthetic actors
  × 3 reps 60/300/60 s; `verification/reports/perf/`); v2 contract deployment **BLOCKED**; FW-045
  WAN pilot **UNTESTED/not authorized**. Client FPS/browser **UNTESTED**.
- P15 security review (agent review only, not independent external audit): 16 findings
  (5 high, 5 medium, 5 low, 1 info); remediation fixed P15-01..07/12; remaining high
  P15-08/P15-10; external FW-048 **UNTESTED**.
- Rust v2 modules (`contracts/world/src/v2/*` P06–P11, `contracts/world/src/presence.rs`) are wired into source by
  P16 but **uncompiled/unrun** (no permitted cargo/rustc/justrust). No v2 WASM/contract,
  v2 fdev deployment or native-vs-WASM comparison exists.

### P16 release engineering (local, 27 December 2026)

| Check | Observed result |
| --- | --- |
| Integration patches | P04/P07/P08/P09/P10/P11 applied manually/consolidated (`contracts/world/src/lib.rs`, `contracts/world/src/v2/mod.rs`, economy `refund_community`); P07 patch malformed and applied manually; P12 UI patch already integrated by P13; static export check confirms all mod re-exports resolve to `pub` items; **Rust compile/tests BLOCKED**. |
| Two clean JS builds | `bash scripts/release/build-clean.sh`: build1/build2 byte-identical and match rebuilt repo `artifacts/web/`/`artifacts/web/FreeWorld.html`; no Rust/WASM compile; details `verification/evidence/P16/build-clean.txt`. |
| Checksums/manifest | `scripts/release/update-checksums.sh` regenerated root `SHA256SUMS`; `node scripts/release/manifest.ts` created `artifacts/manifests/release-manifest.json`; `scripts/release/verify-release.sh` verifies v1 fixture 56/56, root checksums, local gate, manifest, contract exports/atlas bytes/derived key; `verification/evidence/P16/verify-release.txt`. |
| Node tests | `npm test` 11 pass / 0 fail; Reed Landing 5 pass / 0 fail; full Node suite **192 pass / 0 fail** (includes P14 lab model tests; 117.6 s under concurrent host load) on candidate: `verification/evidence/P16/npm-test.txt`, `verification/evidence/P16/reed-landing.txt`, `verification/evidence/P16/all-node-tests.txt`. |
| Gate decisions | `tools/verification/gate.py` (pack tool) + `verification/acceptance/acceptance.csv` + `verification/results/open.csv`/`verification/results/stewarded.csv`: **NO-GO** for Open/Stewarded local, pilot, canary and broad; `verification/evidence/P16/release-gate.txt`, `verification/reports/release/DECISION.md`. |
| Blocked/untested | Rust native/contract/WASM tests, `npm run compile`, v2 fdev, browser/Playwright/WebGL/IndexedDB/WebCrypto, physical mobile, live local-node staging/restore, WAN canary, external independent security review — **BLOCKED/UNTESTED**. No publication, real identities or network load run. |

The test deployment was isolated. No test on the live public network, multi-node internet replication, network partition exercise (outside P14's private namespace lab), mobile hardware qualification, large-community load test or external independent security audit was performed. The client has an original visual design based on the written roadmap. Read docs/architecture/overview.md for gameplay and trust limitations; `verification/reports/release/KNOWN-LIMITATIONS.md` and `DECISION.md` for candidate status.

To reproduce, follow README.md and `docs/runbooks/operator.md`. The shipped SHA256SUMS file covers the candidate tree other than itself (input pack excluded; it has its own manifest). From the project root, use `sha256sum -c SHA256SUMS` before editing or rebuilding.

### Chat and World channel (local, 29 December 2026)

- `node --test tests/chat/*.test.mjs` — 22 pass: limits/NFC/control characters, sign/verify, bad-packet rejection, throttle, bounded history, replay/flood, mute/block, report redaction, tab transport, store integration, and the World client against a fake Freenet socket (GET->subscribe->GET order, history flag exempt from flood guard, live delivery without duplicate echo, forged/tampered/wrong-context room packets dropped, offline fast-fail with no queue, backoff reconnect and catch-up, quiet-room send inside the contract future window, rejected update, close).
- Full Node suite `node --test $(find tests -name '*.test.mjs' | sort)` — 213 tests; 212 pass, `FW-013` presence p95 timing flaked once under full parallel load and passes alone (`node --test tests/sync/presence.test.ts`: 4 pass).
- `cargo test --offline` in `contracts/world-chat/` (via pueue) — 11 pass (valid/bad signature, bounds/context/canonical form, merge commutative/idempotent/associative, ring truncation, same-slot conflict, unsorted/non-canonical state, future clamp and burst admission, summary/delta, ABI round trip). `cargo build --release --target wasm32-unknown-unknown` via `bash scripts/build/compile-chat.sh` produced `artifacts/wasm/worldchat.wasm` (204 KB) with the four contract exports; instance id in `artifacts/keys/worldchat.id`.
- `fdev verify-merge --wasm artifacts/wasm/worldchat.wasm --params artifacts/genesis/worldchat.params ...` on three growing states: all merge laws held (idempotence, commutativity, associativity, delta/summary determinism, reconciliation, path agreement); a first probe with non-nested transition states reported a `transition_path_agreement` violation that disappears for valid update chains.
- `bash scripts/freenet/test-chat-node.sh` — real isolated local Freenet 1.0.0 node (port 17611): two clients exchange live messages through the contract subscription, a late joiner loads history, the node rejects a forged signature and a burst over the per-author limit, and a dropped connection makes send fail fast. All `OK`.
- UNTESTED/BLOCKED: replication between **different machines/nodes** or a public network (only one local node was available); long-run behaviour of the 200-message ring under real traffic; the historical P16 evidence files were not rewritten; `SHA256SUMS` and `artifacts/manifests/release-manifest.json` were regenerated after the monorepo reorganization (see below).
- Quiet-room send fix (2026-12-29): World sends failed after the room had been quiet for more than 5 minutes because the client signed `seq = Date.now()` while the contract accepts deltas only up to `newest + FUTURE_WINDOW_MS` (5 min). The contract is unchanged (frozen ID); `ChatChannel` now tracks the highest verified room seq and keeps each new seq inside the future window while advancing with real elapsed time for contract burst admission. Regression test `sends into a quiet room by staying inside the contract future window`; real-contract check on an isolated node (port 17611) with an 8-hour-old room state accepted the next send (`OK: quiet-room send accepted by real worldchat contract`). Chat UX: send errors are inline above the composer (`ChatTabSnapshot.error`, no detached toast), notices/privacy sit outside `role="log"`, send is disabled when the draft is empty, and `#chatInput` has light-on-dark text/placeholder/caret/selection. Verified `npx tsc -p tsconfig.json`, `node --test tests/chat/*.test.ts tests/runtime/*.test.ts` (26 pass), `pnpm run check:arch` (0 errors), Playwright baseline 10/10 pass, `verify-release.sh` PASS. Network deploy `FW_PORT=7509 bash scripts/freenet/publish.sh --network` republished website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR` (version 1798519142) with unchanged atlas/World IDs; live browser visit loaded the sandboxed app, World showed `Live` and the existing room message with no console errors.


### Monorepo reorganization verification (local, 29 December 2026)

Architectural refactor only (file moves, workspaces, scripts/docs); no gameplay rule or contract ABI logic changed. Full report: `verification/reports/P17-monorepo.md`.

| Check | Observed result |
| --- | --- |
| Contract artifacts | Byte-identical to pre-reorg hashes: `artifacts/wasm/contract.wasm` `afa0034f…e9df2`, `artifacts/wasm/engine.wasm` `a35ccf8c…01a2`, `artifacts/wasm/worldchat.wasm` `b0666122…3e51`, `artifacts/genesis/atlas` 24 bytes, `artifacts/keys/key` `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`; `fdev get-contract-id` re-verified. `artifacts/keys/key` is a public contract ID, not a secret. |
| JS build | `npm run build` rebuilt `artifacts/web/{index.html,world.css,world.js}` and `artifacts/web/FreeWorld.html`; `scripts/release/build-clean.sh` PASS (two clean builds match repo; deterministic). `world.js`/`FreeWorld.html` hashes changed only because UI help strings now point to the moved script paths. |
| Node tests | `npm run test:all`: 217 tests, 216 pass, 1 fail = `FW-013` presence p95 timing (`2.37 ms > 2 ms`) under full parallel load; same pre-reorg flake and passes alone (`node --test tests/sync/presence.test.ts`: 4 pass). New `tests/architecture/boundaries.test.ts` 4 pass. `npm test` 11 pass. |
| Rust workspace | `cargo metadata --locked --offline` PASS for both members; `cargo test --offline -p freeworld-worldchat` 11 pass via pueue. `cargo test --offline -p freeworld --features contract` still fails to compile the pre-existing uncompiled v2/presence code (same known baseline; not caused by reorg) — see report for the 5+15 error categories. |
| Release integrity | `node scripts/release/manifest.ts` regenerated `artifacts/manifests/release-manifest.json`; `scripts/release/update-checksums.sh` regenerated `SHA256SUMS`; `scripts/release/verify-release.sh` PASS; `tools/verification/local-gate.sh` PASS. `scripts/release/gate-all.sh` still expected NO-GO (exit 1). Playwright/browser live-node/WAN remain UNTESTED/BLOCKED. |
| Network publish | `FW_PORT=7509 bash scripts/freenet/publish.sh --network` succeeded after commit+verify: legacy contract `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World contract `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt`, website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR` (unchanged IDs; updated client served). Cross-machine replication still not verified from a second node. |
| React/TS/Vite cutover (2026-12-29) | `pnpm build` now builds React 19 + TypeScript + Vite (hash router, Tailwind 4, Radix, Phosphor) with `@freeworld/game-runtime` and feature UI into `artifacts/web/`; legacy esbuild/imperative view removed. Verified: strict `tsc` 0 errors, `pnpm run test:all` 224 pass, `pnpm run check:arch` 0 errors (21 warnings), `pnpm run test:e2e` 9/9 pass on the React build (headless Chromium SwiftShader), two clean builds byte-identical, `verify-release.sh` PASS. Republished same IDs (website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR`, atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt`). Tests/tools/scripts are `.ts` but `tsconfig.node.json` is syntax-only (`noCheck`). |

### Freenet website identity vault (local, 29 December 2026)

- `cargo test --offline -p freeworld-identity-vault -p freeworld-identity-vault-delegate` (pueue rust) — 4 + 6 pass: signed state validation/tamper/wrong-owner/size bounds, monotonic revision updates and summary/delta; delegate token roundtrip, per-app slots, origin/size/token rejection and corrupt-value null.
- `bash scripts/build/compile-vault.sh` (pueue rust) — built `artifacts/wasm/identity-vault.wasm` (165,847 bytes; `validate_state`/`update_state`/`summarize_state`/`get_state_delta`) and `artifacts/wasm/identity-vault-delegate.wasm` (128,268 bytes; `process`). Artifacts are frozen once published: changing bytes changes the contract/delegate key.
- `node --test tests/identity/vault.test.ts tests/sync/store.test.ts` — vault token/hash, deterministic PBKDF2 600k Ed25519/AES keys, identity seal/open and state signature tests pass; sync store tests pass including the new volatileShared action/restore-persistence test (existing shared volatile fail-closed test unchanged).
- `bash scripts/freenet/test-vault-node.sh` — isolated local Freenet 1.0.0 node (port 17612): PUT + GET, UPDATE + decrypt current identity, rollback to older revision rejected, and `openIdentityVault` + `save` persisted a replacement identity (`OK` lines).
- `bash scripts/freenet/test-vault-website.sh` — isolated local node (port 17613) published `artifacts/web` and ran headless Chromium (SwiftShader): first visit created the encrypted vault and announced `#vault=k.<43-char token>`; entering name `Keios` + confirmed action survived page reload (welcome stayed hidden); a bare URL in a new page and in a fresh browser context recalled the same token through the node vault-token delegate and reopened the same identity. The temporary node and browser were cleaned up.
- Browser sandbox without Web Storage: shared actions now queue through the in-memory outbox only when the vault supplies the identity (`volatileShared`), so the atlas contract remains authority; default storage-denied shared sessions still fail closed as covered by FW-012.
- Hash-router fix: `apps/web/src/app/router.ts` uses `createBrowserHistory` so `#vault=k.<token>` is kept as the vault capability fragment and not parsed as an app route; reloading or opening a vault URL directly renders the game instead of TanStack Router's `Not Found`. Covered by `tests/e2e/baseline.spec.ts` and the direct `#vault` case in `test-vault-website.sh`.
- Network deploy (2026-12-29): `FW_PORT=7509 bash scripts/freenet/publish.sh --network` republished website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR` with unchanged atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3` and World `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt`; manifest and checksums verified before publish. After the `#vault` hash-router fix was added, the website was republished (`version 1798517999`) and the served `/world.js` SHA-256 matched `artifacts/web/world.js` (`0a91c3cd…7042a3`). A live shared-node browser visit was intentionally not run so it would not bind a throwaway delegate identity on Keios's node; the browser flow was verified on the isolated nodes above.
- UNTESTED: another machine/node (the delegate secret is per node; cross-device recovery remains the encrypted traveler file), public-network publication of a user vault, and migration if either vault wasm is ever changed.

## Repository layout cleanup (2026-12-29)

Moved `contracts/legacy-world` -> `contracts/world`, `tools/migrate` -> `tools/migration`,
the immutable v1 baseline to `tests/fixtures/legacy/v1`, `play-freenet.sh` to
`scripts/freenet/`, and merged `ARCHITECTURE.md`/`VERIFICATION.md` into
`docs/architecture/overview.md`/`verification/README.md`. Empty legacy dirs and the
tracked `FreeWorld-Agent-Pack` snapshot were removed (`artifacts/release/` is now gitignored);
`apps/web/src/styles` became `apps/web/src/shared/styles` with shared/entities dependency rules.

Checks: `pnpm typecheck` PASS; `pnpm check:arch` PASS (0 errors, 20 warnings);
`pnpm test:e2e` 10/10 passed; `bash scripts/release/build-clean.sh` PASS (clean builds match);
`bash scripts/release/verify-release.sh` PASS; serialized Node suite 230/0 PASS (plain parallel
`pnpm test:all` hit the pre-existing FW-013 presence p95 timing assertion under load;
`node --test tests/sync/presence.test.ts` passes alone). `pnpm lint`/`pnpm format:check` retain
pre-existing baseline failures (51 lint errors / 21 unformatted files) not introduced here.

Re-published after cleanup (unchanged contract identities): website
`8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR` (version 1798533600), atlas
`4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World channel
`GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt`; served `world.js` matched local
`ed426b05ae3454c258f251b27aaf7989fd45fbe2fed59637eccd109fb2a5dd91` and `world.css`
`37e3e20efd179d1840d58aeb2d788cbb9397e86156cbe4218a3d718fb2ca4059`.

### World Storage Protocol v1 core (local, 29 December 2026)

Status: core MVP implemented and unit-tested; no live multi-node Freenet run,
no web router/UI cutover, public writes disabled.

| Check | Observed result |
| --- | --- |
| Rust crates | `cargo test --offline -p freeworld-worldgen -p freeworld-world-protocol` (via pueue): 8 + 9 + 1 golden test pass. Covers floor-div negative coords, deterministic region/cell generation, shared border portals, adjacent-chunk halo equality, entity stable IDs/templates, params/record/epoch round-trips, signature/authorization/value/bounds rejection, max-register merge commutativity/idempotence/associativity, summary/delta parity, immutable epoch. |
| Native/WASM generator parity | `crates/worldgen/tests/golden.rs` asserts native output equals `tests/fixtures/world-storage/v1/worldgen-golden.json` generated from `artifacts/wasm/worldgen.wasm` (`scripts/build/world-storage-fixtures.ts`, ~100 ms/chunk debug-checked; fixture includes macro samples, region digest, `(0,0)`, `(-1,-1)` and `(32767,-32768)` chunks). |
| Rust/TS codec parity | `crates/world-protocol/examples/vectors.rs` generated `tests/fixtures/world-storage/v1/codec-vectors.json`; `tests/world-storage/codec.test.ts` matches params/records/epoch/state/summary/delta bytes and verifies Rust Ed25519 signatures with WebCrypto. |
| Contract WASMs | `bash scripts/build/compile-world-storage.sh` (via pueue) built `world-storage-{head,epoch,terrain,entities,manifest}.wasm` with `validate_state`, `update_state`, `summarize_state`, `get_state_delta` exports; `bash scripts/build/compile-worldgen.sh` built `artifacts/wasm/worldgen.wasm` with `reserve`, `run`, `size`. Legacy v1/identity-vault/world-chat artifacts untouched. |
| TS client/renderer | `node --test tests/world-storage/*.test.ts` — 8 pass: codec/generator golden vectors, halo seams, negative/far chunks, 33×33 mesh + instancing, fake IndexedDB cache and override/reset resolution, `syncTerrainShard` PUT/UPDATE/reconcile and tampered-remote rejection. |
| Derivation | Freenet contract ID check: `fdev get-contract-id` for `world-storage-terrain.wasm` + encoded params equals base58 of `BLAKE3(codeHash \|\| params)` used by `@freeworld/world-storage`. |
| Not run / follow-up | Live local-node two-client PUT/UPDATE/subscribe/restart, archive/export `.freeworld`, epoch migration pilot, App route/UI integration, cross-machine replication, capacity/admission measurement. |
| Network deploy | `FW_PORT=7509 bash scripts/freenet/publish.sh --network` (2026-12-29) from the `feat/world-storage-v1` branch succeeded with unchanged IDs website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR`, atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt` (website version `1798521013`). New World Storage contracts are not published: they are per-world/params instances created lazily and not yet wired to a UI flow. |

### World Storage Protocol v1 merged into main (local, 29 December 2026)

- `main` fast-forwarded from `44bce1e` to the React/TS/Vite tip `678c97a`, then merged `feat/world-storage-v1` with conflicts resolved for the protocol-first layout (`contracts/world`, `docs/architecture/overview.md`, `verification/README.md`).
- Verified after resolution: `pnpm install --frozen-lockfile`; `pnpm typecheck`; `pnpm check:arch` (0 errors, 20 pre-existing warnings); `cargo test --offline -p freeworld-world-types -p freeworld-world-spatial -p freeworld-world-protocol -p freeworld-worldgen -p freeworld-world-storage` (all pass; includes 8 worldgen, 9 protocol, floor-div, golden vectors); `node --test tests/world-storage/*.test.ts` (8/8); `pnpm test` (11/11); `node --test tests/render/*.test.ts` (19/19).
- Committed World Storage WASM artifacts were unchanged by this merge and passed the fixture/golden tests above. A full release-mode rebuild via `scripts/build/compile-worldgen.sh` + `compile-world-storage.sh` was queued in pueue (task 757) but killed by the system after ~38 minutes before completion; existing artifacts remained byte-identical (`sha256sum -c` OK).

### Streamed scenery (29 December 2026)

- Standalone Chromium preview confirmed layered pines, broadleaf crowns, ground cover and clouds. Fixed ground cover placement at nonzero chunk offsets.
- TypeScript and Vite passed. Rules, renderer and world-storage tests passed 48/48, including model sharing and dry versus flooded ground cover. Chromium baseline passed 10/10. No contract or generator changes.

### Shared open default world (29 December 2026)

- World Storage v1 now defaults every traveler to one fixed shared open world (`resolveWorld`/`defaultWorld`; per-identity `deriveWorldForIdentity` kept behind `IDENTITY_WORLDS_ENABLED = false`). Multi-universe worlds/realms via portals remain.
- Verified: `node --test tests/world-storage/*.test.ts tests/runtime/*.test.ts tests/ui/*.test.ts` (48/48), `npx tsc -p tsconfig.json --noEmit`, `scripts/release/verify-release.sh` PASS.
- Network deploy `FW_PORT=7509 bash scripts/freenet/publish.sh --network`: website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR`, atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World chat `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt`. Live served `world.js` matched `artifacts/web/world.js` (sha256 `9b3affcaeba3df639486c21e5bf8a373ac24b9d9919d0e4952c7a8bdee4c1a52`, 3,943,126 bytes); default world `9bce1b77a739275f0635d5f7da7221dc911adb1ac56f7e8aa45d9d87cf0a60af`, game contract `9b9Sq3qCbwr5DWDkpaKDgrM8wojCVbHJSTPYa4CcKhka` (lazily published by clients on shared entry).

### Shared world landing seed fix (29 December 2026)

- The previous default seed `f2f874534ef144504602dbca2c5db4da` put origin `(0,0)` in ocean, so travelers spawned in the sea. `defaultWorld` now pins seed `d56b7daf01ec5e1b588878362a2cc47c` whose origin chunk is grassy forest with trees and nearby coastline; worldId, owner and game contract key are unchanged.
- Verified: `node --test tests/world-storage/*.test.ts tests/runtime/ws1.test.ts` (23/23, incl. origin land/tree assertion), `npx tsc -p tsconfig.json --noEmit`; regenerated release manifest/checksums and `scripts/release/verify-release.sh` PASS.
- Network deploy `FW_PORT=7509 bash scripts/freenet/publish.sh --network`: same website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR`, atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World chat `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt`. Live served `world.js` matched `artifacts/web/world.js` (sha256 `fa352985d180f76ae3618299be9de2c0c209b50a4f7ba1a3b6fe62859ccb10f2`, 3,943,105 bytes) and contains the new seed.

### Overhead player nameplates (29 December 2026)

- Both renderers (`streamRenderer.ts` for WSv1 and legacy `scene.ts`) add a camera-facing nameplate above every visible traveler, including the local player, using bounded `playerLabel` text (`Scout <id>` fallback) shared with the world map; nameplate textures are disposed with the actor and tracked by `actorResources` in `scene.ts`.
- Verified: `node --test tests/render/*.test.ts tests/world-storage/*.test.ts tests/runtime/*.test.ts` (47/47), `npx tsc -p tsconfig.json --noEmit`, browser preview of the built standalone bundle confirmed the local player's name renders above the avatar head, regenerated release manifest/checksums and `scripts/release/verify-release.sh` PASS.
- Network deploy `FW_PORT=7509 bash scripts/freenet/publish.sh --network`: same website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR`, atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World chat `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt`. Live served sandbox page `200` (23,374 bytes) and `world.js` matched `artifacts/web/world.js` (sha256 `cecd0034ee4c60894892da1a904b602571a5001509153b8cf5b83ad3783902cb`, 3,952,373 bytes).

### Shared traveler presence (29 December 2026)

- Root cause: the monorepo refactor replaced the legacy heartbeat that signed v1 `Here` packets into the shared game log with a v2 `PresenceChannel` whose default `LocalPresenceTransport` only reaches the current page, so remote browsers never received other travelers' positions.
- Fix: `packages/world-client/src/store.ts` heartbeat now publishes signed v1 `Here` packets (`[hx, hz, yaw]` hundredths, 13-digit timestamp parent) through the shared transport when `presence.enabled`, throttled 6 s while static, and skips out-of-range positions instead of causing contract rejection. Receivers feed them into the 15 s presence book; the v2 channel remains a same-page fallback.
- Verified: `node --test tests/sync/*.test.ts tests/runtime/*.test.ts tests/regression/*.test.ts` (55/55, including a two-session peer-visibility test), `npx tsc -p tsconfig.json` clean, `pnpm build`, regenerated release manifest/checksums and `scripts/release/verify-release.sh` PASS.
- Network deploy `FW_PORT=7509 bash scripts/freenet/publish.sh --network`: same website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR`, atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World chat `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt`. Live served sandbox page `200` (23,374 bytes) and `world.js` matched `artifacts/web/world.js` (sha256 `d07e213fa77e445d645e9b3f9b9e35b451e1f2e7eef2895e1c87cfdd01e8afb5`, 3,952,773 bytes).

### Strata World v1 presentation layer (local, 29 December 2026)

- Added the original **Strata Surface** browser renderer as an opt-in style (Settings → Graphics → Map style; Original remains the default and rollback), per ADR 0013. It reuses the canonical WSv1 chunk data: contour-shaded terrain on the same SW–NE triangles, clipped water with depth foam, deterministic cover, a validated MIT JSON shape grammar/catalog (`strata-v1`, catalog fingerprint `8e39392e`) with pooled baked models and per-chunk instance reconciliation, inlined terrain/generator workers with main-thread fallback, three traveler detail tiers, and local Day/Dawn/Dusk/Night lighting presets. All graphics settings are local-only; canonical heights, actions, saves, contracts and network payloads are unchanged. True geometric terraces stay preview-only in the local gallery (`strata-terrace-1`).
- Verified locally: `pnpm typecheck`; `pnpm check:arch` (0 errors, 19 pre-existing warnings); `pnpm art:validate`; `node --test tests/render/*.test.ts tests/world-storage/*.test.ts tests/runtime/*.test.ts tests/ui/*.test.ts tests/rules.test.ts` (101/101); `pnpm test:all` (277/277); `pnpm build`; `pnpm test:e2e` (11/11 incl. Graphics switch/reset); `node scripts/art/browser.ts` (standalone `file://` desktop/touch, 25 Strata chunks, 0 failures, 25 mesh-worker jobs desktop and forced sync fallback touch, 10 style/quality switches with no terrain reload, forced WebGL context loss/restore); `pnpm art:fixtures` (13 gallery fixtures); isolated `scripts/lab/netns.sh node scripts/art/network.ts [--clients]` on 3 disposable local nodes (stages 2→100, 100 concurrent Node WebSocket clients subscribed, all replay roots equal, restart-C digest restored; per-stage errors 0, one transport error counter during the restart step). Evidence: `verification/evidence/strata-v1/` (`README.md`, `checks.txt`, `full-tests.txt`, `e2e.txt`, `browser.txt`, `gallery.json`, JPG fixtures, `solo.json`, `touch.json`, `network.json`, `clients.json`, `artifacts.sha256`).
- Contract/generator artifacts unchanged (`contract.wasm`, `engine.wasm`, `worldgen.wasm`, all `world-storage-*.wasm`, `worldchat.wasm`, `identity-vault*.wasm` hashes match `main` 55148aa). `node scripts/release/manifest.ts`, `bash scripts/release/update-checksums.sh`, `bash scripts/release/verify-release.sh` and `bash scripts/release/build-clean.sh` passed after the build (see evidence report for final outputs).
- Network deploy `FW_PORT=7509 bash scripts/freenet/publish.sh --network`: website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR` (version `1798555987`), atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World chat `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt` (same IDs; contract artifacts unchanged). Live node check: sandbox page `200` (23,374 bytes) with `src="./world.js"`; served `world.js` sha256 `1db40962deb8976ae34e070790aeb4fd10cc7fee55de41d8d28b7dc3f211bd8a` (4,042,085 bytes) matches `artifacts/web/world.js`; served bundle contains `Strata Surface`. Hosted-browser visit was not run in this evidence set.
- Not verified / blocked: full hardware performance protocol (only SwiftShader smoke fixtures), 15-minute memory soak, physical mobile GPU, hosted-browser visit on the Freenet site, WAN/100-browser real network, the live terrain-edit UI gate (no UI terrain edit write path), Firefox/Safari, and true terrace canonical profile. Human owner visual sign-off is pending before changing the default style; Original stays default.

### Strata Settings style picker (local, 29 December 2026)

- Redesigned Settings → Graphics and moved it directly under Settings (before Controls): Map style is now a two-option preview-card radio group (`Original` with Default tag, `Strata Surface`) using bundled 320×200 thumbnails derived from `strata-v1/original.jpg` and `river.jpg`; selected card shows a check badge and outline, with hover and keyboard focus states. Local lighting is a four-segment radio group (`Day`/`Dawn`/`Dusk`/`Night`) with palette dots; Detail remains a labeled select; terrain status and Reset map graphics stay below. Copy states the change is local to this device and world/progress stay the same. Original remains the default; no canonical/network behavior changed.
- Verified: `pnpm typecheck`; `pnpm check:arch` (0 errors, 19 pre-existing warnings); `pnpm build`; `pnpm test:e2e` (11/11, including switching `Strata Surface`, `Dusk`, `foliage-low` via accessible radios/select and Reset returning to `Original`/`Day`/`auto`); rendered inspection at 1280×900 and 390×844 (no console errors, 320×200 thumbnails crisp, cards fit two columns at 390px and stack below 360px, desc text contrast 5.8:1, selected/check state visible); `impeccable measure align` on the `/settings` `#page` scope reported 0 findings.
- Network deploy `FW_PORT=7509 bash scripts/freenet/publish.sh --network`: website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR` (version `1798557017`), atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World chat `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt` (same IDs; contract artifacts unchanged). Live node check: sandbox page `200` (23,374 bytes) with `src="./world.js"`; served `world.js` sha256 `1382e3840955ec538511e515ccbe344bae52decab20a8faa3121a759aefc6a27` (4,068,362 bytes) matches `artifacts/web/world.js`; served bundle contains the style picker copy `Contour bands, layered cliffs, and foam shorelines.` Hosted-browser visit was not run.

### Community room link in game chat (30 December 2026)

- Added a persistent **Community room** anchor beside the chat toggle (`#chatRoom` / `data-testid="chat-room"`, `ChatToggle.tsx` + `world.css`), opening `http://freenet.localhost/v1/contract/web/HY5wV8vCmrUbdsDSyyfoUA3P3eiGLi1Wwo2hVVETzQUF/#/room/FSEDETpEQw2URaJJzxdgDzDSv5CtVoTQcAixkMXW87yu` in a new tab (`target="_blank" rel="noopener noreferrer"`). Uses Phosphor `UsersThree`/`ArrowSquareOut` icons, en/vi strings `chat.room`/`chat.roomAria`, a 44px target and gold focus ring; no chat, runtime, save or contract state touched.
- Verified: `pnpm run typecheck`; `node --test tests/ui/*.test.ts tests/chat/*.test.ts tests/runtime/*.test.ts` (50/50); `pnpm run check:arch` (0 errors, 19 pre-existing warnings); `pnpm build`; `pnpm run test:e2e` (11/11, chat test asserts room link visibility, exact href, `_blank` and `noopener`); `bash scripts/release/build-clean.sh` PASS; `node scripts/release/manifest.ts` + `bash scripts/release/update-checksums.sh` + `bash scripts/release/verify-release.sh` PASS; `impeccable detect --json --changed` reported no findings; rendered inspection at 1280×800 (English/Vietnamese) and 390×720 touch showed no overflow or clipping. `artifacts/web/world.js` sha256 `94630e9f1a9a1cbac498873437acda9e380c33d3c3b666d11dc172fbb6ba7331` (4,075,603 bytes).
- Network deploy blocked: `FW_PORT=7509 bash scripts/freenet/publish.sh --network` failed twice in `publish-state.sh` at `fdev publish ... --subscribe contract` for the existing atlas `4JHz…`: `Error: Unexpected contract response: update notification for 4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`. Node logs show the PUT reconciled the existing contract and a relayed `BroadcastToStreaming` update arrived first — the known fdev `--subscribe` network-mode issue (see P14 note). Node is Freenet 1.0.2, fdev 0.3.345. The website was not republished, so the live site still serves the previous bundle.

### Playable survival core foundation (local, 30 December 2026)

- **Phase 01 canonical rules:** WSv1 domains (`freeworld/v1/ws1-<hex>-e<epoch>`) now evaluate Gather/Craft/Build/Home against canonical `fw-geography-1` height/water/entities via `crates/world-game/src/canonical.rs` and new engine ABI `tile`/`resources` ops; legacy domains keep the finite ±72 map. A deterministic surface gameplay layer (`worldgen::entities::surface_entity_at`, templates 8 stone and 10 crystal) supplies starter stone/crystal without changing frozen `fw-geography-1` chunk goldens. Presence bounds expand to the canonical world for WSv1 while legacy verification stays ±7200 hundredths (ADR 0014).
- **Renderer/runtime:** streamed renderer removes the legacy grid overlay, builds resource queries from canonical chunk entities plus engine surface resources, renders crystal visually, hides harvested/building tiles in both Original and Strata, exposes `resourceAt(x,z)` for starter goals, and adds swept collision + bounded A* click-to-move using `packages/motion` helpers (blocking buildings, resources, steep slopes and unloaded chunks).
- **Foundation modules:** `content/gameplay-v1` validated registry (30 items, 18 recipes, 19 buildings, 8 skills, 7 quests, wildlife/NPC/sites) with `pnpm content:validate`; `crates/world-game` deterministic inventory/survival/progression modules; `packages/motion` collision/reach/A*; `packages/world-storage` verified `NodePatchReader`, entity resolution, shard reconcile and snapshot roots; `crates/worldgen::sites` canonical POIs/wildlife; `packages/world-client` `RegionalPresenceManager`.
- **Verified locally:** Rust tests `cargo test --offline -p freeworld-world-game -p freeworld-worldgen -p freeworld-world-protocol -p freeworld-world-storage` — **114 passed** (world-game 44 unit + 3 domain + 15 encounter + 5 survival/progression + 8 village; world-protocol 11 unit + 11 checkpoint; worldgen 9 unit + 1 golden + 7 sites; 0 failed). Rebuilt `worldgen.wasm`, all `world-storage-*.wasm` and `world-storage-engine.wasm`; `npx tsc -p tsconfig.json --noEmit` and `tsconfig.node.json` clean; `pnpm check:arch` 0 errors (21 warnings); `pnpm content:validate` / `node scripts/content/validate.ts` pass; `pnpm art:validate` pass; `pnpm build:vite` built `artifacts/web` and standalone `FreeWorld.html`; `node --test --test-concurrency=1 $(find tests -name '*.test.ts' | sort)` **317/317 passed** (default parallel `pnpm test:all` has one pre-existing timing-sensitive `tests/sync/presence.test.ts` p95 assertion that can exceed 2 ms under parallel CPU load and passes alone/serialized); `pnpm test:e2e` **11/11 Chromium passed**; `node scripts/release/manifest.ts`, `bash scripts/release/update-checksums.sh`, `bash scripts/release/verify-release.sh` **PASS**.
- **Network deploy (30 Dec, after `publish-state.sh` dropped `--subscribe`):** `FW_PORT=7509 bash scripts/freenet/publish.sh --network` succeeded — website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR` (version `1798623171`), atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World chat `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt`. Live node check: sandbox page `200`, served `world.js` sha256 `07f88fa4e0a5b59e01fdf0169441b92a9ae4261e901d32d238bc93568d149f3d` (4,601,612 bytes) matches `artifacts/web/world.js`. Fix landed in commit `490ac87`; hosted-browser visit was not run.
- **Not yet wired / blocked:** inventory/equipment/chest actions remain in the `inventory.rs` domain module while survival/progression actions and UI are wired; encounter/village/sites/wildlife/regional-presence/checkpoint modules are standalone foundations pending runtime/renderer/UI integration; the browser runtime does not yet load `NodePatchReader` shards from Freenet (needs terrain/entities contract WASM ports and a persistent node transport); WSv1 rule code changes the game contract code hash/key so old game state is not silently migrated.

### Playable survival MMO full integration (local, 30 December 2026)

- **Game rules wired (`crates/world-game`):** inventory/equipment/chests/drops (`Action::Inventory`, `ChestStore/Take`, `Drop/Pickup` with 24-slot canonical inventory migrated deterministically from legacy `bag`), deterministic cooperative encounters (`EncounterStart/Join/Begin/Choice/Resolve/Retreat/Peaceful/Settle/Claim/Missing/Respawn`), villages/projects/treasury (`Village*`), parties (`Party*`), escrow markets (`Market*`) and signed handoffs (`Handoff*`). `Game::validate()` checks inventory/bag sync and domain book invariants; see `docs/architecture/gameplay-wire.md`.
- **Runtime/UI wired (`packages/game-runtime`, `packages/ui`, `apps/web`):** commands/selectors for all new actions; Pack 24-slot grid/equipment/durability/chest/drops, authoritative encounter controls on Map, Village/party/project panels, market and signed handoff panels, en/vi strings, reach checks, engine `sites`/`wildlife` queries.
- **Renderer/sites/wildlife:** both Original and Strata render bounded deterministic POI markers (six templates) and decorative wildlife from the canonical `sites`/`wildlife` ABI, with LRU queries, stable-ID dedupe, blocked-tile hiding and reduced-motion freeze; wildlife visuals are not authoritative positions/HP/loot. WorldGenerator gained typed `sites()`/`wildlife()`. Chest got an Original model and a Strata catalog semantic (catalog digest `3668ad32`).
- **Persistence:** browser bootstrap bakes terrain/entities contract WASM (`FW_WS1_TERRAIN_WASM`/`FW_WS1_ENTITIES_WASM`); shared WSv1 boot creates a persistent bounded `WorldStorageNode`, verified `NodePatchReader` (`openBrowserWorldStorage`), shard reconcile watchers, bounded `WorldPatchWriter` and injects the verified patch reader into `WorldStreamer`, with degraded fallback notice/status `getWs1PatchStatus()`.
- **Regional presence:** shared WSv1 sessions wire `RegionalPresenceManager` through `SharedContractRegionalTransport` with region interest/hysteresis, adaptive cadence, caps, expiry and session/seq dedup; legacy v1 path unchanged. Transport caveat: logical regional filters over signed `Here` packets on the shared game contract (no per-region contract exists yet).
- **Epoch-2 profile migration (ADR 0015):** `defaultWorld()` and Rust `canonical::default_world()` both use epoch 2 with fixed worldId `9bce1b77a739275f0635d5f7da7221dc911adb1ac56f7e8aa45d9d87cf0a60af`, seed `d56b7daf01ec5e1b588878362a2cc47c`, owner fixed. Final `world-storage-game.wasm` code hash `b16d0caa5de2205d70880f038d33ade1738d725ff18726bf06d38f0483982302`; epoch-1 domain `freeworld/v1/ws1-9bce1b77a739275f-e1` key `4Pew4UHZTXmJftU7qHY1XaXfd9ToxSavd9wJafTDctZp`, epoch-2 domain `freeworld/v1/ws1-9bce1b77a739275f-e2` key `3FVpsCoRaTcioj5XvUZBynGbw9uxJrqdbVK8NNTDkx4d`. Policy: fresh shared epoch-2 world; epoch-1 shared state remains untouched/read-only fallback; no re-signing old packets; local bag migration via `migrate_legacy_bag`; identity vault bytes frozen; rollback is route/config revert to epoch 1 keeping both histories.
- **Verified locally:** Rust tests `cargo test --offline -p freeworld-world-game -p freeworld-worldgen -p freeworld-world-protocol` **128 passed** (world-game 88, world-protocol 22, worldgen 18); rebuilt `world-storage-*.wasm`, `world-storage-engine.wasm` and `worldgen.wasm`; `npx tsc -p tsconfig.json --noEmit` and `tsconfig.node.json` clean; `pnpm check:arch` 0 errors (21 warnings); `pnpm content:validate`; `pnpm art:validate`; `node --test --test-concurrency=1 $(find tests -name '*.test.ts' | sort)` **354/354 passed**; `pnpm test:e2e` **11/11 Chromium passed**; `pnpm build:vite` built `artifacts/web` and `FreeWorld.html`; `bash scripts/release/build-clean.sh` determinism PASS; `node scripts/release/manifest.ts` + `bash scripts/release/update-checksums.sh` + `bash scripts/release/verify-release.sh` PASS.
- **Network deploy (2026-12-30):** `FW_PORT=7509 bash scripts/freenet/publish.sh --network` succeeded (website/atlas/World-chat IDs unchanged; website version `1798625557`). Live node check: sandbox page `200` (23,374 bytes, `src="./world.js"`); served `world.js` sha256 `f0d759fb8082cd39ac19c1b4a86c1374876bdb9a5ceb994f07ed86bb20957` (7,183,240 bytes) matches `artifacts/web/world.js` and contains `ChestStore`/`EncounterStart`/`VillageFound`; bundle targets WSv1 epoch-2 domain/key (`freeworld/v1/ws1-9bce1b77a739275f-e2`, key `3FVpsCoRaTcioj5XvUZBynGbw9uxJrqdbVK8NNTDkx4d`). Hosted-browser visit was not run.
- **Shard-watch queue/connection fixes (2026-12-30):** `openBrowserWorldStorage` gates watched shard opens and node GET/subscribe operations to `maxInFlight`, skips queued opens after stop and ignores stale callbacks from stopped watches; locally generated chunks render immediately with verified shards applied asynchronously from `watchChunk`; absent (`not-found`) shards stop polling; `WorldStorageNode` keeps its persistent socket on remote Node operation errors (the SDK reports rejected subscribe for uncached WASM via `onErr`, which previously dropped the socket and caused `Freenet node closed`/`Connection closed: 1005`), with shared 30 s watcher timeout. Regressions: `browser storage gates watched shard opens under node queue limits`, `reconcile does not poll absent shards after not-found`, `persistent transport keeps its socket after remote operation errors`, `persistent transport ignores remote operation errors as disconnects`, plus runtime local-render assertions. Verified `node --test tests/world-storage/*.test.ts` (61/61), `node --test tests/runtime/*.test.ts` (21/21), `tsc` 0 errors, `pnpm build`, `manifest.ts`/`update-checksums.sh`/`verify-release.sh` PASS. Network deploy republished website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR` (version `1798629976`, same atlas/World IDs); live node served `world.js` sha256 `29d29f40fd3afac7f3a7b999caa309db40a85f51f9f95835478b07f15abd491e` (7,519,542 bytes) matching `artifacts/web/world.js`; built-in browser check showed trees/terrain immediately with no storage toast after 30 s.
- **Honest remaining limitations:** no live-node shared terrain/entity write E2E (writer/contract WASM host tested in-memory; shared writers allowlist for the synthetic default owner has no signing key); no per-region Freenet presence contracts; no human 30–60 minute browser playtest yet; all local runs use Node/headless-WASM/SwiftShader tests rather than a live multi-browser session.

### Tailwind-first frontend styling (local, 30 December 2026)

- Moved the React shell off the legacy `world.css` component rules: `apps/web/src/shared/styles/tailwind.css` now owns the design tokens (`@theme` colors/fonts/radii/shadows), game-shell custom variants (`coarse`, `compact`, `narrow`, `tiny`, `short`), `@layer base` globals/typography/form defaults and `@layer components` (`fw-screen`, `fw-title`, `fw-link`, `fw-glass`, `fw-panel` plus `fw-row`/`fw-buttons`/`fw-pair`/`fw-btn-alt`/`fw-badge`/`fw-bar`). `world.css` is reduced to the P12/P13 compatibility hooks (`sr-only`, `#utilities button` 44px target, reduced-motion baseline, 420/490 surface-test hooks).
- Migrated every widget/screen (HUD, menu bar, minimap, hotbar, toast, corrections, network status, side panel, start chooser, chat, loading/menu frames) and feature panel to Tailwind utilities or the shared component classes, including the Graphics style cards/segments (keyboard focus rings via `has-[:focus-visible]`) and chat/status color variants. Legacy DOM ids and the e2e `data-testid` contract are unchanged; inline styles remain only for dynamic widths/positions.
- Verified: `pnpm run typecheck`; `node --test tests/ui/*.test.ts` 26/26; `pnpm run test:all` 371/371 pass; `pnpm run check:arch` 0 errors (21 pre-existing warnings); `pnpm run build:vite`; `pnpm run test:e2e` 11/11 Chromium pass; no headless Chromium strays remained. Clean release worktree build (`node scripts/release/manifest.ts`, `update-checksums.sh`, `verify-release.sh`) PASS.
- Network deploy `FW_PORT=7509 bash scripts/freenet/publish.sh --network`: website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR` (version `1798629350`), atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World chat `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt` (same IDs). Live check: sandbox page `200` (23,374 bytes, `src="./world.js"`, `./world.css`); served `world.js` sha256 `65da5dd6fbefb803000c732051406325e22ed8918f5851785fc25ae7b25ad529` (7,203,765 bytes) matches `artifacts/web/world.js`.

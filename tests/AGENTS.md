# tests/

## Purpose

Automated checks for the game rules, v2 protocol/sync/governance/economy/progression/encounters/migrations, rendering/UI, private lab, security regressions, node integration, and browser client.

## Ownership

- `rules.test.mjs` — Node tests (`node --test`) for browser WASM v1 rules: gathering, construction, farming, claims, barter races, escrow, travel, item creation, forgery, orphan recovery, presence, traveler files, atlas config.
- `node.mjs` — live local Freenet node integration script driven by `scripts/freenet/test-node.sh`.
- `browser.py` — headless browser check script (Playwright absent in this environment).
- `v2/` — P02 v2 protocol tests, JS signing bridge and test-only reference mirror (`v2/AGENTS.md`).
- `convergence/` — P03 incremental replay, cache, summary/delta and merge-law tests with JS mirror (`convergence/AGENTS.md`).
- `fixtures/` — P01 deterministic synthetic identities, Reed Landing v1 fixture/digests and workload generators, P02 v2 golden protocol vectors and P03 sync framing vectors, plus the immutable v1 rollback tree at `fixtures/legacy/v1/` (`fixtures/AGENTS.md`).
- `perf/` — P01 instrumented engine, stream/presence harness and proposed budgets (`perf/AGENTS.md`).
- `sync/` — P04 transport/storage/outbox/batching/presence/map/adapter/store tests (`sync/AGENTS.md`).
- `motion/`, `governance/`, `economy/`, `migrations/`, `encounters/`, `progression/` — P06–P11 JS mirror/client tests and fixtures (`*/AGENTS.md`).
- `render/` — P12 chunk/LOD/quality/accessibility render tests plus Strata terrain/art/crowd/stream tests (`render/AGENTS.md`).
- `ui/`, `browser-v2/` — P13 UI surface/projection/machine/economy/goals and FW-040/041 Node traces (`ui/AGENTS.md`, `browser-v2/AGENTS.md`).
- `runtime/` — headless `@freeworld/game-runtime` boot/store/selectors/commands/ports tests (`runtime/AGENTS.md`).
- `chat/` — ephemeral chat limits/throttle/escaping/bad-packet/mute-block/store tests, World client fake-socket tests and the live-node script (`chat/AGENTS.md`).
- `lab/` — P14 offline model tests for shuffled/partitioned v2 batches (`lab/AGENTS.md`).
- `regression/` — P15 security-review regressions/positive controls (`regression/AGENTS.md`).
- `architecture/` — monorepo dependency-boundary checks (`architecture/AGENTS.md`): legacy graph checks plus dependency-cruiser rules.
- `e2e/` — Playwright browser baseline against built `artifacts/web/` with selector/`data-testid` contract, including local Graphics style/lighting/detail switching and authoritative gameplay panel smoke (`e2e/AGENTS.md`).
- `world-storage/` — World Storage v1 codec parity with Rust vectors, generator WASM golden/halo/negative tests, streamed renderer mesh builders, cache/streamer/shard-sync/patch-reader/reconcile tests, canonical WSv1 rules and the experimental `strata-terrace-1` parity/action/step tests (`canonical-rules.test.ts`, `patch-sync.test.ts`, `terrace-profile.test.ts`; `world-storage/AGENTS.md`).
- `content/` — `content/gameplay-v1` registry validation, digest pinning, reference/cycle/net-gain checks.
- `motion/collision-nav.test.ts` — fixed-point collision, slope/water/reach/build/teleport checks and bounded octile A*.
- `sync/regional-presence.test.ts` — bounded regional presence transport, cadence, hysteresis and expiry (UI hint only); `sync/regional-presence-store.test.ts` — WSv1 store/session wiring (cadence, hysteresis, caps, dedup, convergence, opt-out, expiry) over the filtered shared-log transport; `sync/regional-presence-transport.test.ts` and `tests/runtime/ws1-presence.test.ts` cover the injected real presence contract transport + fallback.
- `node/` — live isolated-node scripts (`world-storage-node.ts`, `gameplay-browser.ts` two-browser shared E2E, `gameplay-loop.ts` automated WASM loop soak); `presence/` — live per-region presence contract integration script (`presence-node.ts`). These are driven by `scripts/freenet/test-*.sh` or `node tests/node/gameplay-loop.ts`.
- `identity/` — vault crypto unit tests (`vault.test.ts`), live isolated-node vault contract integration (`vault-node.ts`, driven by `scripts/freenet/test-vault-node.sh`) and Freenet website E2E (`vault-website.ts`, driven by `scripts/freenet/test-vault-website.sh`).

## Local Contracts

- Tests exercise the shipped rules engine deterministically; do not weaken or delete tests to make a change pass.
- Node tests use `artifacts/wasm/engine.wasm` (preserved v1 baseline in this environment); Rust v2 modules are uncompiled and JS mirrors are test scaffolding, not Rust authority. Rebuild via `npm run compile` after changing `contracts/world/src/` only when a permitted Rust build is available.
- Integration tests rely on `FW_NODE_DIR`/`FW_PORT` and exported map state written by `scripts/freenet/test-node.sh`; never use public network/real identities.
- Browser-v2/UI Node tests use mock contracts/storage; browser Playwright/WebGL/IndexedDB/WebCrypto runtime is covered by `tests/e2e/` (Chromium + SwiftShader).
- Test fixtures/benchmarks must use synthetic identities/keys only, deterministic seeds, and no live network/publication.

## Work Guidance

- Add a rule test for every new action or game-rule edge case, including concurrent and reordered/duplicate operations.
- Run browser checks through the project's existing scripts; terminate any headless browser you start.
- Keep JS mirrors byte-aligned with Rust/fixtures; regenerate fixtures intentionally and document protocol revision requirements.

## Verification

- `npm test` — v1 rule tests (11 pass).
- `npm run test:node` — local node integration suite (requires node; not run in P16).
- Full Node suite: `node --test $(find tests -name '*.test.mjs' | sort)` — 190 pass / 0 fail baseline on Node v22.23.4 (P15 remediation; P16 rerun evidence in `verification/evidence/P16/all-node-tests.txt`).
- `node --test tests/fixtures/reed-landing.test.ts` — P01 fixtures, FW-002 and FW-003 negative control.
- `tests/runtime/ws1.test.ts` also asserts the shared default world's origin spawn tile `(0,0)` is dry land with trees.
- `tests/render/strata-terrain.test.ts` covers GEO-03/04/05/07/08/09 preview; `strata-art.test.ts` ART-01/02/04/05/06; `strata-crowd.test.ts` ACT-01/02; `strata-stream.test.ts` STR-01/02/03 + COMP-01.
- `node --test tests/world-storage/*.test.ts` — World Storage v1 tests incl. terrace-profile canonical parity/actions/steps (ADR 0016) and epoch-4 default profile/migration rejection (ADR 0018).
- `node --test tests/render/*.test.ts` — P12 + Strata terrain/art/crowd/stream tests.
- `pnpm art:validate` — Strata catalog coverage/bounds/budgets.
- `pnpm test:e2e` — 13 Chromium specs (12 baseline incl. Graphics settings switch + terrace test world + gameplay panel smoke).
- `node --test tests/regression/*.test.mjs` — P15 remediation regressions/controls (all pass; 15 tests).
- `node --test tests/lab/model.test.ts` — P14 offline model suite.
- `node --test tests/architecture/*.test.mjs` — monorepo boundary graph and dependency-cruiser error-severity checks.
- `pnpm test:e2e` — Playwright browser baseline against `artifacts/web/` (run through pueue; browser cleanup required).
- `node scripts/bench/p01.ts --out verification/evidence/P01` — P01 benchmark/budget evidence (run via pueue).

## Child DOX Index

- `fixtures/AGENTS.md` — deterministic synthetic identities, Reed Landing fixture/digests, workload generators, v2 golden protocol vectors and immutable `legacy/v1/`.
- `perf/AGENTS.md` — stage-instrumented engine, stream/presence harness and proposed budgets.
- `v2/AGENTS.md` — P02 codec/reference tests, JS signing bridge and test-only mirror contracts.
- `convergence/AGENTS.md` — P03 incremental replay/cache/sync JS mirror, convergence tests and framing-vector generator.
- `sync/AGENTS.md` — P04 sync/outbox/storage/presence/map-import/v2-adapter tests.
- `motion/AGENTS.md` — P06 movement/reach/action-cost JS mirror tests.
- `governance/AGENTS.md` — P07 identity/moderation/passport tests.
- `economy/AGENTS.md` — P08 conservation/escrow/farming/trade tests.
- `migrations/AGENTS.md` — P09 snapshot/archive/migration tests.
- `encounters/AGENTS.md` — P10 encounters/fixtures tests.
- `progression/AGENTS.md` — P11 XP/quest/season/community tests.
- `render/AGENTS.md` — P12 renderer/LOD/quality/accessibility tests.
- `ui/AGENTS.md` — P13 UI projection/surface/goals/economy tests.
- `runtime/AGENTS.md` — headless game-runtime boot, selectors and commands tests.
- `browser-v2/AGENTS.md` — P13 FW-040/041 Node/browser-v2 test scripts.
- `chat/AGENTS.md` — chat message, channel, transport and store-integration tests.
- `lab/AGENTS.md` — P14 offline model tests.
- `regression/AGENTS.md` — P15 security review regressions and controls.
- `architecture/AGENTS.md` — monorepo dependency-boundary checks and dependency-cruiser rules.
- `world-storage/AGENTS.md` — World Storage v1 codec/generator/renderer/streamer tests.
- `e2e/AGENTS.md` — Playwright browser e2e baseline, selector/testid contract and harness.

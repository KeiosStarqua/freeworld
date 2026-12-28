# P17 · Polyglot monorepo reorganization

Status: DONE (verified) · Date: 2026-12-29 · ADR: `docs/decisions/0011-polyglot-monorepo.md`

## Scope

Architectural refactor of FreeWorld into a protocol-first Cargo workspace + npm workspaces monorepo. No gameplay rules, packet formats, protocol constants or contract ABI logic were changed. No WASM artifact was rebuilt.

## Before → after

| Before | After |
| --- | --- |
| `src/main.js`, `src/index.html`, `src/world.css`, `src/icons.js` | `apps/web/src/`, `apps/web/index.html`, `apps/web/src/styles/` |
| `src/core.js` | `packages/wasm-bindings/src/core.js` |
| `src/network.js`, `src/sync/{packet,transport,batch}.js` | `packages/freenet-client/src/` |
| `src/store.js`, rest of `src/sync/` | `packages/world-client/src/` |
| `src/scene.js`, `src/art.js`, `src/render/` | `packages/renderer-three/src/` |
| `src/motion/` | `packages/motion/src/` |
| `src/passport.js` | `packages/identity/src/` |
| `src/chat/`, `src/safety/`, `src/encounters/`, `src/ui/` | `packages/{chat-client,safety,encounters,ui}/src/` |
| `rules/` crate root `Cargo.toml` | `contracts/legacy-world/` (package `freeworld`, workspace member) |
| `worldchat/` (`Cargo.lock`, `Cargo.toml`, `src/`) | `contracts/world-chat/` (workspace member; lock merged into root `Cargo.lock` at existing pinned versions) |
| `balance/trade.json` | `content/economy/trade.json` |
| `docs/protocol-v2.md` | `protocols/world/v2/specification.md` |
| `FreeWorld-World-Storage-Protocol-v1.md` | `protocols/world-storage/v1/specification.md` |
| `evidence/`, `reports/`, `acceptance.csv`, `results-*.csv` | `verification/{evidence,reports,acceptance,results}/` |
| `bin/` | `artifacts/wasm/`, `artifacts/genesis/`, `artifacts/keys/` |
| `dist/`, `FreeWorld.html` | `artifacts/web/` |
| `release-manifest.json` | `artifacts/manifests/release-manifest.json` |
| `FreeWorld-Agent-Pack/` (tracked duplicate source snapshot) | `artifacts/release/FreeWorld-Agent-Pack/` (frozen historical artifact, excluded from checksums/release workflow) |
| `scripts/build.mjs`, `compile*.sh`; `serve.mjs`, `example.mjs`; `node.sh`, `publish*.sh`, `test-*.sh`, `host-map.mjs`, `atlas.mjs`; `install-tools-linux.sh` | `scripts/build/`, `scripts/dev/`, `scripts/freenet/`, `scripts/setup/` |
| `tools/gate.py`, `tools/local-gate.sh` | `tools/verification/` |
| `docs/specs/FreeWorld-Agent-Specs.md` | moved from root |

## Root and workspace config

- Root `Cargo.toml` is a workspace (`members = ["contracts/*"]`) with the shared release profile; `contracts/legacy-world` retains package name `freeworld` and source `src/lib.rs`; `contracts/world-chat` is package `freeworld-worldchat`. Cargo.lock keeps the original pinned dependency versions; only the `freeworld-worldchat` member entry was added.
- Root `package.json` specifies `workspaces: ["apps/*", "packages/*"]` with npm and per-package `package.json`/`exports` for `@freeworld/*`; `package-lock.json` updated offline via `npm install --offline`.
- `justfile` exposes dev/build/test/verify/release/freenet commands.
- `crates/README.md` and `assets/README.md` document future boundaries without creating empty crates/assets. Existing Rust stays one crate until a permitted WASM build + `fdev` identity check can verify a split.

## Contract compatibility report

No Rust source logic changed; only `Cargo.toml` paths, include_str relative paths, workspace membership and `Cargo.lock` member entry changed. Preserved artifacts are byte-identical to before the move:

| Artifact | SHA-256 / identity | Status |
| --- | --- | --- |
| `artifacts/wasm/contract.wasm` | `afa0034f91836b427f554ad6f960376caf883c24a2059ea32e356c4c6e2e9df2` | unchanged |
| `artifacts/wasm/engine.wasm` | `a35ccf8c85ae1de9e768a8a5391d615f504b42a7a03bcfb6ab29cf23970801a2` | unchanged |
| `artifacts/wasm/worldchat.wasm` | `b066612253aac04eaaf732a55d160b1b8537be28ef5d993612b9c237fbe63e51` | unchanged |
| `artifacts/genesis/atlas` | 24 bytes `freeworld/v1/archipelago`; sha256 `d76e07f5…e10227` | unchanged |
| `artifacts/keys/key` | `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3` | `fdev get-contract-id --code artifacts/wasm/contract.wasm --parameters artifacts/genesis/atlas` matches |
| `artifacts/keys/worldchat.id` | `d5291c9c…c60` (file sha256) | unchanged |
| `artifacts/genesis/genesis.json` | `4f53cda1…b945` | unchanged |

`artifacts/keys/key` is the public Freenet contract identifier, not a secret key. No contract identity changed.

## Verification results

- `npm run build` — PASS; `scripts/release/build-clean.sh` — PASS (two clean builds byte-identical and match repo artifacts).
- `npm run test:all` — 217 tests, 216 pass, 1 fail (`FW-013` presence p95 timing 2.37 ms > 2 ms under full parallel load; identical pre-reorg baseline flake, passes alone with 4/4). `npm test` — 11 pass. New `tests/architecture/boundaries.test.mjs` — 4 pass.
- `cargo test --offline -p freeworld-worldchat` (pueue rust) — 11 pass.
- `cargo test --offline -p freeworld --features contract` (pueue rust) — still fails compiling pre-existing uncompiled v2/presence code (borrow/move/type errors documented in P16 baseline; not introduced by this move; no WASM rebuilt).
- `node scripts/release/manifest.mjs`, `scripts/release/update-checksums.sh` (749 files), `scripts/release/verify-release.sh` — PASS; `tools/verification/local-gate.sh` — PASS; `scripts/release/gate-all.sh` — expected NO-GO (exit 1).
- `fdev get-contract-id` — matches `artifacts/keys/key`.
- Browser/Playwright/WAN live tests remain UNTESTED/BLOCKED as before.

## Rollback

All moves were `git mv` with history preserved. Reverting this commit restores the flat layout; preserved artifacts and `fixtures/v1-baseline/` were not altered. Historical `verification/evidence` and `verification/reports` logs were moved intact (except updated `AGENTS.md`/`README.md` guidance); paths inside them refer to the pre-reorg layout and are kept as history.

## Residual risks / follow-ups

- Legacy-world v2 Rust tests still do not compile; this predates the reorg and needs a separate fix.
- Future split into `crates/world-*` and additional contracts (world-head, chunk terrain, etc.) is documented but not implemented; do it only with a verified WASM build and contract-ID migration strategy.
- `artifacts/release/FreeWorld-Agent-Pack/` is a frozen historical snapshot; generated agent-pack tooling is a follow-up.
- cwd-independent script paths were fixed for build/serve/compile/freenet scripts; scripts/lab bench defaults updated to `verification/`.

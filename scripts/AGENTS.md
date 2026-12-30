# scripts/

## Purpose

Build, compile, serve, publish, and local-node automation for FreeWorld.

## Ownership

- `build/build-vite.ts` — Vite build of the React/TS app (`apps/web/app.html`): split + single-file pass into `artifacts/web/` (`index.html`, `world.js`, `world.css`, `FreeWorld.html`), deterministic, `FW_RELEASE` aware.
- `build/build.ts` — production build entry; runs `build-vite.ts`.
- `build/compile.sh` — builds browser and contract WASM targets for `contracts/world` with cargo, copies to `artifacts/wasm/{engine,contract}.wasm`, verifies contract exports, regenerates `artifacts/keys/key` with `fdev` from `artifacts/wasm/contract.wasm` + `artifacts/genesis/atlas`.
- `build/compile-chat.sh` — builds the separate `contracts/world-chat/` contract into `artifacts/wasm/worldchat.wasm` + `artifacts/genesis/worldchat.{params,genesis.json}` + `artifacts/keys/worldchat.id` (run cargo through pueue; never touches the game artifacts).
- `build/compile-presence.sh` — builds the separate bounded per-region presence contract `contracts/presence/` into `artifacts/wasm/world-presence.wasm` (run cargo through pueue; fixes FWPR1 params per world/epoch/realm/region).
- `build/compile-vault.sh` — builds `contracts/identity-vault*` into `artifacts/wasm/identity-vault.wasm` and `identity-vault-delegate.wasm` (frozen once published; run cargo through pueue).
- `build/compile-worldgen.sh` — builds `crates/worldgen` into `artifacts/wasm/worldgen.wasm` (raw JSON ABI: `reserve`/`run`/`size`).
- `build/compile-world-storage.sh` — builds the six World Storage v1 contract WASMs (`artifacts/wasm/world-storage-{head,epoch,terrain,entities,manifest,game}.wasm`) plus the browser game-rules engine (`artifacts/wasm/world-storage-engine.wasm`) and verifies exports.
- `build/world-storage-fixtures.ts` — regenerates `tests/fixtures/world-storage/v1/worldgen-golden.json` from the generator WASM (native Rust golden test asserts parity).
- `build/compile-terrace.sh` — builds the experimental `strata-terrace-1` solo test-world artifacts `worldgen-terrace.wasm` and `world-storage-engine-terrace.wasm` with `RUSTFLAGS="--cfg terrace_profile"`, leaving default `ws1` artifacts untouched.
- `dev/serve.ts` — local HTTP server (`pnpm start`) serving `artifacts/web/` (honours `FW_WEB_DIR`, `FW_PORT`/`PORT`).
- `dev/example.mjs` — example script.
- `freenet/test-chat-node.sh` — isolated local-node World channel integration (port 17611, runs `tests/chat/world-node.ts`).
- `freenet/test-vault-node.sh` — isolated local-node identity vault integration (port 17612, runs `tests/identity/vault-node.ts`).
- `freenet/test-vault-website.sh` — isolated local-node published-website identity vault E2E (port 17613, Playwright `tests/identity/vault-website.ts`).
- `freenet/test-presence-node.sh` — isolated local-node per-region presence contract integration (port 17614, `tests/presence/presence-node.ts`).
- `freenet/test-world-storage-node.sh` — isolated local-node signed terrain/entity edit/write/reload E2E with a real writers allowlist (port 17615, `tests/node/world-storage-node.ts`).
- `freenet/test-gameplay-browser.sh` — isolated local-node two-browser shared-world E2E (port 17616, publishes `artifacts/web` as two websites so each context has its own vault identity; `tests/node/gameplay-browser.ts` verifies presence contract authors, Map travelers and shared Name action convergence).
- `freenet/atlas.mjs`, `freenet/host-map.mjs` — atlas and map hosting/creation helpers.
- `freenet/play-freenet.sh` — local launcher for solo/multiplayer (local node on port 7510; must never reuse 7509).
- `freenet/node.sh`, `freenet/publish.sh`, `freenet/publish-state.sh`, `freenet/test-node.sh` — local/network Freenet node lifecycle and integration test driver (publish scripts also publish/verify the world-chat contract when `artifacts/wasm/worldchat.wasm` exists).
- `setup/install-tools-linux.sh` — downloads and SHA-256-verifies pinned Freenet 1.0.0 tools into `.tools/`.
- `freenet/publish.sh --network` requires approval; Keios has granted standing approval to auto deploy (root `AGENTS.md`, "Auto deploy"), subject to passing gates; before publishing `.` it verifies `artifacts/manifests/release-manifest.json`/artifact digests and `SHA256SUMS` (if present).
- `bench/` — P01 benchmark orchestrator and bounded local-node integration wrapper (`bench/AGENTS.md`).
- `lab/` — P14 isolated private multi-node lab (`lab/AGENTS.md`): netns runner, cluster scenario, partition and load harnesses.
- `restore/` — P09 archive verify/restore/status CLI over the Node snapshot mirror (`restore/AGENTS.md`).
- `release/` — P16 offline release engineering (`release/AGENTS.md`): clean JS builds, checksums, deterministic manifest, SBOM, verification and gate driver.
- `art/validate.ts` — validates the Strata catalog, checks Rust template numbers and construction costs, reports per-model triangles/bytes. `art/preview.ts`/`art/gallery.ts` — local dev gallery and fixture capture (`FW_GPU=hardware-vulkan|hardware-gl`, `FW_OUT`, `FW_REPEATS` select real GPU/output/repeat count for qualification). `art/soak.ts` — 15-minute Strata browser soak with periodic style/detail/movement stress and memory samples. `art/browser.ts` — standalone bundle Strata/browser smoke (same `FW_GPU`/`FW_OUT` env). `art/network.ts` — disposable isolated-node client/update convergence check (only via `scripts/lab/netns.sh`).

## Local Contracts

- Scripts assume the repo root as working directory and use `.tools/` on `PATH`.
- `build/build-vite.ts` bakes `artifacts/keys/worldchat.id` as `FW_CHAT_KEY` when present (empty = no World channel) and requires valid `artifacts/keys/key`, `artifacts/genesis/atlas`, `artifacts/wasm/engine.wasm`; it writes generated files (`artifacts/web/*`, `artifacts/web/FreeWorld.html`).
- `build/build-vite.ts` enforces key validation, `define` constants (including base64 `identity-vault*.wasm` for `FW_VAULT_WASM`/`FW_VAULT_DELEGATE_WASM`), license/NOTICES banner, `</script` escaping, external `ws`, es2022 target and determinism.
- `freenet/publish.sh --network` deliberately targets a network node on port 7509 and makes the site/atlas publicly discoverable; do not run it unless publication is intended and explicitly approved.
- Local play uses `FW_PORT` (default 7510) and must never reuse 7509.
- Release scripts are offline-only: they never publish, call network, or invoke cargo/rustc; `gate-all.sh` exits non-zero for NO-GO.
- Art scripts never load remote assets or write to contracts: catalog is MIT bundled data; gallery is dev-only; `network.ts` uses only disposable loopback nodes in an isolated namespace and writes sanitized JSON under `verification/evidence/strata-v1/`. Fixtures may be regenerated with `pnpm art:fixtures`; do not hand-edit artifacts.

## Work Guidance

- Keep scripts POSIX/bash plus Node 24 ESM; no extra dependencies beyond `package.json`.
- Heavy/long commands (compile, node publish, full test runs) must run through `hc`/pueue per global rules, with timeouts and logs.
- Update `README.md` and `verification/README.md` when commands or published behavior change.

## Verification

- `pnpm build` — Vite bundle step.
- `node --test tests/world-storage/*.test.ts` — World Storage v1 client/codec/generator/renderer tests.
- `bash scripts/build/compile-worldgen.sh` / `compile-world-storage.sh` — World Storage v1 WASM builds (run through pueue).
- `npm run build:vite` — Vite shell build; two runs must be byte-identical (see `docs/architecture/vite-shell.md`).
- `bash scripts/freenet/test-node.sh` — local node integration test (requires `freenet`/`fdev` in `.tools/` or PATH).
- `node tests/node/gameplay-loop.ts` — automated WASM rules loop soak (writes `verification/evidence/gameplay-v1/loop-soak.json`); `bash scripts/freenet/test-presence-node.sh`, `test-world-storage-node.sh`, `test-gameplay-browser.sh` — isolated-node presence/write/two-browser E2E; `bash scripts/lab/netns.sh node scripts/art/network.ts --clients` — 3-node/100-client convergence load.
- `node scripts/bench/p01.ts --out verification/evidence/P01` — P01 benchmark harness (heavy; pueue).
- `pnpm art:validate`, `pnpm art:preview`, `pnpm art:fixtures`, `node scripts/art/browser.ts`, `bash scripts/lab/netns.sh node scripts/art/network.ts --clients` — Strata catalog/gallery/browser/network evidence.
- `bash scripts/bench/node-integration.sh` — bounded local node integration wrapper.
- `bash scripts/release/build-clean.sh`, `bash scripts/release/verify-release.sh`, `bash scripts/release/gate-all.sh` — P16 offline release checks (builds via pueue; gate expected NO-GO).
- `scripts/lab/netns.sh node scripts/lab/scenarios.ts` / `load.mjs` — P14 private loopback lab (heavy; pueue; no public network).

## Child DOX Index

- `bench/AGENTS.md` — P01 benchmark and local-node check scripts.
- `lab/AGENTS.md` — P14 isolated network namespace lab, cluster/scenario/load harnesses.
- `restore/AGENTS.md` — P09 archive verify/restore/status CLI.
- `release/AGENTS.md` — P16 clean build, checksum, manifest, SBOM, verification and gate scripts.

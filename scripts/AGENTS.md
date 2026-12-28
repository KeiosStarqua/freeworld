# scripts/

## Purpose

Build, compile, serve, publish, and local-node automation for FreeWorld.

## Ownership

- `build/build.mjs` — bundles `apps/web/src/main.js` with esbuild into `artifacts/web/` and the standalone `artifacts/web/FreeWorld.html`.
- `build/build-vite.mjs` — parallel Vite build of the React/TS shell (`apps/web/app.html`) with the same artifact set/constants/license banner into `artifacts/web-vite/` (split + single-file pass, deterministic, `FW_RELEASE` aware); legacy pipeline untouched until cutover (`docs/architecture/vite-shell.md`).
- `build/compile.sh` — builds browser and contract WASM targets for `contracts/legacy-world` with cargo, copies to `artifacts/wasm/{engine,contract}.wasm`, verifies contract exports, regenerates `artifacts/keys/key` with `fdev` from `artifacts/wasm/contract.wasm` + `artifacts/genesis/atlas`.
- `build/compile-chat.sh` — builds the separate `contracts/world-chat/` contract into `artifacts/wasm/worldchat.wasm` + `artifacts/genesis/worldchat.{params,genesis.json}` + `artifacts/keys/worldchat.id` (run cargo through pueue; never touches the game artifacts).
- `dev/serve.mjs` — local HTTP server (`pnpm start`) serving `artifacts/web/`.
- `dev/example.mjs` — example script.
- `freenet/test-chat-node.sh` — isolated local-node World channel integration (port 17611, runs `tests/chat/world-node.mjs`).
- `freenet/atlas.mjs`, `freenet/host-map.mjs` — atlas and map hosting/creation helpers.
- `freenet/node.sh`, `freenet/publish.sh`, `freenet/publish-state.sh`, `freenet/test-node.sh` — local/network Freenet node lifecycle and integration test driver (publish scripts also publish/verify the world-chat contract when `artifacts/wasm/worldchat.wasm` exists).
- `setup/install-tools-linux.sh` — downloads and SHA-256-verifies pinned Freenet 1.0.0 tools into `.tools/`.
- `freenet/publish.sh --network` requires approval; Keios has granted standing approval to auto deploy (root `AGENTS.md`, "Auto deploy"), subject to passing gates; before publishing `.` it verifies `artifacts/manifests/release-manifest.json`/artifact digests and `SHA256SUMS` (if present).
- `bench/` — P01 benchmark orchestrator and bounded local-node integration wrapper (`bench/AGENTS.md`).
- `lab/` — P14 isolated private multi-node lab (`lab/AGENTS.md`): netns runner, cluster scenario, partition and load harnesses.
- `restore/` — P09 archive verify/restore/status CLI over the Node snapshot mirror (`restore/AGENTS.md`).
- `release/` — P16 offline release engineering (`release/AGENTS.md`): clean JS builds, checksums, deterministic manifest, SBOM, verification and gate driver.

## Local Contracts

- Scripts assume the repo root as working directory and use `.tools/` on `PATH`.
- `build/build.mjs` bakes `artifacts/keys/worldchat.id` as `FW_CHAT_KEY` when present (empty = no World channel); it requires valid `artifacts/keys/key`, `artifacts/genesis/atlas`, `artifacts/wasm/engine.wasm`; it writes generated files (`artifacts/web/*`, `artifacts/web/FreeWorld.html`).
- `build/build-vite.mjs` enforces the same key validation, `define` constants, license/NOTICES banner, `</script` escaping, external `ws`, es2022 target and determinism; it only writes `artifacts/web-vite/`.
- `freenet/publish.sh --network` deliberately targets a network node on port 7509 and makes the site/atlas publicly discoverable; do not run it unless publication is intended and explicitly approved.
- Local play uses `FW_PORT` (default 7510) and must never reuse 7509.
- Release scripts are offline-only: they never publish, call network, or invoke cargo/rustc; `gate-all.sh` exits non-zero for NO-GO.

## Work Guidance

- Keep scripts POSIX/bash plus Node 24 ESM; no extra dependencies beyond `package.json`.
- Heavy/long commands (compile, node publish, full test runs) must run through `hc`/pueue per global rules, with timeouts and logs.
- Update `README.md` and `VERIFICATION.md` when commands or published behavior change.

## Verification

- `pnpm build` — bundle step (legacy esbuild).
- `npm run build:vite` — Vite shell build; two runs must be byte-identical (see `docs/architecture/vite-shell.md`).
- `bash scripts/freenet/test-node.sh` — local node integration test (requires `freenet`/`fdev` in `.tools/` or PATH).
- `node scripts/bench/p01.mjs --out verification/evidence/P01` — P01 benchmark harness (heavy; pueue).
- `bash scripts/bench/node-integration.sh` — bounded local node integration wrapper.
- `bash scripts/release/build-clean.sh`, `bash scripts/release/verify-release.sh`, `bash scripts/release/gate-all.sh` — P16 offline release checks (builds via pueue; gate expected NO-GO).
- `scripts/lab/netns.sh node scripts/lab/scenarios.mjs` / `load.mjs` — P14 private loopback lab (heavy; pueue; no public network).

## Child DOX Index

- `bench/AGENTS.md` — P01 benchmark and local-node check scripts.
- `lab/AGENTS.md` — P14 isolated network namespace lab, cluster/scenario/load harnesses.
- `restore/AGENTS.md` — P09 archive verify/restore/status CLI.
- `release/AGENTS.md` — P16 clean build, checksum, manifest, SBOM, verification and gate scripts.

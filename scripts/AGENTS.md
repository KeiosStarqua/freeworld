# scripts/

## Purpose

Build, compile, serve, publish, and local-node automation for FreeWorld.

## Ownership

- `compile.sh` — builds browser and contract WASM targets with cargo, copies to `bin/`, verifies contract exports, regenerates `bin/key` with `fdev`.
- `build.mjs` — bundles `src/main.js` with esbuild into `dist/` and the standalone `FreeWorld.html`.
- `serve.mjs` — local HTTP server (`npm start`).
- `atlas.mjs`, `host-map.mjs`, `example.mjs` — atlas and map hosting/creation helpers.
- `node.sh`, `publish.sh`, `publish-state.sh`, `test-node.sh` — local/network Freenet node lifecycle and integration test driver.
- `install-tools-linux.sh` — downloads and SHA-256-verifies pinned Freenet 1.0.0 tools into `.tools/`.
- `publish.sh --network` requires explicit approval; before publishing `.` it verifies `release-manifest.json`/artifact digests and `SHA256SUMS` (if present).
- `bench/` — P01 benchmark orchestrator and bounded local-node integration wrapper (`bench/AGENTS.md`).
- `lab/` — P14 isolated private multi-node lab (`scripts/lab/AGENTS.md`): netns runner, cluster scenario, partition and load harnesses.
- `restore/` — P09 archive verify/restore/status CLI over the Node snapshot mirror (`restore/AGENTS.md`).
- `release/` — P16 offline release engineering (`release/AGENTS.md`): clean JS builds, checksums, deterministic manifest, SBOM, verification and gate driver.

## Local Contracts

- Scripts assume the repo root as working directory and use `.tools/` on `PATH`.
- `build.mjs` requires valid `bin/key`, `bin/atlas`, `bin/engine.wasm`; it writes generated files (`dist/*`, `FreeWorld.html`).
- `publish.sh --network` deliberately targets a network node on port 7509 and makes the site/atlas publicly discoverable; do not run it unless publication is intended and explicitly approved.
- Local play uses `FW_PORT` (default 7510) and must never reuse 7509.
- Release scripts are offline-only: they never publish, call network, or invoke cargo/rustc; `gate-all.sh` exits non-zero for NO-GO.

## Work Guidance

- Keep scripts POSIX/bash plus Node 24 ESM; no extra dependencies beyond `package.json`.
- Heavy/long commands (compile, node publish, full test runs) must run through `hc`/pueue per global rules, with timeouts and logs.
- Update `README.md` and `VERIFICATION.md` when commands or published behavior change.

## Verification

- `npm run build` — bundle step.
- `bash scripts/test-node.sh` — local node integration test (requires `freenet`/`fdev` in `.tools/` or PATH).
- `node scripts/bench/p01.mjs --out evidence/P01` — P01 benchmark harness (heavy; pueue).
- `bash scripts/bench/node-integration.sh` — bounded local node integration wrapper.
- `bash scripts/release/build-clean.sh`, `bash scripts/release/verify-release.sh`, `bash scripts/release/gate-all.sh` — P16 offline release checks (builds via pueue; gate expected NO-GO).
- `scripts/lab/netns.sh node scripts/lab/scenarios.mjs` / `load.mjs` — P14 private loopback lab (heavy; pueue; no public network).

## Child DOX Index

- `bench/AGENTS.md` — P01 benchmark and local-node check scripts.
- `lab/AGENTS.md` — P14 isolated network namespace lab, cluster/scenario/load harnesses.
- `restore/AGENTS.md` — P09 archive verify/restore/status CLI.
- `release/AGENTS.md` — P16 clean build, checksum, manifest, SBOM, verification and gate scripts.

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

## Local Contracts

- Scripts assume the repo root as working directory and use `.tools/` on `PATH`.
- `build.mjs` requires valid `bin/key`, `bin/atlas`, `bin/engine.wasm`; it writes generated files (`dist/*`, `FreeWorld.html`).
- `publish.sh --network` deliberately targets a network node on port 7509 and makes the site/atlas publicly discoverable; do not run it unless publication is intended.
- Local play uses `FW_PORT` (default 7510) and must never reuse 7509.

## Work Guidance

- Keep scripts POSIX/bash plus Node 24 ESM; no extra dependencies beyond `package.json`.
- Heavy/long commands (compile, node publish, full test runs) must run through `hc`/pueue per global rules, with timeouts and logs.
- Update `README.md` and `VERIFICATION.md` when commands or published behavior change.

## Verification

- `npm run build` — bundle step.
- `bash scripts/test-node.sh` — local node integration test (requires `freenet`/`fdev` in `.tools/` or PATH).

## Child DOX Index

No child documents.

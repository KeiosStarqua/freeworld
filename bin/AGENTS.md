# bin/

## Purpose

Compiled and generated Freenet artifacts used by the client build and publication.

## Ownership

- `engine.wasm` — browser WASM build of the rules engine (no contract feature).
- `contract.wasm` — Freenet contract build (contract feature), exports validate/update/summarize/delta.
- `atlas` — atlas domain bytes; defines the world/trust domain.
- `key` — contract key derived by `fdev` from `contract.wasm` + `atlas`.
- `genesis.json` — initial contract state.

## Local Contracts

- Treat as generated outputs: regenerate with `bash scripts/compile.sh` after changing `rules/`; only edit `atlas` intentionally (changing it creates a new game domain).
- Do not hand-edit `key`, `engine.wasm`, or `contract.wasm`.
- These files are served/bundled into `dist/` and `FreeWorld.html`; stale artifacts break the client/contract consistency.

## Work Guidance

- When gameplay changes touch the engine, run `bash scripts/compile.sh` then `npm run build`, and update `SHA256SUMS` if shipping a release.
- `atlas` changes require a fresh publication and should be called out in README/ARCHITECTURE.

## Verification

- Node test suite (`npm test`) verifies the shipped `bin/engine.wasm`.
- `scripts/compile.sh` asserts the contract exports exist.

## Child DOX Index

No child documents.

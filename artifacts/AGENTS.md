# artifacts/

## Purpose

Generated/generated-or-historical outputs used by the client build, publication and release verification. Not source of truth; regenerate through the owning script.

## Ownership

- `wasm/engine.wasm` — browser WASM build of the legacy rules engine (no contract feature).
- `wasm/contract.wasm` — legacy Freenet contract build (contract feature), exports validate/update/summarize/delta.
- `wasm/worldchat.wasm` — separate World-channel contract (`contracts/world-chat/`).
- `wasm/worldgen.wasm` — World Storage v1 deterministic generator (`crates/worldgen/`, JSON ABI `reserve`/`run`/`size`).
- `wasm/world-storage-{head,epoch,terrain,entities,manifest}.wasm` — five World Storage v1 Freenet contract ABIs (`contracts/world-storage/`, feature-gated).
- `genesis/atlas` — atlas domain bytes; `genesis/genesis.json` — initial legacy contract state; `genesis/worldchat.params`, `genesis/worldchat.genesis.json` — World-channel signing context and empty genesis ring.
- `keys/key` — public legacy contract ID derived by `fdev` from `wasm/contract.wasm` + `genesis/atlas` (not a secret key); `keys/worldchat.id` — World-channel instance ID baked into the bundle as `FW_CHAT_KEY`.
- `web/index.html`, `web/world.css`, `web/world.js`, `web/FreeWorld.html` — built web client outputs (`scripts/build/build.ts`).
- `web-vite/index.html`, `web-vite/world.css`, `web-vite/world.js`, `web-vite/FreeWorld.html` — parallel Vite React/TS shell build outputs (`scripts/build/build-vite.ts`); not published/release-manifested until cutover.
- `manifests/release-manifest.json` — generated release manifest (`scripts/release/manifest.ts`).
- `release/` — gitignored local output for packaged release archives (not committed; excluded from checksums).

## Local Contracts

- Treat as generated outputs: regenerate with `bash scripts/build/compile.sh` / `bash scripts/build/compile-chat.sh` / `npm run build`; World Storage outputs with `bash scripts/build/compile-worldgen.sh` / `bash scripts/build/compile-world-storage.sh`; only edit `genesis/atlas` intentionally (changing it creates a new game domain). Regenerate `web-vite/` only with `npm run build:vite` (same inputs/constants; deterministic).
- Do not hand-edit `keys/key`, `wasm/*.wasm`, `genesis/worldchat.*` or `keys/worldchat.id`; compile scripts never overwrite the other contract's artifacts.
- These files are bundled/served from `artifacts/web/`; stale artifacts break client/contract consistency.
- Preserved v1 WASM digests must remain unchanged until a reviewed rebuild/migration: contract `afa0034f…`, engine `a35ccf8c…`, worldchat `b0666122…`.

## Work Guidance

- When gameplay changes touch the engine, run `bash scripts/build/compile.sh` then `npm run build`, and update `SHA256SUMS`/manifest if shipping a release.
- `genesis/atlas` changes require a fresh publication and should be called out in README/ARCHITECTURE.

## Verification

- Node test suite (`npm test`) verifies the shipped `artifacts/wasm/engine.wasm`.
- `scripts/build/compile.sh` / `scripts/build/compile-chat.sh` assert contract exports exist; `fdev verify-merge --wasm artifacts/wasm/worldchat.wasm --params artifacts/genesis/worldchat.params ...` checks merge laws.
- `bash scripts/release/verify-release.sh` verifies manifest digests, atlas bytes and contract ID.

## Child DOX Index

No child documents.

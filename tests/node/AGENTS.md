# tests/node/

## Purpose

Live isolated-node integration scripts that exercise World Storage v1 contracts over a real local Freenet node (not part of `node --test`).

## Ownership

- `world-storage-node.ts` — signed terrain/entity edit + write/reload path driven by `scripts/freenet/test-world-storage-node.sh` with `FW_PORT` pointing at an isolated node; deterministic test-only identity as owner and sole writer.
- `gameplay-browser.ts` — two-browser shared-world E2E driven by `scripts/freenet/test-gameplay-browser.sh` (`FW_URL_A`/`FW_URL_B`/`FW_PORT`): checks the real per-region presence contract has both authors, Map travelers appear, and a signed Name action converges.
- `gameplay-loop.ts` — offline automated WASM loop soak (resource scan/gather/craft/build/farm/chest/eat/rest/quests) writing `verification/evidence/gameplay-v1/loop-soak.json`; run with `node tests/node/gameplay-loop.ts`.

## Local Contracts

- Never target 7509/7510 or public network; use synthetic fixture identities and disposable node data only.
- Missing contracts are verified not-found; real node PUT/UPDATE validates contracts through the compiled terrain/entities WASM.

## Verification

- `bash scripts/freenet/test-world-storage-node.sh` — requires `freenet` in `.tools/` or PATH and built `artifacts/wasm/world-storage-{terrain,entities}.wasm` + `worldgen.wasm` (run via pueue for the node process).
- `bash scripts/freenet/test-gameplay-browser.sh` — requires `freenet`, `fdev`, built `artifacts/web` and `artifacts/wasm/world-presence.wasm` (Playwright Chromium; run via pueue; cleans up node/browser).
- `node tests/node/gameplay-loop.ts` — deterministic WASM loop soak, no node needed.

## Child DOX Index

No child documents.

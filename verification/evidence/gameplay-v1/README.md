# Gameplay-v1 full integration evidence (2026-12-30)

Sanitized local evidence for the remaining survival-MMO integration closure:
real per-region presence contracts, signed terrain/entity edit+write path,
two-browser shared-world E2E, automated loop soak, and 100-client load.

## Environment

- Linux x86_64, Node v22.23.4, Playwright Chromium (SwiftShader), local `freenet local`/`fdev` from PATH.
- Disposable node dirs under `/tmp`, synthetic test identities only; no public network or secrets stored.
- Artifact `artifacts/wasm/world-presence.wasm` sha256 `68e1ae74389b622c3ccb3cb656c7cc09ed92dd7a545606cd02ec93995a195e72`.

## Files and results

- `presence-node.txt` — `bash scripts/freenet/test-presence-node.sh` (isolated node port 17614): PUT creates region contract; subscriber baseline suppresses persisted sample; newer sample delivered and overrides; second region independent; second author delivered; contract state holds both authors. PASS.
- `world-storage-node.txt` — `bash scripts/freenet/test-world-storage-node.sh` (port 17615): deterministic identity in real writers allowlist; signed terrain edit PUT + verified remote read; revision+1 UPDATE wins; entity place PUT + verified read; revision+1 removal hides entity; unauthorized signer rejected before mutation; fresh connection/NodePatchReader/WorldStreamer sees verified override and removal. PASS.
- `two-browser-e2e.txt` — `bash scripts/freenet/test-gameplay-browser.sh` (port 17616): two published website instances on one isolated node give each browser context its own vault identity; the real per-region presence contract holds 2 authors (2 events); both browsers see the other traveler in the Map panel; a signed Name action converges across browsers. PASS. (The wrapper's trailing `${PIPESTATUS[0]}` line printed under pueue's `sh -c`; the Node test itself passed all three OK lines.)
- `loop-soak.json` — `node tests/node/gameplay-loop.ts`: real browser rules engine WASM, canonical resource scan (wood/stone/fiber/crystal + nearest fiber exploration), gather/craft/build/farm/chest/eat/rest/quest loop. **385 accepted actions**, 9 optional expected rejections (1 weight cap, 4 quest inactive, 4 quest prerequisite), 144 resource tiles touched, 3 buildings (`tent`/`farm`/`chest`) with container, `welcome_to_the_frontier` completed; elapsed 10.8 s, action p50 16.0 ms / p95 34.7 ms. No Rust/WASM wrapper errors.
- `load-clients.txt` / `load-clients.json` — `bash scripts/lab/netns.sh node scripts/art/network.ts --clients` (3 isolated peers, 2→100 real WebSocket clients): all stages converged to equal roots with 0 errors and restart digest restored; 100-client stage: 100 sessions, 41,400 bytes, update p95 ~955 ms, 34.0 s; 64-client p95 ~404 ms. Copy of the existing network harness run against epoch-2 artifacts; original `strata-v1/clients.json` left unchanged.

## Commands

```bash
cargo test --offline -p freeworld-world-game -p freeworld-worldgen -p freeworld-world-protocol -p freeworld-presence # via pueue
node --test --test-concurrency=1 $(find tests -name '*.test.ts' | sort)  # 375 pass
pnpm test:e2e                                                              # 12 pass
bash scripts/release/build-clean.sh                                        # determinism PASS
node scripts/release/manifest.ts && bash scripts/release/update-checksums.sh && bash scripts/release/verify-release.sh
node tests/node/gameplay-loop.ts
bash scripts/freenet/test-presence-node.sh
bash scripts/freenet/test-world-storage-node.sh
bash scripts/freenet/test-gameplay-browser.sh
bash scripts/lab/netns.sh node scripts/art/network.ts --clients
```

## Honest scope

- Public terrain/entity writes on the default shared world remain disabled by the
  protocol's fixed-allowlist policy (synthetic default owner cannot sign); editor
  writes require a real writer allowlist/identity and are verified on an isolated
  node. Presence is UI-only and never enters durable roots; load evidence is
  loopback isolated-node, not WAN/multi-host. Human feel review is not automated.

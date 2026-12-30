# Strata World v1 release report

**Date:** 2026-12-29
**Branch:** `feat/strata-world-v1` on top of `main` `55148aa12edca7bceb47d5493034c1288034f552`
(includes reported baseline `e3e5cd7`; verified with `git merge-base --is-ancestor`).
**Spec:** `FreeWorld-Strata-World-Implementation-Spec-v1.md` (supplied input,
kept at repo root).
**Scope delivered:** original Strata Surface renderer, deterministic JSON shape
catalog and compiler, contour/water/cover terrain, inlined mesh/generator
workers, entity reconciliation, traveler crowd tiers, local lighting presets,
Graphics settings in the app, isolated gallery/tooling, unit/browser/network
evidence. Original remains the default and legacy fallback; true geometric
terraces are preview-only.

World protocol / generator / profile: unchanged — World Storage v1,
`fw-geography-1` (`worldgen.wasm` `dba96d7b09dfba9f5aca168b13fd2c943104ebf10fd96e943fb7796b26fb2c86`),
default open world (`worldId 9bce1b77…`, domain
`freeworld/v1/ws1-9bce1b77a739275f-e1`, key
`9b9Sq3qCbwr5DWDkpaKDgrM8wojCVbHJSTPYa4CcKhka`), epoch 1.

Catalog hash: `strata-v1`, fingerprint `8e39392e` (`catalog.json` 31,051
bytes, gzip 4,420 bytes, schema `freeworld/shape-grammar/1`, MIT).

## Contract artifacts unchanged?

Yes. `artifacts.sha256` records the baseline hashes and the build outputs.
All contract/generator WASMs match `main`:

| Artifact | SHA-256 |
| --- | --- |
| `contract.wasm` | `afa0034f91836b427f554ad6f960376caf883c24a2059ea32e356c4c6e2e9df2` |
| `engine.wasm` | `a35ccf8c85ae1de9e768a8a5391d615f504b42a7a03bcfb6ab29cf23970801a2` |
| `worldgen.wasm` | `dba96d7b09dfba9f5aca168b13fd2c943104ebf10fd96e943fb7796b26fb2c86` |
| `world-storage-engine.wasm` | `280f5ab5e16dadc3783090a66e8a0bb610b2c51c09b3df1b47eb9f43d497bf21` |
| `world-storage-game.wasm` | `67df69a744b59e0f6a7ca7afe5241846631c97c6be4f5fcfa1c9b04e767596eb` |
| `worldchat.wasm` | `b066612253aac04eaaf732a55d160b1b8537be28ef5d993612b9c237fbe63e51` |
| `identity-vault*.wasm` | unchanged (`c4803cdd…`, `1640789f…`) |

Other `world-storage-{head,epoch,terrain,entities,manifest}.wasm` hashes are
listed in `artifacts.sha256` and unchanged from `main`.

## Browser artifacts

Built with `pnpm build` (Vite + inlined worker/esbuild defines), regenerated
with `node scripts/release/manifest.ts` then
`bash scripts/release/update-checksums.sh`; `bash scripts/release/verify-release.sh`
reported `RELEASE VERIFY: PASS` (manifest sha256
`46ebcd7bec5d8b78bbf96167eb4fbd2fbb2be49cc74358d6905520d35397d5fc`) and
`bash scripts/release/build-clean.sh` printed `CLEAN BUILD DETERMINISM: PASS`
(two clean builds byte-identical and match repo artifacts). Hashes:
`artifacts.sha256` — `artifacts/web/FreeWorld.html` `5037e8a9…`,
`artifacts/web/index.html` `dcbdb9cf…`, `artifacts/web/world.css`
`f3412f1d…`, `artifacts/web/world.js` `1db40962deb8976ae34e070790aeb4fd10cc7fee55de41d8d28b7dc3f211bd8a`
(4,042,085 bytes).

## Commands actually run

All via `hc`/`pueue` on Node v24.22.2, pnpm 12.9.0, Linux x86-64,
Chromium 161.0.8219.4, SwiftShader (software Vulkan):

```bash
pnpm typecheck                                  # PASS
pnpm check:arch                                 # 0 errors, 19 pre-existing warnings
pnpm art:validate                               # PASS, catalog 8e39392e
node --test tests/render/*.test.ts tests/world-storage/*.test.ts tests/runtime/*.test.ts tests/ui/*.test.ts tests/rules.test.ts
                                                # 101 pass / 0 fail (checks.txt)
pnpm art:fixtures                               # regenerated gallery.json + jpgs
pnpm test:all                                   # 277 pass / 0 fail (full-tests.txt)
pnpm build                                      # PASS
pnpm test:e2e                                   # 11 pass (e2e.txt)
node scripts/art/browser.ts                     # PASS (browser.txt, solo.json, touch.json)
bash scripts/lab/netns.sh node scripts/art/network.ts            # PASS (network.json)
bash scripts/lab/netns.sh node scripts/art/network.ts --clients  # PASS (clients.json)
node scripts/release/manifest.ts && bash scripts/release/update-checksums.sh
bash scripts/release/verify-release.sh
bash scripts/release/build-clean.sh
```

The earlier baseline run before edits (`pnpm typecheck && pnpm test &&
pnpm test:world-storage && bash scripts/release/verify-release.sh`) passed on
`55148aa`; it is recorded in the session log (not in this folder).

## Acceptance matrix (PASS / FAIL / BLOCKED / NOT RUN)

| ID | Result | Evidence / notes |
| --- | --- | --- |
| P00 baseline | PASS | `main 55148aa` contains `e3e5cd7`; dirty tree only the supplied spec; no active publish; ADR 0013 recorded. |
| GEO-01 | PASS | `strata-terrain.test.ts` floor ownership; existing `stream-renderer.test.ts` negative chunk tests. |
| GEO-02 | PASS | `tests/world-storage/generator.test.ts` golden vectors unchanged; WASM hashes unchanged. |
| GEO-03 | PASS | 10,000 positions on canonical triangles vs `surfaceAt`, exact eighth vertices (`strata-terrain.test.ts`). |
| GEO-04 | PASS | Edited east/south/diagonal halo seams across LOD pairs, tolerance 1e-5 (`strata-terrain.test.ts`). |
| GEO-05 | PASS | Clipping/steep spans/exact band heights, no NaN/zero-area; triangle coverage matches canonical surface. |
| GEO-06 | PASS | LOD0↔1↔2 adjacency over planar/edit boundaries; borders always full resolution. Visual gap check via fixtures. |
| GEO-07 | PASS | Water clipped under hills, dry sentinel preserved, 81 shoreline corner combinations, negative chunk edges. |
| GEO-08 | PASS | Cover deterministic/bounded/absent on water/lots; land-only pick; reversible `maskCover`; anchor surfaces unit-tested + browser visuals. |
| GEO-09 | PASS (preview only, explicitly experimental) | `previewTerraces` flips negatives, freezes borders/wet vertices, never mutates input; gallery `terraces.jpg`. No canonical profile, movement, water-integration or migration claim; not selectable in game. |
| ART-01 | PASS | Every baked face finite/outward, mirrors correct winding, bevels capped (`strata-art.test.ts`). |
| ART-02 | PASS | Hash golden vectors, UTF-8 length framing, key-order-independent catalog fingerprint, stable expansion `104141183` for oak LOD0. |
| ART-03 | PASS | Malformed/cyclic/oversized recipes rejected including unused branches. |
| ART-04 | PASS | `scripts/art/validate.ts` checks all Rust generator templates + construction kinds map; `strata-art.test.ts`; unknown style falls back; neutral marker. |
| ART-05 | PASS | Three variants for primary trees; curated variants for huts/styles; footprint and anchors enforced; deterministic tint. |
| ART-06 | PASS | Shared pooled geometries retained by owners; design differences produce distinct building geometry; eviction releases only unused. |
| STR-01 | PASS | Stale worker result / generation switch discarded; clear during job cannot resurrect (`strata-stream.test.ts`). |
| STR-02 | PASS | Missing worker falls back to canonical buffers; queue coalesces; status reports generated/provisional/error, not verified-empty. |
| STR-03 | PASS | Verified `Gather` removes only its instance bucket; building slot masks cover; rollback restores; terrain untouched. |
| STR-04 | PASS (partial scope) | 10 local style/quality switches preserve position and make 0 additional chunk requests; forced WebGL context loss/restore works in Chromium; unit disposal. Ten world/realm switches and 15-min soak are **NOT RUN** (see performance). |
| ACT-01 | PASS | Malformed/duplicate/out-of-bounds/oversized presence rejected; 15 s expiry; realm filtering; 2048-tracked bound. |
| ACT-02 | PASS (render only) | 100 synthetic actors in 6 bounded batches; 16 near, 84 medium, 8 labels, 16 shadows; stable ID ordering; LOD hysteresis; plaza fixture 100 visible. Network presence is a separate gate. |
| COMP-01 | PASS | Same handcrafted signed action replay under Original/Strata/LODs keeps exact canonical root/events; style switch preserves position and selections in browser. |
| COMP-02 | PASS | Frozen legacy v1 fixture 56/56 checksums via `verify-release.sh`; legacy renderer path untouched; full suite includes legacy/Original tests. |
| COMP-03 | PASS / PARTIAL | Standalone `FreeWorld.html` verified from `file://` at desktop and touch sizes with workers inlined and main-thread fallback; split build built and e2e served. **Freenet-hosted real browser visit after deploy is not run in this evidence set** (served bundle SHA/sandbox page verified separately; no live-node browser session to avoid binding a throwaway vault identity on the shared node). |
| Art gallery | PASS (fixtures) | 13 cases in `gallery.json`: meadow, coast/beach, cliff, forest, river bridge, snowy ridge, desert, settlement/town, workshop, plaza 1→100, Original comparison, far LOD2, terrace preview. Agent visual spot-check done on key images; **human owner visual sign-off is pending before changing the default**. |

Spec §11.2 browser matrix: solo boot, keyboard movement across HUD, Profile,
Map, Pack, chat, no IndexedDB, Graphics style/lighting/detail/reset (e2e 11);
standalone desktop/touch, 10 style/quality switches, WebGL loss/restore,
reduced-motion touch (browser.ts). Negative-coordinate walking across 10+
borders, portal realm round-trip and cross-browser live-node browser flows are
**NOT RUN** in this evidence set (partially covered by unit negative coord tests
and existing suites).

## Visual fixtures

`verification/evidence/strata-v1/*.jpg` + `gallery.json`: generated by the
actual engine through `scripts/art/preview.ts --fixtures` at seed
`d56b7daf01ec5e1b588878362a2cc47c` (or the alternate seed shown for `river`),
800×500, SwiftShader, catalog `8e39392e`. Synthetic patches stress cliffs,
settlement, workshop buildings and river bridge; they are preview-only and
never written to world state. Files are small JPEGs (~200 KB total).

## Performance (engineering smoke only — not a hardware qualification)

Environment: AMD Ryzen 5 5500U, 32 GB RAM, Chromium 161.0.8219.4, **software
SwiftShader**, 800×500 1 DPR, no hardware GPU. Full spec protocol (30 s warmup
+ 3×120 s × 6 actor counts, 15-min soak, p95 desktop 45 FPS / mobile 30 FPS)
was **NOT RUN** — it requires a representative hardware GPU and is explicitly
labelled unmeasured.

- Gallery plaza smoke (1.4 s samples): 1/8/16/32/64/100 actors → 4.8k/6.4k/
  8.3k/12.0k/29.0k/43.0k triangles, 4–18 draw calls, p95 66.7/50/100/83.3/
  116.6/116.7 ms under SwiftShader. Medium/far tiers and label cap engage at
  ≥64 actors.
- Standalone 25 chunks Strata at 960×540: 25 loaded, 0 failed, 0 stale loads,
  25 worker mesh jobs, `calls 177`, `triangles 442,148` peak reported,
  `bufferBytes 4,436,632` (~4.2 MiB tracked geometry buffers), ~298 material
  instances (per-chunk materials, not shared) — see `solo.json`; touch
  fallback at 390×800: 145 calls / 373,250 triangles, 0 workers (forced
  `Worker=undefined`) and no errors.
- No memory-growth soak, worker CPU p95, main-thread upload p95 over 120 s,
  or physical mobile measurement was collected. Draw calls and triangle
  counts are smoke observations, not a budget pass.

## Real Freenet network gate

`scripts/lab/netns.sh node scripts/art/network.ts [--clients]`: 3 disposable
Freenet 1.0.0 nodes (gateway A + peers B, C) in one isolated user+network
namespace, loopback only, no public bootstrap, default-world game contract
published with a disposable contract state (empty log), all test identities
generated in-memory. Results (`network.json`, `clients.json`):

- Stages 2, 8, 16, 32, 64, 100 identities (Node WebSocket clients using real
  pinned SDK signatures/contracts/WASM rules): each stage accepted signed
  `Name`+`Here` batches, all 3 nodes returned the same replayed event-root
  digest, presence sample count matched stage count.
- `--clients` holds 100 concurrent `openTransport` WebSocket sessions
  (clients distributed over nodes A/B/C) subscribed to the game contract;
  stage notifications reached all 100 and per-stage errors were 0; replay
  roots matched; base chunk digest identical across clients; per-batch update
  ack p95 4.6 ms (2 clients) → 1001 ms (100 clients); stage 100 total
  ~34.2 s. `clients.json` records `errors: 1` overall — one transport error
  counter during the node-C restart step (after stages), where the restored
  digest still matched (`restartDigest: true`).
- `restartNodeFromDisk('C')` then `GET` returned the same digest
  (`restartDigest: true`); topology reconnected after restart.
- Honest limits: this is **Node clients on one host/namespace**, not 100
  browsers, not WAN/multi-host, no live terrain shard editing action exists in
  the UI to exercise a terrain-edit gate (that gate is BLOCKED by missing UI
  write path per `docs/architecture/world-storage.md`), and no sustained
  saturation/rate-limit tuning was performed. 100-browser visual concurrency
  and WAN convergence remain unproven; no public network load was run.

## Known limitations / remaining risks

1. **True geometric terraces**: this 2026-12-29 release kept them preview-only.
   Update 2026-12-31 (ADR 0016): an experimental canonical `strata-terrace-1`
   **solo test world** now exists with Rust/WASM parity, movement/water/action
   tests and a Settings entry/leave control, using separate cfg-built WASM
   artifacts and the `wst-` domain; shared worlds and default artifacts remain
   untouched. No network terrace contract or migration exists.
2. **Human visual review**: owner sign-off is required before making Strata
   the default. Current release keeps Original default and Strata opt-in.
3. **Performance qualification**: only SwiftShader smoke fixtures; no real-GPU
   45 FPS / 30 FPS p95 verification, no 15-min memory/worker soak, no physical
   mobile test. The medium/high tiers use per-chunk materials/geometry in some
   places (298 material instances across 25 chunks reported), leaving batching
   headroom if needed after real measurements.
4. **Network**: isolated 3-node/100-Node-client convergence and restart only;
   no 100-browser or WAN evidence; presence remains embedded in the existing
   game log (unchanged design); terrain editing UI path still pending.
5. **Freenet-hosted browser smoke** after this deploy is not run in this
   evidence set; served page/bundle hash is verified from the live node.
6. **GEO-03 vs canonical gameplay sampler**: `sampleHeightAt` remains the
   exported NW-vertex floor query (preserved baseline semantics); visual
   anchors use the SW–NE triangle surface (`surfaceAt`). The existing
   discrepancy is documented in ADR 0013 and not silently changed.
7. Optional §15 extensions (volumetric voxel/caves, user-authored grammar
   packs, WebGPU/weather/impostors) are not implemented and out of scope.
8. Cross-browser (Firefox/Safari) support was not tested; only Chromium was
   available. Mobile was tested at a touch viewport with Software WebGL, not a
   physical device.

## Deployment (2026-12-29)

`FW_PORT=7509 bash scripts/freenet/publish.sh --network` republished website
`8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR` (version `1798557017`, after
adding the Settings style-picker cards), atlas
`4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World chat contract
`GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt` — all unchanged identifiers and
unchanged contract WASMs. Live node verification: outer gateway page `200`;
sandbox page `200` (23,374 bytes) with `src="./world.js"`; served `world.js`
sha256 `1382e3840955ec538511e515ccbe344bae52decab20a8faa3121a759aefc6a27`
(4,068,362 bytes) byte-identical to `artifacts/web/world.js`; served bundle
contains `Strata Surface` and the style-picker copy. Live hosted-browser visit
was not performed (no throwaway vault identity bound on the shared node);
standalone/split browser checks above cover the app bundle.

## Decision

- **GO** for deploying this visual-only opt-in **Strata Surface** release on
  existing shared-world/contract identities, with **Original default** and
  instant style rollback, under the repository's standing Keios auto-deploy
  rule after these checks; **deployed 2026-12-29** (see Deployment above).
- **NO-GO / HOLD** for making Strata the default renderer until human visual
  review signs off.
- **NO-GO / OUT OF SCOPE** for true geometric terraces in existing worlds
  (requires a new versioned canonical profile and migration; experimental
  preview only).
- **BLOCKED / NOT RUN** gates listed above (full hardware performance
  protocol, hosted browser smoke, WAN/100-browser real network, terrain-edit
  UI synchronization).

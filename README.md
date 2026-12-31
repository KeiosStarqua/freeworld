# FreeWorld • The Archipelago

A playable open-world building game for small communities. The browser draws the islands in Three.js. The same Rust rules run in a browser WebAssembly module and a Freenet contract. All game art is original procedural geometry. No paid services, account, external asset host or gameplay server required.

Published website identifier: `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR` (serves the World Storage v1 default bundle; legacy v1 atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3` remains reachable as the unmaintained fallback).

## World Storage v1 (default)

The browser client now uses **World Storage Protocol v1** by default: every traveler shares one fixed default **open** world (the same terrain and the same `world-storage-game` contract, `freeworld/v1/ws1-<world>-e<epoch>`, with an Open trust profile and open signed game log), generated on demand as 32×32 chunks from its 128-bit seed and streamed around the player; your traveler identity only signs your actions. The world remains multi-universe (worlds and realms via portals). Per-identity private-world derivation (`deriveWorldForIdentity`) is kept but disabled behind `IDENTITY_WORLDS_ENABLED = false` for a later publisher decision. The old fixed 145×145 atlas is still reachable from the start chooser via **Use legacy v1 atlas (unmaintained)**; it is kept only for existing worlds and is no longer maintained. World Storage v1 gameplay queries the canonical `fw-geography-1` terrain and bounds through the rules engine (`tile`/`resources`); a deterministic surface stone/crystal layer supplies starter tools and exploration resources (ADR 0014). Changing those rules changes the game contract code hash and creates a new contract key, so old game state is never silently reinterpreted.

### Map style: Original and Strata Surface

**Settings → Graphics → Map style** switches this device between **Original**
(default) and **Strata Surface**, an original look built from the same shared
world data: contour-shaded terrain with geological bands, clipped rivers and
shores with depth foam, faceted procedural trees, rocks, buildings, resources,
sites and wildlife, a small regional palette per biome, and travelers in three
detail tiers. **Local lighting** (Day/Dawn/Dusk/Night), **Detail** (Auto or manual
quality) and **Reset map graphics** live beside it. The Terrain row shows
pending chunks, locally generated (unconfirmed) terrain, sync errors or a
paused WebGL context instead of a fake loaded state.

- Everything is **local and cosmetic**: the same chunks, generator, signed
  actions, saves and Freenet contracts; switching style or detail never moves
  the traveler, changes a target or reloads chunks from the network. Gameplay
  height queries stay canonical; Strata interpolates the same visible
  triangles only for placing visuals.
- Terrain meshes and chunk generation can run in inlined Web Workers with a
  main-thread fallback; the single-file and split builds bundle everything
  with no remote assets.
- **True geometric terraces are an experimental solo test world.** **Settings →
  Graphics → Experimental terraced test world** enters the canonical
  `strata-terrace-1` profile (0.5-tile quantized dry heights, water preserved,
  Rust/WASM generator+rules parity, separate `wst-` domain, no shared-world or
  migration impact; ADR 0016). Leave returns to the default solo world. The
  gallery preview (`strata-terrace-1`) remains a visual-only reference.
- Performance numbers measured under software SwiftShader are smoke evidence
  only; full hardware/mobile qualification, human visual review before changing
  the default, and 100 simultaneous browser clients are not claimed. See
  `docs/architecture/strata-art-engine.md`,
  `docs/art/authoring.md`, `docs/runbooks/strata-release.md` and
  `verification/evidence/strata-v1/README.md`.

## Play in one minute

Open **artifacts/web/FreeWorld.html** in a recent desktop browser. The single file includes the art, JavaScript and game rules. If file URLs are restricted, run `pnpm start` with Node 24 and open [the local game](http://127.0.0.1:8080/). This is solo mode. Use WebGL 2, WebAssembly and Web Crypto with Ed25519 support. The renderer was tested in Chromium.

1. Press **E** to harvest the pine ahead. Select a gray rock, walk close and press **E**. Press **2** and craft planks.
2. Click a clear tile. Press **3** and build a hut. **6** shows your home flag and lets you recall. A map click walks toward a coordinate.
3. Harvest flax and trees for seeds. Place a farm or grove and use **E** to water it until ready. Harvest grain or wood. A nearby mill improves yield.
4. Gather crystals to build a portal. Select its destination at the bottom of Build. Stand near it and use **E**. **Worlds → Return to Haven** always gets you back.
5. Try **Worlds → Workshop**. Set a world seed, yields, crop care and land policy, or design a placeable item and craft it. **Market** lets players post barter offers or named delivery quests.

Solo opens with an automatic notice explaining how to play multiplayer locally: run `bash scripts/freenet/play-freenet.sh`, then open the URL it prints in two browser profiles. Dismiss the notice by clicking it.

For a populated starting area, merge **examples/Reed-Landing.json** from **Worlds → Merge map** on a fresh solo save. It includes a hall, nation, open land, mill, harvest-ready field owned by the builder, cottage, tent, a portal at (−2, 7), a recipe and a quest. The sample builder is a disposable identity. Merging is additive and can change the result of conflicting actions. Export your current map before experimenting.

## Release candidate status (0.2.0-proposed)

This tree is a **release candidate only: NO-GO for local, pilot, canary and broad**
(`verification/reports/release/DECISION.md`). No public website/atlas is published by this archive.
The built solo client in `artifacts/web/` and `artifacts/web/FreeWorld.html` has been rebuilt offline from the
current source and its release identity is pinned in `artifacts/manifests/release-manifest.json` /
`SHA256SUMS`; `tests/fixtures/legacy/v1/` stays immutable. The Rust v2 modules (P06–P11)
and `contracts/world/src/presence.rs` are wired in source but not compiled here (no permitted Rust
toolchain), so `artifacts/wasm/*.wasm` remain the preserved v1 baseline artifacts and browser/live
node/WAN/independent security evidence is still BLOCKED or UNTESTED.

- Operator, rollback, canary/WAN ticket, migration, Vietnamese player guide and consent
  runbooks: `docs/runbooks/` (start with `docs/runbooks/operator.md`).
- Release notes, known limitations and tier decisions: `verification/reports/release/`.
- Evidence and gate results: `verification/evidence/P16/`, `tools/verification/gate.py`, `scripts/release/`.
- Offline verify/gate: `bash scripts/release/verify-release.sh` and
  `bash scripts/release/gate-all.sh || true` (expected NO-GO). Never run
  `scripts/freenet/publish.sh --network` without explicit human approval.

| Action | Control |
| --- | --- |
| Walk, sprint, jump | WASD, Shift, Space |
| Turn, orbit, zoom | Left/right arrows, drag, scroll |
| Select, approach, interact | Tap or click, then E or the action button |
| Open menus | 1 Pack, 2 Craft, 3 Build, 4 Village, 5 Market, 6 Map, 7 Worlds, 8 Journal |
| Help and zoom buttons | ? |
| Close | Esc or × |
| Touch | Left stick, tap a tile, drag to orbit, tap the action button |

### Save the right file

- **Pack → Save or restore traveler** creates an encrypted private identity file. Use a unique long passphrase and keep both safe. On a Freenet website page the traveler identity is also kept in an encrypted identity-vault contract (`contracts/identity-vault*`): the browser creates or reopens it automatically, announces the random `#vault=k.<token>` fragment, and the node's vault-token delegate remembers the token per website so a bare URL reopens the same traveler on that node after reload. Restoring a traveler file updates the vault. The browser uses no IndexedDB: the traveler file is the local backup, and local/solo pages keep only in-memory state for the current page session.
- **Worlds → Export map** saves signed world history. Anyone can read the saved player names, notes, transactions, home markers and player IDs. The file excludes private keys and live presence. Your inventory is reconstructed for your player ID. Moving a solo save to another device requires both files.
- Shared play sends signed actions and coarse positions to the selected Freenet network; other players in the same realm appear as avatars with their names above their heads and as live named markers in **Map**. The last signed position can remain in contract state even after the avatar is hidden. Use a pseudonym. Wait for **Freenet** in the HUD before closing. During disconnection a temporary session can lose unsent actions on reload. Export a map to recover these.
- Solo and hosted sessions are separate. A map import in a shared session explicitly publishes imported actions to that atlas. Map files from another atlas domain are rejected.

### Chat

Press **T** (or Enter with the world focused) or use the speech-bubble button at the bottom left. Beside it, **Community room** opens the shared Freenet room in a new tab. The panel has two tabs. **World** is a public room shared by everyone on the network: it lives in its own Freenet contract (`contracts/world-chat/`), keeps the latest 200 signed messages and is published to your node by `bash scripts/freenet/play-freenet.sh` / `scripts/freenet/publish.sh` when `artifacts/wasm/worldchat.wasm` exists (build them with `bash scripts/build/compile-chat.sh`). **This device** reaches other tabs of the same browser. Messages are limited to 200 characters, throttled to one per second (5 per 10 s), signed with your traveler key and verified before they appear. World messages are public and cannot be deleted, so do not post anything private. If the node is unreachable World says *Not connected*, retries in the background and does not queue messages. In a solo session chat shows *connect to a node to chat with others*. Each line has Mute, Block and Report: mute/block are local preferences and Report creates a local, redacted report you can export from Profile. Chat never enters the map, traveler file or any save; only the last 100 lines stay in memory.

## Run a real local node

Linux x86-64 users can use the optional installer below. It downloads the pinned Freenet 1.0.0 Linux musl release archives from the project's GitHub release, checks their SHA-256 digests and installs the two executables inside this project's .tools directory. It does not need root. If you already have freenet and fdev on PATH, skip the installer.

```bash
bash scripts/setup/install-tools-linux.sh
bash scripts/freenet/play-freenet.sh
```

The launcher uses the supplied compiled files. It starts an isolated **local** node on loopback port 7510, publishes the atlas and a signed web container, then prints **Open** with the actual game URL. Keep the terminal open. Open that address in two browser profiles for two players. Ctrl+C stops the local node. Data lives under ~/.local/share/freeworld-dev. Override FW_NODE_DIR and FW_PORT to use another isolated directory and port. The URL is local to your machine. Keep Freenet's control API on loopback.

The website signing key is generated on your machine by fdev. Back up the relevant file in ~/.config/freenet/website-keys outside the project. It controls website updates, not player identities. No website or player private keys ship in this archive.

## Share on the Freenet network

The package has been tested locally. No public game has been published by the author of this build. A local Freenet node cannot connect unrelated machines. For a shared public pilot, use a network-mode node on each machine. Consult the [official setup](https://freenet.org/quickstart/) and verify the node is connected before publication.

**Publication makes the site and atlas publicly discoverable by key.** Test with throwaway identities first. The following release command deliberately targets a network node at the usual port 7509. Run it only when you intend to publish.

```bash
FW_PORT=7509 bash scripts/freenet/publish.sh --network
```

The publisher prints two identifiers. Give players the **website** address from the final Open line. They open its /v1/contract/web/…/ path on their own local network-mode nodes. The browser communicates with the same node that served the page. The **atlas** ID identifies the data contract and is embedded in the client. Players with the same contract bytes and parameters share an atlas. A different website signing key by itself does not isolate world data.

To bring a local world online, export the local map and private traveler separately. Open the published site, restore the traveler and merge the map. A fresh publication starts from the empty journal or the network's existing atlas. There is no automatic copying of private local data. Availability depends on peers retaining state.

### Keep a replica and a signed backup

Install Node 24 and run `pnpm install --frozen-lockfile` first. Run this on another machine with its own connected Freenet node and the same project release. The subscriber retrieves and verifies the event stream, subscribes, reconciles periodically and writes a JSON backup. It exposes no additional port. For local testing use 7510.

```bash
FW_PORT=7509 pnpm host-map
FW_PORT=7510 pnpm host-map -- --once
```

Set FW_BACKUP to a custom backup filename. Existing compatible history is merged into the local backup. This helper does not write the backup to the network. Use the game's Merge map for an intentional restore. Keeping a process subscribed is useful redundancy, with no guarantee of permanent network storage.

## Build, fork and test

The release includes the compiled client and contract. Rebuilding uses Node 24, pnpm (v12, pinned by `packageManager`), Turborepo, Rust stable with the wasm32-unknown-unknown target, Freenet and fdev. The pinned versions are in Cargo.lock and pnpm-lock.yaml. The installer above supplies the node and fdev on Linux x86-64. On other systems use the official tools and a Bash-compatible environment.

```bash
pnpm install --frozen-lockfile
rustup target add wasm32-unknown-unknown
pnpm compile
pnpm test
cargo test --locked --features contract
pnpm test:node
```

- `pnpm build` runs `turbo run build`, which invokes the `@freeworld/web` build and rebuilds the JavaScript, CSS and HTML from existing artifact files into `artifacts/web/`. `pnpm compile` rebuilds both Rust modules first, checks their contract exports, recalculates the instance key and builds the web client.
- `pnpm test:node` uses an isolated temporary local node on 17510. It needs Bash, curl and GNU timeout. Override FW_TEST_PORT to choose a different free port.
- For the optional UI checks, install Python Playwright and its Chromium browser. Run `python3 tests/browser.py` for solo mode. To test shared play, launch a fresh development node and pass its game URL as the first argument. These tests consume the initial resources on that map, so use a throwaway atlas. Set FW_CHROMIUM to an existing Chromium executable if needed.

### Custom contracts and worlds

**In-game realms** have their own terrain, villages, markets, notes, claims and laws. Realms in the same atlas share player IDs, backpacks and community recipes. A portal operates inside an atlas.

**A separate atlas** is an independent Freenet contract instance. This example creates an extra release under atlases/first-light with seed 81233, resource yield ×3, two waterings per harvest and common land. It does not change the default game.

```bash
pnpm atlas -- first-light 81233 3 2 open
FW_RELEASE=atlases/first-light bash scripts/freenet/play-freenet.sh
```

Use a new name for each separate release. Allowed settings are a lowercase alphanumeric or hyphenated name up to 24 characters, a 32-bit unsigned seed, yield 1–4, waterings 1–6, and open or town. Set FW_RELEASE when publishing or subscribing to a custom release as well. Atlas names are public parameters. Anyone using the same parameters and contract joins the same data set.

**New game logic** belongs in contracts/world/src/game.rs and contracts/world/src/profile.rs. Add a typed action, apply its validation and costs on both targets through the shared module, expose the action in apps/web/src/main.ts and add replay tests. Use a fresh signing domain in artifacts/genesis/atlas when changing the meaning of actions. Run pnpm compile. Modified WASM can change the contract address. Existing history is not automatically migrated. Player-made recipes are bounded data. The game does not execute arbitrary third-party code submitted through a form.

**v2 protocol work** lives under `contracts/world/src/v2/` with its wire spec and fixture version frozen in `protocols/world/v2/specification.md`. v1 packets, saves and domain stay untouched; v2 intents are fixed-order canonical JSON arrays signed in a profile-derived domain, replayed by the deterministic reference reducer, and use separate game and protocol roots. P03 adds incremental replay checkpoints (every 128 records, at most 8, invalidated on earlier-branch changes), bounded binary summaries/deltas (64 buckets or tiny fingerprints, <=3072-byte summary, zero-byte equal delta, merge laws) and a stateless contract seam in `contracts/world/src/v2/{cache,index,sync}.rs`. P04 adds browser sync/outbox/storage/presence/map-import (`packages/world-client/src/sync/`), P06–P11 add motion/governance/economy/encounters/progression/snapshot modules (wired into `contracts/world/src/v2/mod.rs` by P16, **uncompiled/unreleased**), and P13 integrates them into the playable UI with explicit opt-in import and preview-only controls for uncompiled rules. `node --test tests/convergence/convergence.test.ts` runs the JS mirror tests; Rust/WASM rebuilds are required before releasing v2 and the JS mirror does not replace Rust authority. See `verification/reports/P16.md` and `verification/reports/release/KNOWN-LIMITATIONS.md` for exact status and limits.

## World Storage Protocol v1 (new world architecture)

A second, independently versioned world architecture follows
`protocols/world-storage/v1/specification.md` (canonical bytes in
`protocols/world-storage/v1/binary-codec.md`, architecture in
`docs/architecture/world-storage.md`). The legacy v1 atlas above stays untouched
and playable. World Storage v1 adds:

- `crates/worldgen` — deterministic `fw-geography-1` generator (32×32 cell chunks,
  32×32 chunks per region, 16-byte seed, integer hydrology/biomes/settlements/vegetation)
  compiled to `artifacts/wasm/worldgen.wasm`.
- `crates/{world-types,world-spatial,world-protocol}` — shared constants, spatial
  floor-div addressing, canonical signed records, per-key max merge, summaries/deltas.
- `contracts/world-storage` — five reusable Freenet contract WASMs
  (`artifacts/wasm/world-storage-{head,epoch,terrain,entities,manifest}.wasm`).
- `packages/world-storage` — TypeScript client: codec parity, generator adapter,
  in-memory chunk cache, streamed chunk resolver, shard sync and binary Freenet node adapter.
- `packages/renderer-three/src/streamWorld.ts` — 33×33 chunk terrain mesh + instanced
  entity builders for streamed chunks. `streamModels.ts` adds layered pines, broadleaf crowns, flowering cacti and detailed village structures. Grass, flowers, beach pebbles, clouds and sea highlights are generated locally.
- `packages/renderer-three/src/{terrain,procedural,render}/` — Strata Surface: validated MIT shape catalog and grammar compiler, contour/water/cover buffers, inlined mesh worker queue, entity reconciliation, traveler crowd tiers and lighting presets (`docs/architecture/strata-art-engine.md`).

Status: core MVP implemented and unit-tested (Rust native tests, WASM golden parity,
TS tests); not yet wired into the web router/game UI and not yet exercised on a live
multi-node Freenet run. Public writes remain disabled (fixed allowlist policy).

```bash
pnpm run build:worldgen          # artifacts/wasm/worldgen.wasm
pnpm run build:world-storage     # five contract WASMs
bash scripts/build/compile-terrace.sh  # experimental solo terrace test-world WASM (config cfg)
pnpm run test:world-storage      # Node tests (codec/generator/renderer/streamer/sync)
just test-world-crates           # Rust tests via pueue
pnpm art:validate                # Strata catalog grammar, coverage, bounds and budgets
pnpm art:preview                 # local Strata gallery (no network/session writes)
pnpm art:fixtures                # regenerate verification/evidence/strata-v1 fixtures
FW_GPU=hardware-vulkan pnpm art:fixtures  # real-GPU fixtures/benchmark (optional env)
FW_GPU=hardware-vulkan node scripts/art/soak.ts  # 15-minute browser soak
pnpm test:e2e                    # 13 Chromium baseline specs (incl. Graphics and terrace test world)
```

## Repository layout

FreeWorld is organized as a protocol-first polyglot monorepo: browser app in `apps/web/`, reusable JS packages in `packages/`, Rust contracts in `contracts/` (`world`, `world-chat`, `identity-vault*`, `world-storage`; Cargo workspace), reusable Rust crates in `crates/` (`world-types`, `world-spatial`, `world-protocol`, `worldgen`), protocol specs in `protocols/`, data in `content/`, tests and the immutable v1 rollback baseline in `tests/fixtures/legacy/v1/`, historical verification in `verification/`, and generated artifacts in `artifacts/`. Architecture overview: `docs/architecture/overview.md`; verification log: `verification/README.md`. JS workspaces are managed by pnpm (`pnpm-workspace.yaml`, `pnpm-lock.yaml`) and Turborepo (`turbo.json`); `just --list` shows unified commands (`just build`, `just test`, `just verify`, `just release`, ...). See `docs/architecture/monorepo.md` for dependency rules and the migration map.

## Repository guide

| Location | Responsibility |
| --- | --- |
| contracts/world/src/terrain.rs | Integer terrain generation and resource placement |
| contracts/world/src/game.rs | Inventory, crafting, claims, planting, trade escrow, travel and history |
| contracts/world/src/lib.rs, contracts/world/src/profile.rs | Verification, ordering, conflict handling, profile validation (v1 preserved) |
| contracts/world/src/v2/, protocols/world/v2/specification.md | Versioned v2 protocol: canonical signed body, profile/domain derivation, reference reducer, roots, incremental replay/cache, summaries/deltas; interface freeze fixture version 1 + P03 sync format version 1 |
| contracts/world/src/contract.rs, contracts/world/src/browser.rs | Freenet contract and browser WASM interfaces |
| packages/renderer-three/src/art.js, packages/renderer-three/src/scene.js | Original 3D models, controls, movement and map rendering |
| apps/web/src/ (React shell + features/widgets/screens), apps/web/src/shared/styles/tailwind.css | Interface, crafting, workshop and menus (Tailwind tokens/components + utilities) |
| packages/chat-client/src/ | Ephemeral signed chat: validation, throttle, bounded history, local report helper, World channel client |
| contracts/world-chat/ | Separate Rust/WASM public-room contract for the World channel (bounded signed recent messages); outputs `artifacts/wasm/worldchat.wasm` + `artifacts/genesis/worldchat.*` + `artifacts/keys/worldchat.id` |
| contracts/world-storage/, crates/worldgen/, packages/world-storage/ | World Storage Protocol v1: deterministic procedural generator WASM, canonical records/merge, five Freenet shard contracts, TS client/cache/sync and renderer chunk builders |
| packages/freenet-client/src/network.js, packages/world-client/src/store.js | Freenet SDK, persistence, subscription, reconciliation and presence |
| packages/wasm-bindings/src/core.js, packages/identity/src/passport.js | Web Crypto signing, traveler files and WASM bridge |
| packages/world-client, packages/safety, packages/motion, packages/renderer-three, packages/encounters, packages/ui | P04/P06/P07/P10/P12/P13 client modules (sync, safety, motion, quality/a11y rendering, encounters, UI projection) |
| contracts/world/src/presence.rs, contracts/world/src/v2/ | Versioned v2 modules (motion, governance, economy, encounters, progression, snapshot) and separate presence rules; wired, Rust/WASM compile BLOCKED here |
| artifacts/ (wasm, genesis, keys, web, manifests), SHA256SUMS | Compiled modules (v1 baseline preserved), atlas domain, public contract IDs, rebuilt web container assets, release identity/checksums; release archives go to gitignored artifacts/release/ |
| tests, scripts, tools | Tests (`tests/*`), build/local launcher/publication, benchmark/lab/restore/release scripts, migration and local/gate tools |
| docs/runbooks, verification/reports/release, verification/evidence/P16 | Operator/rollback/canary/migration/player/consent runbooks, tier decisions/limits/release notes, P16 build/gate evidence |
| docs/architecture/overview.md, verification/README.md | Trust assumptions, replication design, verified results and known limits |

Original FreeWorld files are offered under the MIT license. Third-party components retain their own terms. third_party includes dependency notices, LGPL and GPL texts and the two original Freenet Rust crate source archives. To inspect or replace them, unpack the .crate tarballs with tar -xzf and use Cargo's patch.crates-io mechanism, then rebuild both targets and the client.

## References

- [Freenet developer guide](https://freenet.org/build/)
- [Contract, UI and local testing tutorial](https://freenet.org/build/manual/tutorial/)
- [TypeScript SDK](https://freenet.org/build/manual/typescript-sdk/)
- [Freenet core v1.0.0 release](https://github.com/freenet/freenet-core/releases/tag/v1.0.0)
- [Web Crypto deriveKey](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveKey) and [wrapKey](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/wrapKey)


## Published (network node, 2026-12-29)

- Website: `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR` — open `/v1/contract/web/8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR/` on your own network-mode node (signing key name `freeworld-network-4JHzcwwiyor9`).
- Atlas: `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`; World channel contract: `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt`.
- Published from the local node on port 7509; cross-machine replication is not yet verified from a second node.
- Republished the monorepo-reorganized client and both contracts (same website/atlas/World-channel IDs) to the network node on 2026-12-29.
- Republished the React 19 + TypeScript + Vite rewrite (same website/atlas/World-channel IDs) on 2026-12-29; see `verification/README.md`.
- Republished the quiet-room chat send fix and chat error/input UX polish (same website/atlas/World-channel IDs, website version 1798519142) on 2026-12-29; see `verification/README.md`.
- Republished the no-IndexedDB storage refactor (session memory + Freenet contract persistence; same website/atlas/World-channel IDs, website version 1798542721) on 2026-12-29; see `verification/README.md`.
- Republished the Strata Surface opt-in presentation release with the redesigned Settings style picker (Settings → Graphics → Map style preview cards; Original default; same website/atlas/World-channel IDs, website version `1798557017`) on 2026-12-29. Live served `world.js` matches `artifacts/web/world.js` (sha256 `1382e3840955ec538511e515ccbe344bae52decab20a8faa3121a759aefc6a27`, 4,068,362 bytes); see `verification/README.md` and `verification/evidence/strata-v1/README.md`.
- World Storage Protocol v1 branch (`feat/world-storage-v1`, commit `ac006b9`) was published earlier the same day (website version `1798521013`) with the same website/atlas/World-channel IDs. Its contract WASMs are built and tested in-repo; they are per-world/params instances and are not published from a UI flow.
- Republished the full playable survival MMO integration (inventory/equipment/chests, encounters, villages/parties/markets/handoffs, sites/wildlife rendering, verified patch-read browser wiring, regional presence, epoch-2 fresh shared world per ADR 0015) on 2026-12-30 (same website/atlas/World-channel IDs, website version `1798625557`). Live served `world.js` matches `artifacts/web/world.js` (sha256 `f0d759fb8082cd39ac19c1b4a86c1377214876bdb9a5ceb994f07ed86bb20957`, 7,183,240 bytes); see `verification/README.md` and `docs/architecture/overview.md`.
- Republished the shard-watcher request-queue fix (`openBrowserWorldStorage` gates shard opens to the node in-flight bound and skips opens for stopped watches) on 2026-12-30 (same website/atlas/World-channel IDs, website version `1798628199`). Live served `world.js` matches `artifacts/web/world.js` (sha256 `4cbec413f300cc2567d68b256d5ff744012d4d981315f4c7d5c7478f2056cfe2`, 7,183,402 bytes); see `verification/README.md` and `docs/architecture/overview.md`.
- Republished the Tailwind-first React UI (Tailwind tokens/layers/utilities; `world.css` reduced to compatibility hooks; same website/atlas/World-channel IDs, website version `1798629350`) on 2026-12-30. Live served `world.js` matches `artifacts/web/world.js` (sha256 `65da5dd6fbefb803000c732051406325e22ed8918f5851785fc25ae7b25ad529`, 7,203,765 bytes); see `verification/README.md`.
- Republished the persistent-socket operation-error fix (render local chunks immediately, stop polling absent shards, ignore remote Node operation errors as disconnects, gate watcher node operations; same website/atlas/World-channel IDs, website version `1798629976`) on 2026-12-30. Live served `world.js` matches `artifacts/web/world.js` (sha256 `29d29f40fd3afac7f3a7b999caa309db40a85f51f9f95835478b07f15abd491e`, 7,519,542 bytes); see `verification/README.md` and `docs/architecture/overview.md`.
- Republished the presence-contract, signed World editor, visible-traveler stamp fix and evidence-closure release (per-region `world-presence` contract, `WorldEditController` + Worlds editor UI, two-browser E2E, loop soak; same website/atlas/World-channel IDs, website version `1798631103`) on 2026-12-30. Live served `world.js` matches `artifacts/web/world.js` (sha256 `6f846056215845687cf45db5a3ccf3399a8a86ff5e3ac74128fe9c9d10a782fa`, 7,519,581 bytes); see `verification/README.md` and `verification/evidence/gameplay-v1/README.md`.
- Republished the read-only shard probe fix on 2026-12-30 (same website/atlas/World-channel IDs, website version `1798634184`): the default shared world skips chunk shard watchers/probes because its synthetic owner has no signing key, and absent shards no longer subscribe, so normal play no longer trips the `Freenet get timeout` storage-unavailable notice. Live served `world.js` matches `artifacts/web/world.js` (sha256 `87bc353a3b0e8f9e676c7689ba0832c82336edc22d648fe76b3505f3f32f99f9`, 7,519,696 bytes); see `verification/README.md` and `docs/architecture/overview.md`.
- Republished the presence sync cadence fix on 2026-12-30 (same website/atlas/World-channel IDs, website version `1798634974`): shared WSv1 sessions now feed `RegionalPresenceManager` every 250 ms through `presenceUpdate` so moving `Here` samples publish at the 2 Hz cadence instead of the 1800 ms heartbeat, and presence subscriptions baseline GET before subscribing. Live served `world.js` matches `artifacts/web/world.js` (sha256 `b121db4b389556aee4849b316ec460f186e538f0af3ef161b1ae3831d5d0a19d`, 7,520,189 bytes) with the `world-presence.wasm` bytes baked; see `verification/README.md` and `docs/architecture/overview.md`.
- Republished the complete Strata Surface frontend model coverage on 2026-12-31 (same website/atlas/World-channel IDs, website version `1798654304`): four wildlife kinds (`rabbit`, `deer`, `boar`, `guardian`) and ten content-registry building kinds now use pooled baked Strata models at LOD 0–2, alongside all entity templates 1–15, resources, construction and sites. Live served `world.js` matches `artifacts/web/world.js` (sha256 `01998d488729173236cb02039eeca678bda43f5e83a1272464f3307d480d028e`, 7,530,067 bytes); see `verification/README.md` and `docs/architecture/overview.md`.
- Republished the experimental canonical terraced solo test world (`strata-terrace-1`, ADR 0016) on 2026-12-31 (same website/atlas/World-channel IDs, website version `1798657952`): Settings → Graphics → Experimental terraced test world; separate cfg-built generator/rules WASM baked, default `fw-geography-1`/`ws1` artifacts unchanged. Live served `world.js` matches `artifacts/web/world.js` (sha256 `857284154d1ff2a7d0f113fc6bdb0fe4cacd6126950470808cbc08b0ed76f176`, 9,504,860 bytes); includes hardware GPU benchmark/fixtures, 15-minute soak, hosted two-browser E2E and 13/13 e2e evidence in `verification/README.md`.
- Republished the tree scale and timed wood harvesting update on 2026-12-31 (same website/atlas/World-channel IDs, website version `1798707754`): wild trees render at 1.8× scale in both Original and Strata styles, and gathering pine/oak is a 2-second timed harvest with HUD progress that cancels on movement, target change or opening a panel (Build panel Gather uses the same timed path; stones/flax/crystal remain immediate). Live served `world.js` matches `artifacts/web/world.js` (sha256 `d3c16829820b38ebd1adc347f7ec624b786186405ef6484c1c38eac786f681d4`, 9,507,131 bytes); see `verification/README.md`.
- Republished the map canvas fix on 2026-12-31 (same website/atlas/World-channel IDs, website version `1798733629`): the HUD minimap and Map panel now redraw through React `commands.drawMap` from runtime updates (the WSv1 stream renderer previously never painted `#mini`, and the big map was mis-centred on the player instead of the origin). Live served `world.js` matches `artifacts/web/world.js` (sha256 `d575f20dca517597de2774338561a5cedba724ac19fdaf61f283ad61f81ba356`, 9,507,129 bytes); see `verification/README.md`.
- Republished the critical gameplay/feel fixes on 2027-01-01 (same website/atlas/World-channel IDs, website version `1798736757`; rules epoch 3 per ADR 0017): clickable HUD action button, `Action::Respawn` + SurvivalStatus Respawn button, campfire/workbench build costs, completable starter quest chain, and authoritative `book` quests/skills driving the UI. Live served `world.js` matches `artifacts/web/world.js` (sha256 `cc9567d7657ee943c9fac9221403ed06dbf8b84f3496e71cd963ef0a22aca1be`, 9,543,175 bytes); epoch-3 game key `HL3jVP45CEYdMTX2AuFDNsioovT76Keb5s6z53a2gaTw`; epoch-2 state stays read-only fallback; see `verification/README.md` and ADR 0017.
- Republished the survival/combat rules round on 2027-01-01 (same website/atlas/World-channel IDs, website version `1798741987`; rules epoch 4 per ADR 0018): `bandage`/`hide`/`water` items with heal/drink effects and a bandage recipe, rest HP recovery, signed-position reach checks in Rust (`Action::At`), combat that starts from shared survival HP/stamina and gear with template difficulty, one reward claim per traveler per target site, milestone yield/effort effects, tier-scaled tool yield and Combat XP. Live served `world.js` matches `artifacts/web/world.js` (sha256 `4b92347376ca45b2198fc156a14672a15ce9c6d63b165a510f7da03942a8ca88`, 9,607,869 bytes); epoch-4 domain `freeworld/v1/ws1-9bce1b77a739275f-e4`, game key `BFc75d61o7CGPLqsdvPbxRtg6wRyiGrkccFzs3Gbkxaw`; epoch-1/2/3 state stays read-only fallback; see `verification/README.md` and ADR 0018.

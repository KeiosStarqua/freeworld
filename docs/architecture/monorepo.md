# Monorepo architecture

Status: Accepted · Owner: P00/P16 · Date: 2026-12-29 · ADR: `docs/decisions/0011-polyglot-monorepo.md`

## Layout

```
freeworld/
├── apps/web/                 playable browser client (main.js, index.html, styles, icons)
├── packages/
│   ├── protocol-types/       type-only shared protocol shapes (no runtime code)
│   ├── freenet-client/       Freenet transport/network, packet, transport, batch primitives
│   ├── world-client/         store.js + sync/ (outbox, storage, presence, map import, adapters)
│   ├── renderer-three/       Three.js scene, procedural art, render quality/LOD helpers
│   ├── motion/               client movement/reach/prediction mirror
│   ├── identity/             encrypted traveler files
│   ├── chat-client/          ephemeral chat + World-channel client
│   ├── safety/               local preferences, visibility, moderation, reports, import validation
│   ├── encounters/           client encounter helpers/content/engine mirror
│   ├── ui/                   action adapter, string tables, UI projections
│   ├── game-runtime/         framework-agnostic session, zustand store, selectors, commands, ports
│   ├── wasm-bindings/        WebAssembly bridge + Web Crypto signing helpers
│   └── world-storage/        World Storage v1 codec, generator adapter, IndexedDB cache, streamer, sync
├── contracts/
│   ├── legacy-world/         existing rules engine + browser/contract ABIs (package freeworld)
│   ├── world-chat/           separate World-channel Freenet contract
│   ├── identity-vault*/      website traveler vault contract + delegate
│   └── world-storage/        World Storage v1 contracts (Head/Epoch/Terrain/Entities/Manifest)
├── crates/                   reusable Rust crates: world-types, world-spatial, world-protocol, worldgen
├── protocols/                normative specs (world/v2, world-storage/v1)
├── content/                  data-driven content (encounters, seasons, economy)
├── assets/                   future runtime 3D/audio assets (currently procedural only)
├── tools/                    verification gates + migrate CLI
├── scripts/                  build/, dev/, freenet/, setup/, bench/, lab/, restore/, release/
├── tests/                    cross-package Node/JS-mirror tests and node/browser scripts
├── docs/                     architecture, decisions, runbooks, ledgers, manifests
├── examples/                 starter maps
├── fixtures/                 immutable v1-baseline and test fixtures
├── verification/             evidence, reports, acceptance, results
├── artifacts/                wasm, genesis, keys, web, manifests, frozen release pack
├── third_party/              license texts and Freenet crate sources
├── Cargo.toml / Cargo.lock   Cargo workspace (contracts/*)
├── package.json / pnpm-lock  pnpm workspaces (apps/*, packages/*) + Turborepo
└── justfile                  unified command entry points
```

## Dependency rules

1. `apps/` and `packages/` may depend on Rust only through WASM artifacts in
   `artifacts/wasm/`; `contracts/`/`crates/` never import JS application code.
2. World generation (`crates/worldgen`) must not depend on Freenet,
   Three.js, the browser or UI.
3. `packages/renderer-three` does not own persistent world state or networking.
4. `packages/freenet-client` contains transport primitives, never game rules.
5. Contracts do not import each other; `legacy-world` and `world-chat` share no
   state, keys, genesis or artifacts.
6. `content/` is plain data only; no executable code.
7. `artifacts/` is never source of truth; regenerate via `scripts/build/`.
8. Protocol schemas are specified once in `protocols/`; Rust and JS mirrors must
   stay byte-aligned with the frozen fixtures.
9. `packages/game-runtime` is framework-agnostic: no React/TanStack/Radix, no
   DOM queries and no direct `renderer-three` import (the renderer, storage,
   clock, crypto, websocket and location are injected ports). It composes the
   pure `@freeworld/ui` action adapter/projections, `zustand/vanilla` and
   `@freeworld/world-client` `session()`; see `docs/architecture/game-runtime.md`.

## Package ownership

| Package | Owns | Depends on |
| --- | --- | --- |
| `@freeworld/protocol-types` | type-only protocol definitions: signed packet, IDs, v1/v2 action shapes, presence, chat, engine JSON ABI | none |
| `@freeworld/wasm-bindings` | `core.ts` WASM ABI + Ed25519 sign/newIdentity | protocol-types |
| `@freeworld/identity` | `passport.ts` traveler files | protocol-types |
| `@freeworld/safety` | local prefs, visibility, moderation, reports, imports, text | none |
| `@freeworld/freenet-client` | `network.ts`, `packet.ts`, `transport.ts`, `batch.ts` | protocol-types |
| `@freeworld/world-client` | `store.js`, `sync/*` | freenet-client, wasm-bindings, identity, chat-client, safety |
| `@freeworld/renderer-three` | `scene.js`, `art.js`, `render/*` | three |
| `@freeworld/motion` | movement/reach/prediction mirror | none |
| `@freeworld/encounters` | encounter constants/content/engine/client mirror | safety, motion |
| `@freeworld/chat-client` | chat message/limits/transport/channel/world client | freenet-client, protocol-types, safety |
| `@freeworld/ui` | machine/strings/corrections/economy/progression/encounters/action adapter | safety, encounters, content data |
| `@freeworld/game-runtime` | framework-agnostic session lifecycle, zustand vanilla store, pure selectors, typed commands, runtime ports | zustand, ui, safety, identity, chat-client, wasm-bindings, world-client |
| `@freeworld/world-storage` | World Storage v1 canonical codec, ids, generator WASM adapter, IndexedDB cache, streamer, shard sync, node adapter | @noble/hashes, @freenetorg/freenet-stdlib |
| `@freeworld/web` | app shell, HUD, start chooser, menu wiring, bundled build | all packages |

## Rust workspace

`contracts/legacy-world` is the existing `freeworld` crate relocated intact
(source path `src/lib.rs`); its package name is intentionally unchanged so the
preserved WASM/build output naming and contract identity stay stable.
`contracts/world-chat`, `contracts/identity-vault*`, `contracts/world-storage` and
`crates/{world-types,world-spatial,world-protocol,worldgen}` are workspace members.
`Cargo.toml` at root is a workspace manifest with shared release profile; legacy v1
stays a single crate to preserve its shipped contract identity, while World Storage v1
uses the new split crates and five feature-gated contract WASMs.

## Contract compatibility (reorganization)

The reorganization is a file/workspace move only; no Rust logic changed and no
WASM artifact was rebuilt. Verified byte-identical preserved artifacts:

- `artifacts/wasm/contract.wasm` — `sha256 afa0034f91836b427f554ad6f960376caf883c24a2059ea32e356c4c6e2e9df2`
- `artifacts/wasm/engine.wasm` — `sha256 a35ccf8c85ae1de9e768a8a5391d615f504b42a7a03bcfb6ab29cf23970801a2`
- `artifacts/wasm/worldchat.wasm` — `sha256 b066612253aac04eaaf732a55d160b1b8537be28ef5d993612b9c237fbe63e51`
- `artifacts/genesis/atlas` — 24 bytes `freeworld/v1/archipelago` (sha256 `d76e07f5db0fa9fef027dc5bb8fabdeb7d9837dd162dc89bb60101645ce10227`)
- `artifacts/keys/key` — `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3` (fdev-derived, unchanged)
- `artifacts/keys/worldchat.id` — unchanged World-channel instance ID.

`artifacts/keys/key` is a public Freenet contract identifier, not a secret signing key.

## Generated artifacts and historical data

- Build outputs (`artifacts/web/*`, `artifacts/web/FreeWorld.html`) are produced
  by `scripts/build/build.ts` and verified by `scripts/release/build-clean.sh`.
- The parallel Vite/React/TS shell (`apps/web/src/main.tsx`) builds the same artifact set
  into `artifacts/web-vite/` via `scripts/build/build-vite.ts`; it is not published until
  cutover (see `docs/architecture/vite-shell.md`).
- `SHA256SUMS` (root) and `artifacts/manifests/release-manifest.json` are
  regenerated after the move; the manifest source digest/source paths now point
  at the new layout while artifact digests for WASM/atlas stay unchanged.
- `verification/evidence`, `verification/reports`, `verification/acceptance`,
  `verification/results` are moved intact; evidence files are not rewritten.
- `artifacts/release/FreeWorld-Agent-Pack/` is a frozen historical snapshot and
  is excluded from checksum/release workflows; no longer an active source tree.

## Commands

```bash
pnpm build                 # turbo run build: apps/web bundle -> artifacts/web
pnpm compile               # Rust WASM (via cargo) + web build; requires allowed Rust toolchain
pnpm test                      # v1 rules tests
pnpm test:all              # full Node suite
pnpm test:node             # local Freenet node integration
pnpm verify                # offline release verification
just --list                    # unified shortcuts (build, test-contracts, verify, release, ...)
```

# 0011 · Polyglot monorepo with protocol-first boundaries

Status: Accepted · Owner: P00/P16 · Date: 2026-12-29

## Context

FreeWorld grew from a single web game into a protocol-first decentralized world
platform: a Rust rules/WASM engine, a Freenet contract, a separate World-chat
contract, a Three.js browser client, an agent pack and extensive verification
evidence all shared one flat directory tree. Source, generated artifacts and
historical evidence were mixed, making ownership and future world-generation
work unclear.

## Decision

- Organize the repository as a Cargo workspace + npm workspaces monorepo:
  `apps/`, `packages/`, `contracts/`, `crates/` (future), `protocols/`,
  `content/`, `assets/` (future), `tools/`, `scripts/`, `tests/`, `docs/`,
  `examples/`, `fixtures/`, `verification/`, `artifacts/`, `third_party/`.
- Keep npm (existing `package-lock.json`) and Cargo; do not add Nx/Turborepo/Bazel.
- Normative protocol specs live in `protocols/`; Rust implementations in
  `contracts/`/`crates/`; JavaScript SDK packages in `packages/`; the playable
  application in `apps/web/`.
- Existing Rust rules/contract code stays one crate at
  `contracts/world/` (package `freeworld`) to preserve the shipped v1
  WASM/contract identity until a verified split is possible; `world-chat` moves
  to `contracts/world-chat/` as a workspace member. No empty/speculative crates.
- Generated artifacts (`artifacts/wasm`, `artifacts/genesis`, `artifacts/keys`,
  `artifacts/web`, `artifacts/manifests`) are outputs, not source of truth.
  Release archives are build outputs under gitignored `artifacts/release/`, never committed.
- Historical evidence/reports/acceptance/results move intact under `verification/`.
- Commands are exposed through root npm scripts and a `justfile`; protocol and
  contract identity checks remain mandatory before release/publication.

## Consequences

- Module dependency rules (see `docs/architecture/monorepo.md`) are documented;
  `worldgen`-style crates are documented as future work, not placeholders.
- Existing v1 contract artifacts stay byte-identical; no contract identity change.
- `SHA256SUMS` and `artifacts/manifests/release-manifest.json` are regenerated
  from the new layout with updated source paths; release stays NO-GO per P16.
- The historical agent-pack snapshot was removed from the working tree on
  2026-12-29; it is recoverable from git history and future release archives
  belong under the gitignored `artifacts/release/`.

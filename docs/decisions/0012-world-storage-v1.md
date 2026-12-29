# 0012 · Adopt World Storage Protocol v1 as a new world architecture

Status: Accepted · Owner: P00/P16 · Date: 2026-12-29

## Context

The v1 atlas stores every world as one append-only signed log with a fixed 145×145
island seed. Exploration, larger/player-created worlds and incremental edits need
procedural on-demand generation and bounded per-chunk storage. The proposed World
Storage Protocol v1 (`protocols/world-storage/v1/specification.md`) describes that
architecture while keeping the v1 baseline untouched.

## Decision

- Keep the legacy v1 world (`contracts/world`, `freeworld/v1/archipelago`, contract key,
  WASM, fixtures and game UI) unchanged and independently versioned.
- Implement Protocol v1 in new boundaries: `crates/worldgen` (deterministic generator),
  `crates/world-protocol` (canonical records/merge), `contracts/world-storage`
  (WorldHead, WorldEpoch, ChunkTerrain, ChunkEntities, SaveManifest), and
  `packages/world-storage` (TS client/cache/sync) plus renderer chunk builders.
- Canonical bytes are frozen in `protocols/world-storage/v1/binary-codec.md`; codec
  parity is verified from Rust-generated vectors in TS tests and native/WASM generator
  parity from golden vectors.
- MVP policy is fixed allowlist, lazy chunk creation and no public writes; missing
  contracts render base terrain with an explicit sync status and are never treated as
  verified empty.

## Consequences

- Existing world assets and identities stay valid; new protocol has separate artifacts
  and no keys/genesis reuse.
- Changing generator semantics, wire encoding or action meaning requires a new protocol
  /generator version and new fixtures; old worlds remain on their pinned generator.
- Follow-ups: web route/integration, live-node replay/restart evidence, archive/export,
  epoch migration pilot and capacity measurement.

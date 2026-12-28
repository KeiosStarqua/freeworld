# 0007 · v2 saves use a new namespace

Status: Accepted · Owner: P00 · Date: 2026-12-27

## Context

The browser currently stores v1 state under its existing storage keys. v2 changes protocol, rule version and storage shape. Overwriting v1 data would break rollback and could silently corrupt saves.

## Decision

- **v2 saves, IndexedDB stores, exports and protocol states live in a new namespace** distinct from v1. Never reuse or silently modify v1 save keys or v1 traveler files.
- v2 records include schema/protocol version, profile ID, contracts/legacy-world/src/reducer identity and atlas namespace. A mismatched profile or rules version is rejected, not guessed.
- An Open save is never silently upgraded to v2 or Stewarded.
- Moving v1 data into v2 is only through the explicit opt-in import path (record 0008) and leaves the v1 data untouched.
- Existing v1 read, export, solo and trusted restore remain available from the v1 client/fixture path.
- Rollback path: keep both namespaces; a failed v2 attempt can be abandoned without data loss, and the preserved v1 fixture/client restores old worlds.

## Consequences

- P04/P09/P13 tests cover namespace isolation and failure recovery.
- Browser storage denial must remain explicit (volatile mode + export prompt), not a silent fallback that overwrites v1.

## Evidence

`docs/decisions/0003-v1-compatibility.md`, `docs/decisions/0008-opt-in-import.md`, and `verification/reports/P00.json`.

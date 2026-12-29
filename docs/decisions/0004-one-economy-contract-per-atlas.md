# 0004 · One economy contract per atlas

Status: Accepted · Owner: P00 · Date: 2026-12-27

## Context

Atomic inventory and escrow changes must not span independent Freenet contracts or trust domains. Separate atlases may have different yields and policies.

## Decision

- **All atomic item and escrow decisions for an atlas happen inside that atlas's single economy contract.** One atlas is one Freenet contract and one replication unit.
- No cross-contract transaction, no cross-atlas transfer of goods or wealth, and no exchange rate between atlases.
- Realms inside the same atlas may share a player ID, backpack and community recipes; portals never cross atlas or trust-domain boundaries.
- Separate atlases are separate economies. Goods carry stable asset IDs and an `economyGroup`; player-created realms default to their own group, and an authored realm may share a group only when its immutable manifest explicitly permits it.
- A traveler crossing an economy group sees parked items; returning reveals the original bag. There is no implicit group transfer.
- A player key may identify the same person across atlases but never carries wealth from a high-yield custom atlas into a restricted atlas.
- Rust alone decides durable resource and escrow effects; clients never supply balances, rewards or transfers.

## Consequences

- P06/P07/P08 atomic operations remain in the same atlas domain and profile.
- P08 tests verify no restricted-inventory inflation and no cross-group implicit transfer.
- v1 alpha defaults remain unchanged when opening old saves.

## Evidence

`README.md`, `docs/architecture/overview.md`, `ROADMAP.json` (P08 scope), and `verification/reports/P00.json`.

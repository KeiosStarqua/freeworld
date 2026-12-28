# 0006 · Game rule versions are immutable

Status: Accepted · Owner: P00 · Date: 2026-12-27

## Context

A contract address, replay root and save are only meaningful if the rules that produced them are pinned. Changing rules under an existing identity would make historical packets ambiguous.

## Decision

- A rule version is identified by an immutable **profile ID** derived from canonical immutable rules, a unique atlas namespace, terrain version, policy, profile type and genesis digest.
- The signing **domain** derives from the profile ID and format version. It must not depend circularly on the final contract key.
- The deployment/release manifest maps `profileId` to the actual WASM digest, parameters and `fdev`-derived contract key.
- Any change to action meaning, terrain generator or rules requires a new namespace/profile ID, domain, release manifest and game contract ID. Never mutate a deployed rule version in place.
- Separate signing contexts exist for player intent, presence, moderation and steward receipts.
- v1 keeps its literal domain `freeworld/v1/archipelago`; v1 packets are always evaluated by the preserved v1 engine.

## Consequences

- P02 owns canonical packet/result types and profile/domain derivation.
- P16 compares two clean builds and holds publication if artifact digests or the derived contract ID differ.
- P09 snapshots and P13 saves record the relevant profile/reducer identity and reject mismatches.

## Evidence

`docs/decisions/0003-v1-compatibility.md`, `docs/decisions/0007-v2-saves-new-namespace.md`, and `verification/reports/P00.json`.

# tests/presence/

## Purpose

Live isolated-node integration script for the per-region presence contract.

## Ownership

- `presence-node.ts` — drives `PresenceContractTransport`/`WorldStorageNode` against `artifacts/wasm/world-presence.wasm`; seeded by `scripts/freenet/test-presence-node.sh` on port 17614 (`FW_PORT`).

## Local Contracts

- Disposable loopback node and synthetic fixture identities only; never port 7509/7510 or public network.
- Baseline persisted state is not delivered to a new subscriber; newer samples deliver and override.

## Verification

- `bash scripts/freenet/test-presence-node.sh` (via pueue; cleans node/temp on exit).

## Child DOX Index

No child documents.

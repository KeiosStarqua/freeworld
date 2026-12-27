# docs/

## Purpose

Release boundaries, decision records, ownership, dependency ledger, build
manifest and operational runbooks for the v0.2 implementation.

## Ownership

- `protocol-v2.md` — P02 interface freeze (wire spec, canonical JSON/NFC, action/effect/error schemas, roots, profile/domain derivation, deployment manifest mapping, fixture version 1) plus P03 additive sync format version 1 (checkpoints, summaries/deltas, stateless contract seam).
- `decisions/` — P00 decision records (`0001`–`0010`); changes require a new record.
- `module-ownership.md` — module ownership, central files and shared-seam/integration status.
- `dependency-ledger.md` — immutable input references, task dependencies, interface handoffs, tool inventory.
- `build-manifest.md` — actual P16 build/release manifest status, artifact identity and local gate commands.
- `runbooks/` — operator, rollback/recovery, WAN/canary ticket, incident/moderation, migration, Vietnamese player guide and consent/support procedures.

## Local Contracts

- Decisions are binding for P01+ work: Open is default, Stewarded conditional/off, v1 packets/domain/saves preserved, one economy contract per atlas, independent presence, immutable game rules, new v2 save namespace, opt-in v1 import, zero automatic public deployment, open rollback vs trusted settlement.
- Do not edit v1 baseline contracts to reinterpret old packets; changes to action meaning need a new domain, release manifest and contract ID.
- `protocol-v2.md` and `tests/fixtures/v2/` fixture version 1 are the P02 interface freeze for P03+; P03 sync framing (`p03-sync-vectors.json`, sync format version 1) is additive and must remain byte-identical between Rust and JS. Changing action meaning, wire shape or roots requires a new protocol/fixture version and namespace/profile ID. P16 owns the actual release manifest.
- No live secrets, node data or real traces in docs or manifests.
- Release candidate remains NO-GO; runbooks never authorize publication or substitute for explicit human approval.

## Work Guidance

- Update the owning doc when a contract, command or release boundary changes; keep reports linked to evidence paths.
- `release-manifest.json` is generated only from actual clean build evidence; never fabricate a passing manifest or security signoff.

## Verification

- `bash tools/local-gate.sh` checks decision records, ownership/ledger/manifest docs and report JSON shape.
- `bash scripts/release/verify-release.sh`, `node scripts/release/manifest.mjs --check` and `bash scripts/release/gate-all.sh` check candidate integrity/gates offline.

## Child DOX Index

- `decisions/` — individual accepted decision records; no child AGENTS.md.
- `runbooks/AGENTS.md` — operator, rollback/recovery, WAN/canary, incident/moderation, migration and player/consent runbooks.

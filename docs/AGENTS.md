# docs/

## Purpose

Architecture, release boundaries, decision records, ownership, dependency
ledger, build manifest and operational runbooks.

## Ownership

- `architecture/monorepo.md` — monorepo layout, package/contract dependency rules, contract compatibility and generated-artifact ownership.
- `architecture/world-storage.md` — World Storage Protocol v1 implementation architecture: crates, contracts, TS client, cache/sync, renderer builders, status and follow-ups.
- `architecture/strata-art-engine.md` — Strata presentation engine: canonical/presentation boundary, terrain/water/cover pipeline, procedural grammar and pool, worker streaming, crowd, lighting, limits and measured evidence.
- `architecture/gameplay-core.md` — canonical WSv1 rules, renderer/runtime wiring and the wired survival/inventory/progression/encounter/village/sites/persistence/presence foundations, verification and remaining integration.
- `architecture/gameplay-wire.md` — exact JSON shapes for additive inventory/chest/drop/encounter/village/party/market/handoff `Action` variants, `Player`/`Game` projection fields, limits and browser/worldgen ABI query ops.
- `architecture/vite-shell.md` — parallel Vite/React/TS application shell (`artifacts/web-vite/`): build parity, hash routing, legacy URL-flag migration notes and cutover status.
- `architecture/frontend.md` — target React/TS frontend architecture: layer map, import rules, state-ownership table, e2e selector/testid contract and quality tooling.
- `decisions/` — accepted decision records (`0001`–`0017`); changes require a new record. ADR 0013 keeps Strata Surface cosmetic; ADR 0014 defines canonical WSv1 gameplay terrain/resources and the contract-key/migration caveat; ADR 0015 defines the gameplay-v1 epoch-2 profile, fresh epoch-2 shared world, read-only epoch-1 fallback, local bag migration, frozen vault bytes and rollback; ADR 0016 adds the feature-gated `strata-terrace-1` canonical solo test-world profile without changing shared worlds or default artifacts; ADR 0017 advances the gameplay-v1 rules profile to epoch 3 (respawn, campfire/workbench costs, starter quest events, authoritative book ABI) with fresh epoch-3 shared world, read-only epoch-2 fallback and frozen vault bytes.
- `module-ownership.md` — module ownership, central files and shared-seam/integration status (historical P00–P16 map; current paths updated).
- `dependency-ledger.md` — immutable input references, task dependencies, interface handoffs, tool inventory.
- `build-manifest.md` — release manifest status, artifact identity and local gate commands.
- `runbooks/` — operator, rollback/recovery, WAN/canary ticket, incident/moderation, migration, Strata release/rollback, Vietnamese player guide and consent/support procedures.
- `art/authoring.md` — Strata catalog/primitives authoring, validation, variant hashing and visual review workflow.
- `architecture/overview.md` — repo-wide architecture and trust rules (formerly root `ARCHITECTURE.md`).
- `specifications/FreeWorld-Agent-Specs.md` — original agent-pack specification (historical input).
- Normative protocol specs live in `protocols/` (`world/v1`, `world/v2`, `world-storage/v1`); world-storage canonical bytes are frozen in `protocols/world-storage/v1/binary-codec.md`.

## Local Contracts

- Decisions are binding for P01+ work: Open is default, Stewarded conditional/off, v1 packets/domain/saves preserved, one economy contract per atlas, independent presence, immutable game rules, new v2 save namespace, opt-in v1 import, zero automatic public deployment, open rollback vs trusted settlement, protocol-first monorepo.
- Do not edit v1 baseline contracts to reinterpret old packets; changes to action meaning need a new domain, release manifest and contract ID.
- `protocols/world/v2/specification.md` and `tests/fixtures/v2/` fixture version 1 are the P02 interface freeze for P03+; P03 sync framing (`p03-sync-vectors.json`, sync format version 1) is additive and must remain byte-identical between Rust and JS. Changing action meaning, wire shape or roots requires a new protocol/fixture version and namespace/profile ID. P16 owns the actual release manifest.
- World Storage v1 canonical bytes, generator semantics and merge order are frozen in `protocols/world-storage/v1/`; changing them requires a new protocol/generator version and fixtures. Legacy v1 (`contracts/world`) remains untouched.
- No live secrets, node data or real traces in docs or manifests.
- Deployed-runtime truth lives in `architecture/overview.md` ("Deployed runtime truth"): the published site serves the v1 atlas (`4JHz…`, `freeworld/v1/archipelago`, v1 engine); `freeworld-v2-*` storage and client v2 mirrors do not mean v2 is deployed. Verify served `world.js`/embedded constants before claiming what is live.
- Release candidate remains NO-GO; runbooks never authorize publication or substitute for explicit human approval.

## Work Guidance

- Update the owning doc when a contract, command or release boundary changes; keep reports linked to evidence paths.
- `artifacts/manifests/release-manifest.json` is generated only from actual clean build evidence; never fabricate a passing manifest or security signoff.

## Verification

- `bash tools/verification/local-gate.sh` checks decision records, ownership/ledger/manifest docs and report JSON shape.
- `bash scripts/release/verify-release.sh`, `node scripts/release/manifest.ts --check` and `bash scripts/release/gate-all.sh` check candidate integrity/gates offline.

## Child DOX Index

- `decisions/` — individual accepted decision records; no child AGENTS.md.
- `runbooks/AGENTS.md` — operator, rollback/recovery, WAN/canary, incident/moderation, migration and player/consent runbooks.

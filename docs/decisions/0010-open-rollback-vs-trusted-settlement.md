# 0010 · Open rollback by default; trusted settlement only in Stewarded

Status: Accepted · Owner: P00 · Date: 2026-12-27

## Context

Gameplay and trade UX must not quietly depend on a trusted operator to decide outcomes. The pack requires an explicit choice between open rollback semantics and trusted settlement before gameplay depends on either.

## Decision

- **Open (default) uses open rollback / provisional replay semantics.** A late valid branch can change a previously displayed outcome; escrow and trades are provisional until the canonical deterministic replay says otherwise, and no operator receipt is required or accepted as finality. History is retained for deterministic replay rather than blindly deleted or prefix-pruned.
- **Stewarded (conditional, opt-in, P05 off by default) may use trusted settlement** under its accountable ordering service: signed operator receipt index with actor continuity. Its acknowledgement is conditional on the stated operator trust assumption and is never called network consensus or applied to Open.
- A receipt never makes an Open trade final. Open rules, saves and UI must not require or depend on trusted settlement.
- Rollback of an Open release or branch means: stop promotion, preserve both histories/branches, keep the prior trusted client and v1 fixture, reconcile by replaying the full log, and migrate only after a reviewed diff. Never promise deletion of already replicated data.
- On Stewarded partition, a disconnected buyer holds an uncommitted request; only the connected orderer closes escrow.
- UI acknowledgements distinguish local prediction, transport receipt, observed replicated inclusion, game acceptance and conditional settlement; Open surfaces only the first four as authoritative progression.

## Consequences

- P05 can be omitted without changing Open gameplay. If P05 is disabled, Stewarded controls show an explicit unsupported state and Open continues.
- P03/P04/P06/P08/P09/P13 tests must not assume Open finality or irreversible settlement; Stewarded settlement paths stay isolated.
- P16 rollback procedure documents both Open log preservation and Stewarded pause/reconciliation.

## Evidence

`docs/decisions/0001-default-open.md`, `docs/decisions/0002-conditional-stewarded.md`, `ROADMAP.json`, and `verification/reports/P00.json`.

# 0002 · Stewarded is conditional and opt-in

Status: Accepted · Owner: P00 · Date: 2026-12-27

## Context

Some groups may want an accountable ordering service for an atlas. That changes the trust model and must not leak into Open.

## Decision

- **Stewarded is a separately named, opt-in experiment** behind a different profile, domain, contract parameters and economy.
- A steward is a trusted atlas operator who orders commands and can censor or equivocate. An acknowledgement is conditional on a stated operator trust assumption and is **never called network consensus**.
- Stewarded orders by signed operator receipt index with actor continuity. A receipt never makes an Open trade final.
- On a Stewarded partition, a disconnected buyer has an uncommitted request, and only the connected orderer can close escrow.
- P05 is off for the default product. Its local prototype does not enable a service for players. If P05 is disabled, Stewarded controls are explicitly unsupported and Open remains available.
- Stewarded portions of P06–P09 and P13–P16 depend on P05 (`if_stewarded` in `ROADMAP.json`).
- Operator private keys never enter a browser, repository, contract, backup or CI fixture.

## Consequences

- No silent upgrade from an Open save to Stewarded.
- P05 records local-only if a live transport cannot be verified; its public release stays blocked.
- P16 issues separate gate decisions for each profile and tier; a Stewarded result never stands in for Open.

## Evidence

`ROADMAP.json`, `docs/decisions/0001-default-open.md`, and `docs/decisions/0010-open-rollback-vs-trusted-settlement.md`.

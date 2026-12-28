# 0008 · Importing v1 data into v2 is opt-in

Status: Accepted · Owner: P00 · Date: 2026-12-27

## Context

Players must be able to bring v1 worlds forward without risking their old saves or implicitly publishing them.

## Decision

- Importing v1 map exports, worlds or traveler data into v2 is an **explicit user-initiated action** with a clear result report. It is never automatic on load, upgrade or connection.
- The source v1 file/namespace is read-only during import and remains unchanged on success or failure.
- On every v1 packet import, run the preserved v1 engine from `fixtures/v1-baseline/` contracts/legacy-world/src/domain semantics. Do not reinterpret v1 packets in the v2 reducer.
- Write imported state only into the v2 namespace; report counts accepted/rejected, reasons and resulting digest/root. A failed or partial import never replaces a working save.
- Importing into a shared/shared-play session is a separate explicit consent step because shared map import can publish actions to that atlas. Local solo import is the default.
- No background migration, no automatic publication and no silent Open-to-Stewarded conversion.
- v1 exports remain readable by v1 code; keep a rollback copy before importing.

## Consequences

- P09 owns migration tooling and idempotence tests; P13 owns the UX consent/report surface.
- P02/P03 preserve the v1 engine path for imported logs.
- Import never needs network access unless the user explicitly publishes from a shared session.

## Evidence

`docs/decisions/0003-v1-compatibility.md`, `docs/decisions/0007-v2-saves-new-namespace.md`, and `verification/reports/P00.json`.

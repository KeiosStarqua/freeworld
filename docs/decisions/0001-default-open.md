# 0001 · Default Open release profile

Status: Accepted · Owner: P00 · Date: 2026-12-27

## Context

FreeWorld v0.2 has two possible release profiles. Open needs no gameplay server and must remain playable solo and on disposable local nodes. Late-arriving branches may change provisional outcomes.

## Decision

- **Open is the default profile** for local alpha, restricted cooperative pilot, and public candidate work until a separate decision says otherwise.
- Open is hostless, has no mandatory server, and is reversible under late merges.
- Open enforces logical action costs only. It never promises real-time speed enforcement, finality, human uniqueness or bounded permanent history.
- Stewarded is never the default and never activates implicitly.
- The default Open product keeps P05 off. If P05 is disabled, Stewarded controls show an explicit unsupported state and Open continues.

## Consequences

- Rules and UI must not assume an ordering service, server clock or settlement receipt in Open.
- UI acknowledgements distinguish local prediction, transport receipt, observed replicated inclusion, game acceptance and conditional settlement.
- Tests cover Open with unattended late merges; Stewarded-specific scenarios apply only when the optional profile is enabled.

## Evidence

`docs/decisions/0010-open-rollback-vs-trusted-settlement.md`, `ROADMAP.json` (`default: "open"`), and `verification/reports/P00.json`.

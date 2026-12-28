# verification/reports/

## Purpose

Task handoff reports (`Pxx.md` + `Pxx.json`) with claims, evidence, environment, rollback and next owner, plus detailed security/performance/release records.

## Ownership

- P00 owns `P00.md`/`P00.json`; each package owns its `Pxx.*` pair.
- Reports reference raw sanitized evidence under `verification/evidence/` and fixtures under `fixtures/`.
- `security/` — P15 review, data/dependency inventory, machine issue ledger (`security/AGENTS.md`).
- `perf/` — P14 FW-042..FW-045 measurements, hardware/cost records (`perf/AGENTS.md`).
- `release/` — P16 per-tier/profile decisions, known limitations, release notes and rollback/ops/incident pointers (`release/AGENTS.md`).
- `P04-integration.patch`, `P07-integration.patch`, `P08-integration.patch`, `P09-integration.patch`, `P10-integration.patch`, `P11-integration.patch`, `P12-ui.patch` — historical proposed patches; P16 applied/consolidated the Rust wiring manually and confirmed P12 UI was integrated by P13.
- `P07-moderation-runbook.md`, `P13-playtest.md`, `P15-remediation.md` — supporting handoff records.

## Local Contracts

- Mark every claim `PASS`, `FAIL`, `BLOCKED`, `UNTESTED` or `N/A` with evidence; never convert an unrun test or plan into PASS.
- JSON follows `FreeWorld-Agent-Pack/verification/reports/template.json` fields; `status` uses the same result vocabulary.
- Keep traces sanitized: no private keys, live secrets, traveler files, node data or real identities.
- Do not fabricate security/approval signoff; P15 review remains an agent review with external FW-048 UNTESTED.

## Work Guidance

- Record commands actually run, measured values with units, known failures, residual risks and exact rollback.
- For release tiers keep local/pilot/canary/broad decisions separate per profile (P16 `verification/reports/release/DECISION.md`).
- Update parent statuses via `verification/reports/P16.md`/remediation notes rather than rewriting historical P00–P15 verification/reports/evidence.

## Verification

- `bash tools/verification/local-gate.sh` validates `verification/reports/P00.json` JSON shape and report presence.
- `python3 -m json.tool verification/reports/P16.json` / report schema check; `bash scripts/release/gate-all.sh || true` reproduces tier decisions.

## Child DOX Index

- `security/AGENTS.md` — P15 review/inventory/issue ledger.
- `perf/AGENTS.md` — P14 performance/lab reports.
- `release/AGENTS.md` — P16 release decisions/notes/limits/rollback/ops/incident.

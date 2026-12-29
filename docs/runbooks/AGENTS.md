# docs/runbooks/

## Purpose

Operator, release, rollback/recovery, moderation/incident, migration and player
runbooks for the FreeWorld 0.2.0-proposed release candidate. Documentation and
procedures only; deployment authorization comes from root `AGENTS.md` for Keios
sessions or explicit human approval elsewhere.

## Ownership

- `operator.md` — build identity, offline verification, gate commands, local staging, publication controls.
- `rollback-recovery.md` — stop/preserve/restore/rollback decisions and FW-050 rehearsal procedure.
- `wan-test-ticket.md` — FW-045/FW-051 ticket template for a separately approved WAN/pilot or canary.
- `canary-approval.md` — exact canary scope, stop rules, build ID and approval reference template.
- `incident-moderation.md` — incident response and references to `verification/reports/P07-moderation-runbook.md`.
- `migration-recovery.md` — v1 preservation, v2 opt-in migration/archive restore and review rules.
- `player-guide-vi.md` — Vietnamese player guide (solo, shared Open, saves, privacy, limits).
- `consent-and-support.md` — consent statement, retained data, support process and change log.
- `strata-release.md` — Strata Surface release checks, publish/live-verify steps, standing-approval scope, rollback and known limits.

## Local Contracts

- Never invent an approval, review signoff, pass result or live-run outcome. Unrun
  procedures are marked UNTESTED/BLOCKED; approval references stay blank until supplied.
- No live publication, real identity, node control exposure, sensitive content or
  production-save migration is authorized by these runbooks, except the Keios
  standing auto-deploy rule in root `AGENTS.md` for a verified visual-only Strata
  release (see `strata-release.md`).
- Keep Open as default; Stewarded remains unsupported until P05 exists and is separately enabled.
- Never promise deletion/revocation of already replicated Open history.

## Work Guidance

- Cite the actual release manifest digest and evidence paths when recording a run.
- Use synthetic identities and disposable local nodes/ports for any local rehearsal.
- Keep secrets, private keys, traveler files and node data out of docs/evidence.

## Verification

- `bash scripts/release/verify-release.sh` checks the candidate tree offline.
- `bash scripts/release/gate-all.sh` is expected to exit non-zero (NO-GO) until required evidence and approvals exist.

## Child DOX Index

No child documents.

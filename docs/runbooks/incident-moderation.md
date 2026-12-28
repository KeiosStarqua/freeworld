# Incident response and moderation references

Status: procedure only; no live service/contact has been exercised · Owner: incident/moderation owner

## 1. Incident triggers and immediate actions

On suspected data corruption, key/traveler exposure, privacy leak, unexplained root
divergence, unsupported node behavior, hostile traffic, or capacity breach:

1. Stop promotion/publication; do not delete or prune logs, backups, node data or evidence.
2. Isolate affected disposable nodes; keep control APIs on loopback and never expose them.
3. Preserve sanitized logs/exports, build manifest digest, checksums and timestamps; do not
   copy private keys, passphrases, traveler files, node data or real player traces into
   verification/reports/evidence.
4. Notify the incident owner/escalation contact (names kept in the operational approval
   record, not in this public repo). For real-world threats, handle outside replicated
   state and never publish personal data.
5. Follow `docs/runbooks/rollback-recovery.md`; keep both history branches; publish a
   clear user notice with affected build IDs and recovery steps.
6. Record a post-incident report with root cause, evidence paths, decisions, owners and
   residual risks. Do not claim deletion/revocation of copied data.

## 2. Moderation (Open default; Stewarded unavailable)

Authoritative moderation design and procedures: `verification/reports/P07-moderation-runbook.md`.
Key operational constraints:

- Moderators change **visibility only** (hide/reverse at render/search); they cannot
  transfer/confiscate items or escrow, rewrite history or delete peer copies.
- Replicated moderation records use signed machine codes in the v2 `moderation` context
  (no avoidable free text); local mute/block preferences and report details stay local.
- Reports are user-authored/redacted by default and never auto-upload; exports exclude
  private keys, presence and personal fields.
- Nation-scoped hides require the active scope; never flatten them into a global block.
- Appeals/reversals are new signed decisions referencing prior decisions; decisions are
  never erased. Hidden listings remain cancellable with exactly one refund.
- No moderation service is deployed yet; Rust governance is uncompiled/unwired-to-contract
  (wired into source module tree only). Do not imply live moderation exists.
- No human-uniqueness/sybil proof: multiple keys, pseudonyms and duplicate names remain
  possible; record exposure honestly.

## 3. Support and escalation pointers

- User recovery: `docs/runbooks/migration-recovery.md` and `docs/runbooks/player-guide-vi.md`.
- Consent/data retention: `docs/runbooks/consent-and-support.md`.
- Security review status: `verification/reports/security/REVIEW.md`, `verification/reports/security/issues.json`,
  `verification/reports/P15-remediation.md`; external independent review (FW-048) is still **UNTESTED**.
- Incident contact/support process: operator approval record (blank until assigned).

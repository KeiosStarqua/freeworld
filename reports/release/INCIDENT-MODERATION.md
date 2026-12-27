# Incident and moderation references (release candidate)

Status: procedure references only; no live moderation/incident service exercised

- Primary procedures: `docs/runbooks/incident-moderation.md`,
  `docs/runbooks/rollback-recovery.md`, `reports/P07-moderation-runbook.md`.
- Moderator decisions are visibility-only (hide/reverse), signed machine-code records,
  never confiscation/deletion/rewriting history or reassigning assets/escrow.
- Local mute/block and reports remain on-device; report exports are redacted by default
  and never auto-upload. Nation hides must be evaluated with active scope.
- Incident triggers: corruption, exposure, divergent roots, unsupported node behavior,
  capacity breach, hostile traffic. Stop promotion, preserve sanitized evidence, keep
  both branches, notify named owner through the approved operational record, follow
  rollback runbook. Never publish private keys/traveler files/node data/real traces.
- Security finding status for this candidate: P15-01/02/03/04/05/06/07/12 fixed per
  `reports/P15-remediation.md`; P15-08 (uncompiled Rust v2/WASM) and P15-10 (admission/
  capacity) remain open high; P15-09 artifacts/manifest addressed by P16 rebuild and
  manifest (requires re-review); P15-11/13/14 open low; P15-15 docs/DOX pass completed
  by P16; P15-16 `.gitignore`/new evidence hygiene addressed, prior evidence paths noted.
  FW-048 external independent review remains UNTESTED.

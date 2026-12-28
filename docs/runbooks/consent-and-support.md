# Consent statement, data handling, support and change log

Status: candidate policy documentation; no live support channel/service provisioned · Owner: product/release owner

## 1. Consent statement (plain language)

- FreeWorld Open is cooperative, pseudonymous and hostless. Playing solo requires no
  account and no network; opening a shared atlas sends signed actions/coarse presence
  to the selected Freenet node/atlas.
- Signed history is public to atlas participants and is append-only: display name,
  public key, notes, trades, homes, realms and actions cannot be erased from copies
  already replicated. Do not put personal or sensitive data in the game.
- Private keys stay in your browser/traveler file. Never share your traveler passphrase
  or private key; anyone holding them can act as your identity.
- Local preferences (mute/block, reports, settings) live on your device and are never
  uploaded automatically. Moderation is visibility-only, not deletion/confiscation.
- Open has no server, no consensus, no finality, no human-uniqueness/sybil guarantee
  and no support for real-money value. Stewarded is disabled/unavailable in this build.
- Backups (encrypted traveler + map export + local host-map copy) are the player's
  responsibility; lost passphrases cannot be recovered.

Detailed data inventory: `verification/reports/security/DATA-INVENTORY.md`.

## 2. Support process (roles to be named in an approved pilot)

1. Player preserves sanitized evidence: build/website address, atlas contract ID,
   approximate time, action/journal IDs, exported map (never traveler passphrase/key).
2. Player reports via the channel named in the approved pilot approval record;
   there is no automatic upload, telemetry or public support server in this candidate.
3. Support triages: blocks shared play if data corruption/exposure/divergence is
   suspected, refers to `docs/runbooks/incident-moderation.md` and
   `docs/runbooks/rollback-recovery.md`; tells players how to export/backup and restore.
4. A named owner records outcome and residual risk; personal data is not pasted into
   public logs or evidence.
5. Current status: **UNTESTED / NOT PROVISIONED**; no real identities or public
   deployment are authorized.

## 3. Change log

- `verification/reports/P16.md` / `verification/reports/release/RELEASE-NOTES.md` — packaging, release manifest,
  rebuild, integration wiring, gate decisions and known limitations for this candidate.
- `verification/reports/P15-remediation.md`, `verification/reports/security/REVIEW.md`, `verification/reports/security/issues.json`
  — review findings and remediation status.
- `verification/reports/P13.md`, `verification/reports/P14.md`, `verification/reports/P12.md`, `verification/reports/P09.md` .. `verification/reports/P04.md`
  — feature/integration and lab history.
- `docs/build-manifest.md`, `docs/module-ownership.md`, `docs/dependency-ledger.md` —
  release identity, ownership and dependency ledger.

## 4. Release scope statement

This archive contains source, the rebuilt solo client (`artifacts/web/`, `artifacts/web/FreeWorld.html`), the
preserved v1 contract/WASM artifacts, fixtures, tests, operator/player runbooks,
evidence and limits. It is a **local candidate**; publication remains **NO-GO** and
requires separate authorization and resolved gates.

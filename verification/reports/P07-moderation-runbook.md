# P07 moderation runbook — identity, membership, visibility and appeals

Status: draft for Open default profile (Stewarded conditional/off) · Date: 2026-12-27 · Owner: P07/P13/P16

## 1. Principles and limits

- This is Open-profile moderation, not network consensus or a promise of human uniqueness. Pseudonyms and multiple keys are allowed; no device fingerprint is proof of humanity.
- Moderators only change **visibility** (hide) at render/search time. They cannot transfer items, rewrite history, sign as a player, confiscate escrow, delete historical bytes, or rewrite replicated saves.
- Hiding is not deletion. Hidden content keeps an opaque `settlementRef` placeholder; title-independent settlement/cancellation still works. Peer copies cannot be erased.
- Personal mute/block/category filters are local-only preferences. They never enter replicated events, atlas exports or world roots; clearing them is local and immediate. They change only what that viewer sees.
- All replicated moderator records are signed in the v2 `moderation` signing context and carry machine codes only: version, decision ID, moderator key, scope, subject ID, category, reason code, policy revision, optional reversal reference and causal basis IDs. Avoidable free text stays in local reports, never signed records.
- No automatic upload of complaints, reports or personal evidence. Report export is redacted by default (`exportReport`); the user chooses any further sharing.
- Publication limits: one outstanding invite per target, capped open offers (`MAX_OPEN_OFFERS_PER_PLAYER = 8`), logical publication costs, bounded text/input sizes. No reputation from self-transfers.

## 2. Roles and scopes

| Role | Personal preferences | Village building access | Atlas display policy | Operator admission |
| --- | --- | --- | --- | --- |
| Visitor | own prefs | open land only | none (appeal only) | none |
| Resident | own prefs | open + members land | none (appeal only) | none |
| Founder | own prefs | open + members land | hide / reverse in scope | land access, join policy, invites, removal, moderator appointment/revocation |
| Appointed moderator | own prefs | open land only | hide / reverse in granted scope | none |

Moderators are appointed by the founder (or operator for operator-controlled Stewarded scopes) with a signed, scoped record. Appointment must be valid at the replay position: a decision before appointment fails `NOT_APPOINTED`; after revocation it fails `APPOINTMENT_REVOKED`. Founders cannot be removed or leave their own village; they cannot confiscate moderator/player assets.

## 3. Membership, invites and recovery

1. `LandAccess(open, members)` is independent of `JoinPolicy(open, invite)`. Changing either bumps the nation policy revision; old invitations expire (`INVITE_EXPIRED`).
2. Invite binds unique ID, nation, intended public key and policy revision. Issue rejects a second outstanding invite for the same target (`OUTSTANDING_INVITE_EXISTS`). Consume succeeds once, only for the target key and current revision; reuse fails `INVITE_REUSED`.
3. Leaving (`Leave`) or removal (`remove_member`) revokes future members-only access but preserves prior ownership. The former member can still retrieve/reap own crops, dismantle own non-hall structures, release reservations, cancel own open listings (refund exactly once) and settle existing deals. Permanent halls stay; no moderator transfer/confiscation path exists.
4. Overlapping ownership claims resolve deterministically by canonical claim/record ID (`OVERLAPPING_CLAIM` for later contenders); first claim keeps ownership regardless of arrival order.

## 4. Escalation

1. **Local first:** viewer mutes/blocks the author or hides a category locally. No report is created or uploaded. Blocks are keyed by public key, not display name, so two players with the same name remain separately blockable.
2. **User-authored report:** if the viewer chooses, create a local report (`createLocalReport`) with category, reason code, subject ID and optional local details (never a key, passphrase, cookie or session token). Default export is redacted (`exportReport`); no network call happens automatically.
3. **Community moderator:** a founder appoints a moderator (signed record). The moderator issues a signed hide decision with scope, subject ID, category, reason code and current policy revision. The subject is hidden at render/search across miniplayer labels, journal, marketplace, map previews and notifications; history bytes and settlement remain.
4. **Founder/operator escalation:** policy or appointment changes are signed founder/operator governance records. Policy revision bumps invalidate stale actions; old actions record `POLICY_REVISION_EXPIRED` and need a new decision. A founder can revoke a moderator with a signed revocation record. No emergency path grants item/escrow/history powers.
5. **Out-of-scope/hostile reports:** do not paste untrusted content into logs or UIs; escape or use text nodes, reject control characters, enforce import/report size limits. Suspected real-world threats are handled outside replicated state; never publish personal data.

## 5. Appeals and reversal

1. Subject (or affected player) files a signed appeal record with decision reference, scope, fixed ground (`mistaken_identity`, `context_missing`, `already_resolved`, `policy_misapplied`) and current policy revision. One appeal per author per decision (`DUPLICATE_APPEAL`); missing/expired decisions are rejected.
2. A valid appointed moderator reverses a decision with a new signed decision carrying `reversal_of = <target decision ID>` and the same scope/subject. Reversal must reference an existing decision; a decision may be reversed once (`ALREADY_REVERSED`); reversal chains are resolved from their tail (reversing a reversal restores the hide).
3. Reversal updates appeal status to `reversed` and appends history entries (`active` flag, reversal reference). All decisions remain in the log; nothing is erased. Offline merge/replay orders records deterministically by causal basis depth then ID, so peers converge to the same state/root regardless of arrival order.
4. To re-hide after a reversal, issue a new hide decision (new decision ID, current policy revision), not a rewritten old record.

## 6. Visibility, hidden listings and exports

- Render/search call `projectItem`/`projectView`/`searchItems` with local preferences and the verified moderation visibility index. Hidden items become placeholders (`placeholder = "Hidden content"`, `deleted = false`, `historicalBytesPreserved = true`, `settlementRef = id`) without titles/labels.
- Hiding a listing never changes the trade/escrow root. The seller may cancel while hidden; cancellation refunds exactly once and marks the listing closed; a second cancel is `LISTING_ALREADY_CLOSED` with no second refund.
- Map/atlas export is whitelisted to `{domain, events}` with event `{m, s}` only (`sanitizeMapExport`). It must contain no traveler file, private key, session cookie, personal report or unapproved telemetry. Imports enforce byte/event/depth/schema/control-character limits (`validateMapImport`).
- Local report export is redacted by default: category, reason code, subject ID and `redacted: true` only; reporter ID, details and evidence are omitted unless the user explicitly opts in. Reports never auto-upload.

## 7. Identity restore and backup (traveler v1)

1. Before changing identity, validate traveler file type/size/schema/base64 parameters (v1: salt 16 bytes, IV 12 bytes, ciphertext >=17 bytes, PBKDF2 600000 SHA-256/AES-256-GCM/AAD `FreeWorld traveler v1`) and key functionality (unwrap JWK, Ed25519 sign/verify probe). Wrong passphrase or truncated/corrupt file fails before any identity/outbox change and never logs key material.
2. Stage restore (`stageRestore`): shows current public ID, new public ID, outstanding claims/queue refs and backup reminder; requires explicit confirmation.
3. On confirmation (`confirmRestore`), pause the old outbox first, then atomically persist/swap identity. If commit fails, resume the old outbox; old identity and signed queue stay intact. Cancel discards the stage.
4. Whenever storage is volatile/temporary (no IndexedDB or unsaved state), show the backup reminder (`backupReminder`/`TRAVELER_SAFETY_NOTICE`) and prompt for a private traveler file saved locally. Never paste passphrases/private keys into untrusted pages.

## 8. Rollback and retention

- **Moderation decision rollback:** issue a signed reversal decision. Do not delete log packets or rewrite saves; old decisions stay for audit and offline peers converge.
- **Appointment/role rollback:** founder issues a signed revoke record; later actions by that moderator fail; decisions already accepted at earlier replay positions remain in history.
- **Invite/policy rollback:** restore land/join policy with a new signed policy record (revision increments). Old invites stay expired; issue fresh invites.
- **Identity rollback:** use a previously saved traveler file via staged restore; lost passphrases cannot be recovered. Never store traveler files/keys in repo, evidence or map exports.
- **Code/feature rollback:** remove P07-created files (`rules/v2/governance.rs`, `src/safety/`, `tests/governance/`, `evidence/P07/`, `reports/P07*`) and restore `src/passport.js` to the pre-P07 version from the preserved baseline/working tree; shared files were not modified by P07. No v1 artifacts were edited.
- **Data retention limits:**
  - Replicated open log is append-only for the active profile/revision; no prefix deletion/eviction/tombstone resurrection. Hidden content bytes remain accessible in history and peer copies; erasure from peers is not promised.
  - Local preferences (`freeworld.safety.v1` in local storage) and local reports remain on-device until the user clears them; they are never in replicated saves or map exports.
  - Replicated moderation records contain machine codes only (no free text); local report details capped at 280 chars, report export <=16384 bytes.
  - Bounds: v2 body <=2048 bytes, envelope <=4096 bytes, map import <=8,000,000 bytes / <=200,000 events, traveler file <=4096 bytes, offers cap 8 per player, invites cap 32 per nation and one outstanding per target.
  - No unapproved telemetry; no real identities, keys or player traces in evidence/reports.

## 9. Release gate notes

- Open profile is default; Stewarded remains opt-in/off and requires its accountable orderer/economy separately. Never call Stewarded consensus.
- Rust native/WASM compilation and browser FW-024 remain required before release; until then this runbook and the P07 JS/Node evidence are local verification only.

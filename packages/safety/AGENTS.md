# packages/safety/src/

## Purpose

Pure, UI-independent local safety helpers for P07: local mute/block preferences, render/search visibility projection, moderation record validation, user-authored redacted report export, map export whitelisting and strict import bounds.

## Ownership

- `preferences.ts` — local-only mute/block/category filters with optional storage persistence; `replicatedState()` is always `null` and `stripPersonalFields()` keeps prefs out of replicated saves.
- `visibility.ts` — render/search filtering across all surfaces, hidden placeholders preserving `settlementRef`, hide-vs-delete semantics, distinct traveler labels, text-node rendering.
- `moderation.ts` — validation of scoped/versioned moderator decisions and appeals, reason-code tables, scope-aware reversal-chain visibility index (`hiddenSubjects` is atlas-only; nation hides require `isHidden(subjectId, scope)`).
- `report.ts` — local report creation, default-redacted export, secret redaction, atlas map export whitelist.
- `imports.ts` — strict map import size/schema/depth/control-character and packet-shape limits.
- `text.ts` — shared bounded text, NFC, control-character rejection, HTML escaping and text-node helpers.
- `index.ts` — public export surface.

## Local Contracts

- No network/upload and no client-side durable authority: Rust decides durable effects; these helpers filter and validate views/exports only.
- Personal preferences must never enter replicated events, map exports or roots; hiding is not deletion and historical bytes remain.
- Nation-scoped moderator hides must never flatten into a global subject-ID block; pass the active scope to visibility checks.
- Replicated moderator records carry fixed machine codes and no free text; avoidable free text stays local.
- Untrusted text is rendered through DOM text nodes or escaped; control characters and oversize input are rejected.
- `packages/chat-client/src/` consumes `LocalPreferences` (mute/block) and `createLocalReport`; chat reports keep subject-only references (no message text).
- No shared UI/store edits here; wiring is proposed in `verification/reports/P07.md`.

## Work Guidance

- Keep helpers pure and deterministic; tests live under `tests/governance/`.
- Keep limits consistent with `contracts/legacy-world/src/v2/governance.rs` and `protocols/world/v2/specification.md` bounds.

## Typing

- Strict TypeScript, zero `tsc` errors (`npx tsc -p tsconfig.json 2>&1 | grep '^packages/safety'`). Public types: `ModerationDecision`/`ModerationScope`/`Appeal`/`VisibilityIndex`, `LocalPreferences` (+`PreferencesStorage`), `ProjectedItem`/`HiddenPlaceholder` (discriminated on `hidden`), `LocalReport`, `MapImport`, `TextOptions`.
- Untrusted inputs are typed `unknown` and narrowed by the validators; erasable syntax only.

## Verification

- `node --test tests/governance/governance.test.mjs` — FW-022/FW-023, permission matrix, moderation, visibility, redaction, imports.

## Child DOX Index

No child documents.

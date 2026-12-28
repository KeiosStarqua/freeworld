# packages/encounters/src/

## Purpose

Pure, UI-independent P10 encounter helpers and test/client mirror of `contracts/legacy-world/src/v2/encounter.rs`: deterministic state machine, content validation, NPC placement fallback, P06 reach/entry checks, P07 visibility projection and P13 client view models.

## Ownership

- `constants.ts` — fixed limits, actions, phases, labels/key hints, error type, snapshot field list.
- `hash.ts` — synchronous SHA-256 and canonical JSON for encounter/reward IDs and deterministic picks (browser + Node, no ambient randomness).
- `content.ts` — bounded registry validation, ID/selection formulas, NPC location fallback, entry path and NPC interaction (uses `packages/motion/src/`).
- `engine.ts` — `EncounterBook` / encounter state machine (Dormant → Telegraph → Collect → Resolve → Reward/Retreat → Closed), duplicate/idempotent handling, absent/rejoin/exit/continue-vote, Stewarded deadline guard, peaceful resolution, typed reward claims via an injected P08 economy adapter.
- `client.ts` — accessible encounter view (controls, keyboard focus order, text alternatives to color telegraphs, tutorial, fail/retry, journal, claim request) and P07 visibility projection via `packages/safety/src/`.
- `index.ts` — public export surface (values plus `export type *` from `types.ts`).
- `types.ts` — type-only public types: registry/content defs, `EncounterState`/`EncounterSnapshot`, `TurnOutcome` (discriminated on `phase`: victory/retreat/continue), action-result types, `EncounterEconomy`/`RewardReceipt` adapter ports and client view models.

## Local Contracts

- Durable authority remains Rust (`contracts/legacy-world/src/v2/encounter.rs`); this folder is client/test mirror only and never signs receipts or changes balances.
- No real-time clock, browser timer, ambient randomness or animation-frame state in the encounter engine; frame timing only reads projections.
- Rewards leave only through the P08 economy adapter (`grantSourceReward` / `grant_source_reward`) with typed signed source receipts; `rewardId = H(["freeworld-encounter-reward",1,encounterId,participant,slot])`.
- No edits to `apps/web/src/main.js`, `packages/world-client/src/store.js`, `packages/freenet-client/src/network.js` or `packages/renderer-three/src/scene.js`; P13 wires the view helpers.
- Keep JS and Rust rules aligned; record discrepancies as blocking integration notes.

## Typing

- Strict TypeScript, zero `tsc` errors (`npx tsc -p tsconfig.json 2>&1 | grep '^packages/encounters'`); erasable syntax only. `content.ts` keeps `any` confined to untrusted registry JSON parsing (validated before copying into typed defs).

## Verification

- `node --test tests/encounters/encounter.test.mjs` — FW-032/FW-033, determinism, party/travel, deadline, peaceful/guardian, NPC/P06/P07, client and seeded invariants.
- `P10_WRITE_EVIDENCE=1 node --test tests/encounters/encounter.test.mjs` — regenerates sanitized `verification/evidence/P10/` artifacts.
- Rust `contracts/legacy-world/src/v2/encounter.rs` embedded tests remain BLOCKED without a permitted build.

## Child DOX Index

No child documents.

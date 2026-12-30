# packages/motion/src/

## Purpose

Client-side movement helpers for P06: deterministic collision/reach checks,
run-length route encoding, octile A* planning, smooth camera prediction and
reconciliation to the last committed anchor. Durable authority remains Rust.

## Ownership

- `constants.ts` — movement bounds, costs, reach/AP constants, direction order and `MotionError`.
- `world.ts` — world overrides from realm buildings/cleared tiles, step/route validation, line-of-interaction, reach, recall landing, protected spawn and octile A*.
- `rules.ts` — JS mirror of P06 action/budget rules (`OPEN`/`stewarded`, Rest, signed-tick refill, spatial intent validation, recall/spawn/encounter checks).
- `prediction.ts` — `MotionPredictor` smooth hundredths prediction, 30/120 Hz endpoint clamping, reconcile and explicit-only retry; `onHere` never moves the authoritative anchor.
- `collision.ts` — Phase 02 fixed-point hundredths spatial helpers: bounds, capsule radius 35/height 170, 35° slope rational bound, water depth, obstacle footprints, swept segment/route validation, reach checks (gather 220, build 300), protected bounds, teleport/respawn validation.
- `nav.ts` — bounded octile A* (`NAV_MAX_EXPANDED_NODES=4096`) over a sparse/world `NavQuery` with deterministic tie-breaks and structured errors (`BLOCKED_PATH`, `UNLOADED_CHUNK`, `BUDGET_EXHAUSTED`, `ROUTE_TOO_LONG`), RLE route output and `SparseNavGrid`.
- `index.ts` — public exports for P13 integration (re-exports all modules).

## Local Contracts

- Durable authority remains Rust (`contracts/world/src/v2/motion.rs`); this folder only predicts and validates client intent, never grants balances, items or elapsed-time credit.
- Never move an authoritative avatar because a Here presence packet changed. Rejection reconciles prediction to the last committed anchor; retry requires a new explicit action.
- No edits to `packages/renderer-three/src/scene.ts`/`apps/web/src/main.ts` from P06; P13 wires `MotionPredictor` and `validateSpatialIntent` through its UI action adapter.
- P05-disabled Stewarded controls report explicit `STEWARDED_UNSUPPORTED`; Open remains usable.

- Strict TypeScript, erasable syntax only (no enum/namespace/parameter properties; class fields are declared explicitly). Public shapes are exported interfaces/types: `Tile`, `Direction` (constants); `Route`, `RouteRun`, `OverrideKind`, `HeightAt`, `MotionWorldOptions`, `RealmLike`, `RouteValidation`, `FoundRoute` (world); `Profile`, `Budget`, `Anchor`, `PlayerMotionState`, `MotionState`, `SpatialIntent`, `IntentAction`, `GameLike`, `SpatialValidation` (rules); `CommittedAnchor`, `AdvanceResult`, `RetryableIntent` (prediction). `index.ts` re-exports all values and these types.
- Typecheck: `npx tsc -p tsconfig.json 2>&1 | grep '^packages/motion'` must be empty.

## Verification

- `node --test tests/motion/motion.test.ts tests/motion/collision-nav.test.ts` — Node JS mirror acceptance tests FW-018..FW-021 plus collision/A*/prediction/data-volume checks.
- `P06_WRITE_EVIDENCE=1 node --test tests/motion/motion.test.ts` — regenerates sanitized `verification/evidence/P06/` artifacts.
- Rust `contracts/world/src/v2/motion.rs` tests are checked in but BLOCKED without a permitted build in this environment.

## Child DOX Index

No child documents.

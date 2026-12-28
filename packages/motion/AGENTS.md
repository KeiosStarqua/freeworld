# packages/motion/src/

## Purpose

Client-side movement helpers for P06: deterministic collision/reach checks,
run-length route encoding, octile A* planning, smooth camera prediction and
reconciliation to the last committed anchor. Durable authority remains Rust.

## Ownership

- `constants.js` — movement bounds, costs, reach/AP constants, direction order and `MotionError`.
- `world.js` — world overrides from realm buildings/cleared tiles, step/route validation, line-of-interaction, reach, recall landing, protected spawn and octile A*.
- `rules.js` — JS mirror of P06 action/budget rules (`OPEN`/`stewarded`, Rest, signed-tick refill, spatial intent validation, recall/spawn/encounter checks).
- `prediction.js` — `MotionPredictor` smooth hundredths prediction, 30/120 Hz endpoint clamping, reconcile and explicit-only retry; `onHere` never moves the authoritative anchor.
- `index.js` — public exports for P13 integration.

## Local Contracts

- Durable authority remains Rust (`contracts/legacy-world/src/v2/motion.rs`); this folder only predicts and validates client intent, never grants balances, items or elapsed-time credit.
- Never move an authoritative avatar because a Here presence packet changed. Rejection reconciles prediction to the last committed anchor; retry requires a new explicit action.
- No edits to `packages/renderer-three/src/scene.js`/`apps/web/src/main.js` from P06; P13 wires `MotionPredictor` and `validateSpatialIntent` through its UI action adapter.
- P05-disabled Stewarded controls report explicit `STEWARDED_UNSUPPORTED`; Open remains usable.

## Verification

- `node --test tests/motion/motion.test.mjs` — Node JS mirror acceptance tests FW-018..FW-021 plus collision/A*/prediction/data-volume checks.
- `P06_WRITE_EVIDENCE=1 node --test tests/motion/motion.test.mjs` — regenerates sanitized `verification/evidence/P06/` artifacts.
- Rust `contracts/legacy-world/src/v2/motion.rs` tests are checked in but BLOCKED without a permitted build in this environment.

## Child DOX Index

No child documents.

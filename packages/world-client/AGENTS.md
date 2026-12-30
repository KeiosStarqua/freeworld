# packages/world-client/

## Purpose

Browser durable world client: saved world state (`store.ts`), sync/outbox/storage/presence/map-import adapters and the v2 browser sync seam. Transport/packet/batch primitives live in `packages/freenet-client/`; durable authority remains Rust.

## Ownership

- `src/store.ts` — `session` app state, `freeworld-v2-*` saves, outbox/sync integration, staged traveler restore, explicit-confirmation map import, legacy v1 read-only opt-in, replay against the shared rules engine. Legacy/shared v1 heartbeat publishes signed v1 `Here` presence packets to the contract log (respecting `presence.enabled`, throttled when static) while local v2 `PresenceChannel` stays a same-page fallback. Shared WSv1 (`freeworld/v1/ws1-*`) sessions drive `RegionalPresenceManager` from the heartbeat and the fast `presenceUpdate(position, yaw)` feed (runtime calls it every 250 ms so moving samples reach the 2 Hz moving / 6 s idle cadence while the 1800 ms heartbeat stays the legacy/local presence and persistence cadence; region-grid subscriptions with hysteresis, caps, dedup, UI-only 15 s expiry), routing incoming `Here` samples only for maintained regions into the presence book/`view.visitors`; regional presence is live-only and never enters durable state or replay. Interest retries cap at 1 s (`DEFAULT_RETRY_MAX_MS`). Exports the public `WorldSession` interface (`regionalPresence` exposes the active manager).
- `src/types.ts` — local public/session/store/sync types (re-exported from `src/index.ts`); `TODO(protocol-types)` tracks convergence with `packages/protocol-types` once that package is final.
- `src/sync/` — P04 storage/outbox/coordination/presence/map-import/v2-adapter/projection/verify helpers + `atomic-file.ts`/`map-file.ts` for Node host-map tooling. `presence.ts` exports `PresenceBook`, `PresenceChannel`, `LocalPresenceTransport` and their options/result types; WSv1 presence bounds extend to canonical ±1048576 tiles while legacy v1 verifies at ±7200 hundredths. `regionalPresence.ts` implements bounded region-grid interest/subscription, adaptive sample cadence, per-region latest-sample caps, deterministic overflow/expiry, session/seq handoff dedup and an optional `onSample` presentation hook; wired into `store.ts` for WSv1. When the runtime injects `SessionPresenceOptions.regionalTransport` (shared WSv1 real `PresenceContractTransport` from `@freeworld/world-storage`), `store.ts` uses that per-region contract transport and does not route game-log `Here` packets; otherwise it falls back to `regionalTransport.ts`'s `SharedContractRegionalTransport` logical filter over signed game-log `Here` packets. External regional transports are owned/closed by the caller, not the store.
- Transport (`DurableTransportClient`), packet, and batch primitives are owned by `packages/freenet-client/` and re-exported through `src/sync/index.ts` for compatibility.

## Local Contracts

- Shared rules remain Rust-owned; JS mirrors are verification scaffolding only. No browser IndexedDB: `openDurableStorage` returns a per-session in-memory `DurableStorage` (`available: true`, `volatile: true`; `forceDeny` still returns an unavailable volatile descriptor), and durable state lives in Freenet contracts over WebSocket (`world-storage-game` or the v1 atlas; identity in `identity-vault`). Legacy v1 IndexedDB saves are no longer read (`openV1Legacy` returns unavailable).
- Verify untrusted incoming packets before mutating durable/local state; rejected/unauthenticated packets never enter saves or outbox.
- Node-only helpers (`atomic-file.ts`) must never be imported by browser bundles.
- Evidence writes are gated (`P04_WRITE_EVIDENCE=1`) and go under `verification/evidence/P04/`.
- `src/types.ts` is intentionally local until `packages/protocol-types` is settled; do not import `protocol-types` from this package yet (TODO converge shapes then).
- Public interfaces consumers (`packages/game-runtime` etc.) import from this package's entry: `WorldSession` (`store.ts`), `SessionOptions`/`DurableStorage`/`Identity`/`StagedRestore`/`MapImportPreview` (`types.ts`), and sync classes/types (`sync/*` via `sync/index.ts`).
- Vault-backed Freenet website sessions pass `identity`, `persistIdentity` (called on staged restore commit before swapping identity) and `volatileShared: true` (allows shared signed actions to use the in-memory outbox instead of failing closed; default shared volatile behavior remains rejected by FW-012).

## Work Guidance

- Keep TS mirrors byte-aligned with `contracts/world/src/v2/*.rs` and fixtures; do not weaken tests or hand-edit generated evidence.
- Erasable TypeScript only (Node 22 strips types natively; relative imports keep `.ts`), strict mode, no `any`/`@ts-expect-error` without a one-line reason.
- Rust presence rules live in `contracts/world/src/presence.rs`; do not claim Rust compile/native/WASM checks here.

## Verification

- Typecheck: `npx tsc -p tsconfig.json 2>&1 | grep '^packages/world-client/'` must be empty.
- `node --test --test-concurrency=1 tests/sync/*.test.ts` (timing-sensitive presence test assumes an unloaded host); `tests/sync/regional-presence-store.test.ts` covers WSv1 store wiring.
- `node --test tests/chat/store.test.ts tests/chat/world.test.ts tests/regression/*.test.ts` for session/chat/regression coverage.
- `P04_WRITE_EVIDENCE=1 node --test tests/sync/*.test.ts` regenerates sanitized `verification/evidence/P04/` artifacts.

## Child DOX Index

No child documents.

# tests/runtime/

## Purpose

Headless Node tests for `@freeworld/game-runtime`: boot/lifecycle, zustand store, pure selectors, typed commands, ports (storage/clock/location/renderer), safety prefs, locale, panels, chat snapshot and local encounter preview.

## Ownership

- `game-runtime.test.mjs` — boots the runtime with injected fake renderer/storage/clock and a real WASM rules engine over volatile storage; asserts store/selectors/commands and dispose cleanup.

## Local Contracts

- No DOM, React or Three.js imports; use the runtime's injected ports only.
- Solo/volatile storage tests must not open sockets or touch IndexedDB/network.
- Game rules stay in `artifacts/wasm/engine.wasm`; tests never duplicate rules or weaken existing suites.

## Work Guidance

- Add a focused test whenever a command, selector or port contract changes.
- Dispose every runtime instance (`finally`) so fake timers/listeners do not leak.

## Verification

- `node --test tests/runtime/*.test.mjs`
- Included in `npm run test:all`.

## Child DOX Index

No child documents.

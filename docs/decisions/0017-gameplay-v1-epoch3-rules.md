# 0017 · Gameplay-v1 rules profile: epoch 3 for respawn, build costs, quests and book ABI

Status: Accepted · Date: 2026-12-31

## Context

`crates/world-game` now ships rule fixes that change the runtime game contract
bytes: an explicit `Action::Respawn`, campfire/workbench build costs, starter
quest progress events, and authoritative quest/skill state in the `book` ABI.
Rebuilding `world-storage-game.wasm` changes its code hash, and the game
contract params include the rules epoch, so the game contract instance key
changes. Old epoch-2 contract state and signed packets must not be silently
reinterpreted or forked under the new rules.

ADR 0015 requires a new epoch/profile record for rule changes, with a fresh
domain/key, preservation of old history, frozen identity vault bytes and route/
config rollback rather than destructive mutation.

## Decision

- **New immutable gameplay profile.** The shared default world keeps its fixed
  `worldId` (`9bce1b77a739275f0635d5f7da7221dc911adb1ac56f7e8aa45d9d87cf0a60af`,
  seed `d56b7daf01ec5e1b588878362a2cc47c`, fixed owner/nonce) and advances its
  rules epoch from 2 to 3. `packages/world-storage/src/ids.ts` derives
  `defaultWorld()`/`deriveWorldForIdentity()` with epoch 3, so the game domain is
  `freeworld/v1/ws1-9bce1b77a739275f-e3`, `gameParams` has kind 6 with epoch 3,
  and the Freenet game contract key is `BLAKE3(codeHash(world-storage-game.wasm)
  || encodeParams(gameParams(worldId, 3, owner)))`. The release manifest and
  `SHA256SUMS` record the rebuilt artifact hashes and resulting epoch-3 key;
  never reuse an invented or old key.
- **Fresh shared world at epoch 3.** Existing epoch-2 game contract state and
  history stay untouched and read-only as the fallback history (old domain/key
  reachable for viewing/archive). Epoch-2 signed packets and state are rejected
  by the epoch-3 engine and game contract (`validate_state`/`update_state`);
  epoch-1 packets/state remain rejected as well. There is no silent import and
  no re-signing of old packets into epoch 3. Starting at epoch 3 means a fresh
  shared world.
- **Local/solo legacy bag migration unchanged.** Local/solo projected legacy
  `bag`-only state still migrates deterministically via `migrate_legacy_bag`
  with the same totals, instance IDs, metadata and explicit failure semantics
  as ADR 0015. Shared-world history is never migrated silently.
- **Frozen identity contracts.** `identity-vault.wasm` and
  `identity-vault-delegate.wasm` bytes stay frozen; existing vault keys depend
  on their code. Changing them requires a separate reviewed safe-migration plan.
- **Rollback.** Recovery is a route/config revert to the last compatible client
  targeting epoch 2 (previous domain/key), keeping both histories. Never
  destructively mutate or overwrite the epoch-3 contract; stop writes and show a
  recovery notice on invariant failure, collect sanitized evidence, and reconcile
  only through the published policy.
- **Verification.** `tests/world-storage/migration-epoch.test.ts` asserts default
  epoch 3, the `-e3` domain, an epoch-3 key differing from an explicitly
  computed epoch-2 key with the same wasm while `worldId`/seed/owner stay fixed,
  rejection of epoch-1/epoch-2 packets and state by the epoch-3 engine and real
  game contract WASM, and canonical inventory/bag sync with deterministic unique
  instances on replay. `tests/world-storage/terrace-profile.test.ts` asserts the
  default `ws1` engine domain is `-e3` and the solo terrace domain is
  `freeworld/v1/wst-9bce1b77a739275f-e3`. Release verification also requires
  rebuilt artifacts/manifest/SHA256SUMS, `verify-release.sh`, and a live sandbox
  page/`world.js` hash check before claiming deployment.

## Consequences

- Epoch-3 users start a fresh shared world; epoch-2 state remains viewable at
  its old contract key and is never silently forked or reinterpreted.
- Local/solo old `bag` state still migrates deterministically without losing
  totals or unique tools, with explicit failures on incompatible data.
- Contract key changes are expected on any rules/WASM change; future rule
  changes require a new epoch/profile ADR and the same explicit migration/
  rollback path.

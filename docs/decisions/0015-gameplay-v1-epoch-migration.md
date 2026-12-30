# 0015 · Gameplay-v1 rules profile: epoch 2 and explicit migration

Status: Accepted · Date: 2026-12-30

## Context

`crates/world-game` now implements the gameplay-v1 rules profile: canonical WSv1
terrain plus inventory/equipment, survival, progression, encounters, villages,
parties, markets and handoffs. Rebuilding `world-storage-game.wasm` changes its
code hash, and the game contract params change with the rules epoch, so the game
contract instance key changes. Old epoch-1 contract state must not be silently
reinterpreted or forked under the new rules.

Spec §4 (Migration and deployment) requires a new immutable game profile bound to
the canonical generator/content/rule version, per-data-type migration policy,
preservation of old history/fallback, frozen identity vault bytes, and route/config
rollback rather than destructive mutation.

## Decision

- **New immutable gameplay profile.** The shared default world keeps its fixed
  `worldId` (`9bce1b77a739275f0635d5f7da7221dc911adb1ac56f7e8aa45d9d87cf0a60af`,
  seed `d56b7daf01ec5e1b588878362a2cc47c`, fixed owner/nonce) and advances its
  rules epoch from 1 to 2. `packages/world-storage/src/ids.ts` derives
  `defaultWorld()`/`deriveWorldForIdentity()` with epoch 2, so the game domain is
  `freeworld/v1/ws1-9bce1b77a739275f-e2`, `gameParams` has kind 6 with epoch 2,
  and the Freenet game contract key is `BLAKE3(codeHash(world-storage-game.wasm)
  || encodeParams(gameParams(worldId, 2, owner)))`. For the artifact set verified
  with this ADR, code hash `b16d0caa5de2205d70880f038d33ade1738d725ff18726bf06d38f0483982302`
  gives epoch-1 key `4Pew4UHZTXmJftU7qHY1XaXfd9ToxSavd9wJafTDctZp` and epoch-2 key
  `3FVpsCoRaTcioj5XvUZBynGbw9uxJrqdbVK8NNTDkx4d`. The release manifest records
  the authoritative final generated artifact hashes/keys; never reuse an invented
  or old key.
- **Fresh shared world at epoch 2.** Existing epoch-1 shared game contract state
  stays untouched and read-only as the fallback history (old domain/key reachable
  for viewing/archive). Old epoch-1 signed packets are rejected by the epoch-2
  engine and game contract (`validate_state`/`update_state`); there is no silent
  import, no re-signing of old packets into epoch 2, and no reuse of epoch-1
  shared-world history. Starting at epoch 2 means a fresh shared world.
- **Local/solo Player state migration.** Legacy projected Player/Game JSON with
  only `bag` remains deserializable through Rust serde defaults and post-deserialize
  normalization: canonical `inventory` migrates deterministically via
  `inventory::migrate_legacy_bag` (owner = player public key), preserving item
  totals, turning unique tools into deterministic instances
  `mig:<pk>:<item>:<ordinal>` with `legacy-bag:<item>:<ordinal>` metadata and max
  durability, and keeping `bag` synced as the derived `inventory.item_totals()`
  view. Unknown items, capacity and weight overflow fail explicitly rather than
  truncating/losing items; zero entries are ignored. This applies only to local
  projected/solo state; shared-world history is never migrated silently.
- **Consent and one-time import.** Any future authenticated migration of local
  legacy material requires explicit consent, one import per eligible source root/
  profile/actor/asset, an explicit destination, and duplicate-restore idempotence
  checks; without reliable source proof/finality the default is fresh shared
  world plus legacy archive viewing/solo copy only.
- **Frozen identity contracts.** `identity-vault.wasm` and
  `identity-vault-delegate.wasm` bytes stay frozen; existing vault keys depend on
  their code. Changing them requires a separate reviewed safe-migration plan.
- **Rollback.** Recovery is a route/config revert to the last compatible client
  targeting epoch 1 (previous domain/key), keeping both histories. Never
  destructively mutate or overwrite the epoch-2 contract; stop writes and show a
  recovery notice on invariant failure, collect sanitized evidence, and reconcile
  only through the published policy.
- **Verification.** `tests/world-storage/migration-epoch.test.ts` asserts default
  epoch 2, `-e2` domain, epoch-2 key differing from epoch-1 with the same wasm
  while `worldId`/seed/owner stay fixed, rejection of epoch-1 packets/state by the
  epoch-2 engine and real game contract WASM, and canonical inventory/bag sync
  with deterministic unique instances. Rust unit/integration tests cover
  `migrate_legacy_bag` totals, deterministic unique IDs and explicit
  overflow/unknown-item failures (`crates/world-game/src/inventory.rs`,
  `crates/world-game/tests/gameplay_integration.rs`). Release verification also
  requires rebuilt artifacts/manifest/SHA256SUMS, `verify-release.sh`, and a live
  sandbox page/`world.js` hash check before claiming deployment.

## Consequences

- Epoch-2 users start a fresh shared world; epoch-1 state remains viewable at its
  old contract key and is never silently forked or reinterpreted.
- Local/solo old `bag` state migrates deterministically without losing totals or
  unique tools, with explicit failures on incompatible data.
- Contract key changes are expected on any rules/WASM change; future rule changes
  require a new epoch/profile ADR and the same explicit migration/rollback path.

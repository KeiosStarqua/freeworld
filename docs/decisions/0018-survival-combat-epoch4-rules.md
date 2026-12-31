# 0018 · Survival/combat rules profile: epoch 4 for healing, reach, gear and encounter limits

Status: Accepted · Date: 2027-01-01

## Context

`crates/world-game` now ships the second gameplay rules round: `bandage`,
`hide` and `water` items with heal/drink effects and a bandage recipe, rest HP
recovery, signed-position reach checks (`Action::At`), combat that starts from
the shared survival HP/stamina and equipped gear, template difficulty,
one reward claim per site and traveler, a per-player reward limit that ignores
the client enemy generation, milestone yield/effort effects, tier-scaled tool
yield and Combat XP on reward claims. `world-storage-game.wasm` and
`world-storage-engine.wasm` change bytes, so the game contract key changes and
old epoch-3 packets must not be replayed under the new rules (ADR 0015/0017).

## Decision

- **New immutable gameplay profile.** The fixed shared world keeps its
  `worldId`/seed/owner and advances its rules epoch from 3 to 4. The game
  domain becomes `freeworld/v1/ws1-9bce1b77a739275f-e4`, `gameParams` has kind
  6 with epoch 4, and the Freenet game contract key is derived from the new
  WASM code hash and params. Epochs 1–3 stay read-only (old domain/key kept for
  archive); epoch-1/2/3 packets and state are rejected by the epoch-4 engine and
  game contract.
- **Survival items are authoritative.** `bandage` (`Heal { hp: 15 }`), `water`
  (`Drink { hunger: 5 }`) and `hide` (material, stack 32) are in the Rust item
  registry. `bandage` is crafted from `cloth × 1 + fiber × 1` (output 2).
  `UseItem` applies `Food`, `Drink` or `Heal` to survival. `Rest` restores
  `+5` HP as well as `+40` stamina (still needs an owned camp and a ration) and
  is only rejected when both stamina and HP are full.
- **Signed position and reach.** `Action::At(x, z)` stores the traveler's
  self-reported tile (`Player.at`, additive, omitted when absent). When `at` is
  set, `Gather`, `Build`, `Remove`, `Tend`, `Reap`, `Rest`, `Travel`, `Note`,
  `Drop`, `Pickup`, `ChestStore`, `ChestTake` and `EncounterStart` require
  Chebyshev distance ≤ 3 tiles (`Too far away — move closer`). Players without
  `at` keep the legacy client-checked reach so old logs and the solo fallback
  replay unchanged. The runtime sends `At` on WSv1 only when the stored
  position is missing or more than one tile from the rendered position.
- **Combat uses shared survival and gear.** `EncounterStart`/`EncounterJoin`
  pass survival HP/stamina snapshots and gear modifiers (MainHand tool tier as
  weapon bonus, each equipped armor piece as +1 flat damage reduction, capped at
  4/8). Attack damage adds the weapon bonus; enemy strikes subtract armor after
  guard/dodge. `Settle` writes the final combat HP/stamina back into survival
  once. Encounter difficulty is derived from the template (small_game 1,
  boar_charge 2, ruin_guardian 3) instead of always 1.
- **Reward limits.** `EncounterBook.claimed_targets` stores `pk:site_key`
  (site key excludes the enemy generation). Starting an encounter at a target
  the actor already claimed is rejected (`You already claimed this target`), so
  bumping the generation number cannot farm the same site. Successful claims
  grant Combat XP (`5 × template difficulty`).
- **Milestones take effect.** Gather/Craft/Build/Tend spend
  `effective_effort_cost` stamina, `YieldBonus` adds to gather and harvest
  yields, and tool tier scales gather yield (`+2` per tier; the highest-tier
  usable tool is chosen, equipped wins ties). Recipe-unlock milestones stay
  informational so the starter quest chain cannot deadlock behind XP.
- **Verification.** `cargo test --offline --locked -p freeworld-world-game
  --lib` covers reach, tier/milestone yield and item/encounter difficulty;
  `tests/world-storage/migration-epoch.test.ts` asserts epoch 4, the `-e4`
  domain and rejection of epoch-1/2/3 packets/state; `terrace-profile.test.ts`
  asserts `-e4` for both `ws1` and `wst`; rebuilt WASMs, manifest,
  `SHA256SUMS`, `verify-release.sh` and the live sandbox page/`world.js` hash
  are required before claiming deployment.

## Consequences

- Epoch-4 users start a fresh shared world; epoch-3 state remains viewable at
  its old key. Any later rules change needs a new epoch/ADR and the same
  migration and rollback path.
- Reach is enforced against a client-signed position, not a server-simulated
  one: it stops accidental and unmodified-client remote actions, while a
  modified client can still claim any position (the same accountability model
  as presence).

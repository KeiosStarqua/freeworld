# Gameplay wire contract (WSv1 `Action`/projection)

Authoritative rules live in `crates/world-game/src/game.rs` and the domain
modules (`inventory.rs`, `encounter.rs`, `village.rs`, `survival.rs`,
`progression.rs`). This file is the JSON reference for the additive survival
MMO actions and projection fields wired into the `Game` reducer. All action
payloads are externally tagged like the existing `Action` enum:
struct variants are `{"Variant":{fields}}`, single-tuple variants are
`{"Variant":value}`, unit variants are `"Variant"`.

## Packet and action limits

- `Packet.m` (the serialized `[domain, pk, realm, parent, action]` tuple) is
  capped at **768 bytes**; `Packet.s` is 128 lowercase hex chars.
- One accepted action per packet. Duplicate encounter choice/resolve/settle
  and duplicate rewards are rejected with no state change.
- `Game::apply` derives a deterministic tick as `history.len() + 1` before the
  action; only accepted actions append history and advance the tick. Village
  recovery/activity and market order `created_tick`/expiry use that tick.
- Failed actions operate on cloned player/book/realm state and leave the game
  JSON unchanged.

## `Action` JSON shapes

### Inventory, equipment, drops and chests

`{"Inventory": <InventoryAction>}` — nested `InventoryAction` is also
externally tagged:

| Action | JSON |
|---|---|
| Move stack | `{"Inventory":{"MoveStack":{"from":0,"to":1,"count":2}}}` |
| Split stack | `{"Inventory":{"SplitStack":{"from":0,"to":1,"count":2}}}` |
| Merge stack | `{"Inventory":{"MergeStack":{"from":1,"to":0}}}` |
| Equip | `{"Inventory":{"Equip":{"slot_id":0,"target":"MainHand"}}}` |
| Unequip | `{"Inventory":{"Unequip":{"from":"MainHand","to":5}}}` |
| Use item | `{"Inventory":{"UseItem":{"slot_id":0}}}` |
| Use tool | `{"Inventory":{"UseTool":{"source":{"Slot":0},"tool_type":"Axe","min_tier":1,"durability_cost":1}}}` |
| Repair | `{"Inventory":{"Repair":{"slot_id":0,"units":1}}}` |
| Salvage | `{"Inventory":{"Salvage":{"slot_id":0}}}` |

- `EquipmentSlot`: `"MainHand" | "OffHand" | "Head" | "Body" | "Legs" | "Feet" | "Accessory"`.
- `ToolType`: `"Axe" | "Pick"`. `ToolSource`: `{"Slot":<slot>}` or
  `{"Equipped":<EquipmentSlot>}`.
- `InventoryAction::Grant`, `Drop` and `Pickup` are **rejected** inside
  `Action::Inventory` (`Grant` would mint; use `Action::Drop`/`Pickup` for the
  world). `UseItem` applies the item's `use_effect`: `Food { hunger }` calls
  `Survival::eat` and emits `eat:<item>`; `Drink { hunger }` (`water`, +5) calls
  `Survival::drink`; `Heal { hp }` (`bandage`, +15) calls `Survival::heal`.
  A failed effect (full hunger/HP, downed) consumes nothing.
- Registry additions: `water` (Food, stack 32, `Drink { hunger: 5 }`), `hide`
  (Material, stack 32) and `bandage` (Food, stack 32, `Heal { hp: 15 }`).
  `Craft("bandage")` costs `cloth 1 + fiber 1` and yields 2.
- Slots are `0..24` (24 slots, weight limit `4000` = 40.00 units). `weight_100`
  is emitted in projection.

| Action | JSON |
|---|---|
| Chest store | `{"ChestStore":{"x":0,"z":8,"item_id":"wood","qty":2}}` |
| Chest take | `{"ChestTake":{"x":0,"z":8,"item_id":"wood","qty":2}}` |
| World drop | `{"Drop":{"x":0,"z":10,"item_id":"wood","qty":3}}` |
| World pickup | `{"Pickup":{"x":0,"z":10,"item_id":"wood","qty":3}}` |

- Chests are buildings built with `Action::Build(x,z,"chest","")`, cost
  `plank × 4` (matches `content/gameplay-v1/buildings.json`). Owner-only ACL
  (`Only the chest owner can use this chest`). Chests use 24 slots and
  `40_000` weight hundredths (400.00).
- `Remove(x,z)` refuses a non-empty chest (`Chest is not empty`) and never
  destroys contents.
- Drops are bounded to **16 entries per tile / 256 per realm**, deterministic
  append order, and pickup moves items atomically into inventory. Unique tools
  keep their instance id and durability through drop/pickup. Unknown item ids,
  zero quantities, over-quantity and out-of-bounds coordinates are rejected.

### Survival and progression

| Action | JSON |
|---|---|
| Respawn (only while downed) | `"Respawn"` |
| Signed position | `{"At":[x,z]}` |

- `"Respawn"` calls `Survival::respawn()`: valid only when the player's survival
  status is `Downed`; otherwise rejected (`Traveler is not downed`) with no
  state change. On success HP becomes `50`, stamina `100` and status `Alive`.
- `Action::At(x, z)` stores `Player.at` (additive, omitted when absent). When
  `at` is set, spatial actions (`Gather`, `Build`, `Remove`, `Tend`, `Reap`,
  `Rest`, `Travel`, `Note`, `Drop`, `Pickup`, `ChestStore`, `ChestTake`,
  `EncounterStart`) require Chebyshev distance ≤ 3 tiles from `at`
  (`Too far away — move closer`). Players without `at` keep the legacy
  client-checked reach.
- `Rest` restores +40 stamina and +5 HP (ration spent; rejected only when both
  are full). Gather/Craft/Build/Tend pay milestone-reduced stamina
  (`effective_effort_cost`); `YieldBonus` milestones add to gather/harvest
  yields; tool tier adds `+2` yield per tier and the highest-tier usable tool
  is used.
- Starter quests are completable through implemented actions: `build:campfire`
  and `build:hut` (`a_place_to_rest`), `build:workbench`/`craft:chest`/
  `repair:tool` (`a_workshop`), `travel` via a portal (`beyond_the_shore`), and
  `offer`/`buy` via legacy `Offer`/`Buy` (`neighbor_in_need`).
- Build costs include `campfire` (`wood 3`, `stone 3`) and `workbench`
  (`plank 4`, `stone 2`).
- Progress events emitted by successful actions: `repair:tool` on
  `Inventory(Repair)`, `travel` on `Travel`, `offer` on `Offer`, `buy` on `Buy`
  (plus the existing gather/craft/build/tend/harvest/eat/rest events).

### Encounters

Canonical (`ws1-*`) domains only; legacy domains return
`Encounters require a canonical world`. `site` must identify a canonical
worldgen site descriptor (`id` or `template_id`, within 16 tiles) or wildlife
descriptor (`id` or `wildlife_id`, within 8 tiles) whose
`encounterTemplateId` matches `template`; safe-zone sites reject. `TargetRef`
uses the descriptor's stable id and the canonical realm for both `world` and
`realm`; the initiating actor is the sole initial participant and `x,z` is the
anchor/target tile. `StartRequest` snapshots inventory totals and equipment
unless overridden. Encounter ids are returned in the history label; query
`game.encounters.encounters`.

| Action | JSON |
|---|---|
| Start | `{"EncounterStart":{"template":"ruin_guardian","site":"<site-or-wildlife-id>","x":-1178,"z":-753,"generation":7}}` |
| Join | `{"EncounterJoin":"<encounter-id>"}` |
| Begin | `{"EncounterBegin":"<encounter-id>"}` |
| Choice | `{"EncounterChoice":{"encounter":"<id>","turn":1,"choice":{"Attack":{"target":"enemy","style":"heavy"}}}}` |
| Resolve | `{"EncounterResolve":{"encounter":"<id>","turn":1}}` |
| Retreat | `{"EncounterRetreat":"<encounter-id>"}` |
| Peaceful | `{"EncounterPeaceful":{"encounter":"<id>","story_id":"story:ruin_truce"}}` |
| Settle | `{"EncounterSettle":"<encounter-id>"}` |
| Claim | `{"EncounterClaim":"<encounter-id>"}` |
| Missing | `{"EncounterMissing":"<encounter-id>"}` |
| Respawn | `{"EncounterRespawn":"<encounter-id>"}` |

- `EncounterStart` sets difficulty from the template (small_game 1,
  boar_charge 2, ruin_guardian 3), starts combat HP/stamina from the traveler's
  shared survival state and passes gear modifiers (MainHand tool tier as weapon
  bonus, +1 armor per equipped non-weapon piece, caps 4/8). Attack damage adds
  the weapon bonus; enemy strikes subtract armor after guard/dodge.
- `EncounterSettle` writes the final combat HP/stamina back into every
  participant's survival state once (first settle only).
- `EncounterClaim` grants Combat XP (`5 × template difficulty`). Each traveler
  can claim a reward from a given target site/template once
  (`claimed_targets` stores `pk:site_key`, independent of the enemy
  generation); a new generation cannot re-farm it (`You already claimed this
  target`).
- `Choice` JSON: `{"Attack":{"target":"enemy","style":"light"|"heavy"}}`,
  `"Guard"`, `"Dodge"`, `{"UseItem":{"item_ref":"berries"}}`,
  `{"Support":{"target":"<pk>"}}`, `"Retreat"`.
- Start rejects bounds/site/template mismatch, active overlap
  (`Another encounter is active here` / `Already in an active encounter`),
  consumed generation (`Enemy generation is already consumed`) and party > 4
  by default (module allows up to 8).
- `EncounterChoice` consumes used encounter items from authoritative
  inventory; `UseItem` requires the item in the recorded snapshot and reduces
  the real inventory exactly once. Duplicate same-choice/turn resolution and
  already-settled settles are rejected (module keeps its own idempotent API).
  Duplicate claims reject `Reward already claimed`.
- Combat victory creates per-player rewards; `EncounterClaim` routes through
  `EncounterBook::claim_reward` into inventory; if capacity/weight fails the
  bundle becomes claimable escrow (`RewardStatus::Escrowed`) and can be claimed
  after freeing space. `EncounterSettle` marks the generation consumed.
- Resolved downed participants are passed through
  `apply_defeat_to_survival`; `EncounterRespawn` calls
  `apply_respawn_to_survival` for the caller.

### Villages (governance, treasury, projects)

All use `VillageBook` bundle types `Bundle = BTreeMap<item_id, u32>` (≤ 16
entries, quantities ≤ 1_000_000). `Role` JSON: `"Owner"`, `"Steward"`,
`"Builder"`, `"Member"`, `"Visitor"`. Claim rectangles are bounded by
`claim_rect` (≤ 4096 tiles, `±1_000_000`) and must be inside the realm bounds.

| Action | JSON |
|---|---|
| Found | `{"VillageFound":{"id":"v1","name":"Haven","x":10,"z":10,"w":2,"h":2}}` |
| Expand claim | `{"VillageExpand":{"village":"v1","x":12,"z":10,"w":1,"h":1}}` |
| Join (open policy) | `{"VillageJoin":{"village":"v1"}}` |
| Request join | `{"VillageRequest":{"village":"v1"}}` |
| Approve request | `{"VillageApprove":{"village":"v1","target":"<pk>","role":"Member"}}` |
| Reject request | `{"VillageReject":{"village":"v1","target":"<pk>"}}` |
| Invite | `{"VillageInvite":{"village":"v1","target":"<pk>"}}` |
| Set role | `{"VillageSetRole":{"village":"v1","target":"<pk>","role":"Builder"}}` |
| Kick | `{"VillageKick":{"village":"v1","target":"<pk>"}}` |
| Leave | `{"VillageLeave":{"village":"v1"}}` |
| Set policy | `{"VillageSetPolicy":{"village":"v1","policy":{"admission_open":true,"visitor_harvest":false,"visitor_build":false,"visitor_storage":false,"visitor_door":false,"steward_recovery_ticks":1000}}}` |
| Propose owner | `{"VillageProposeOwner":{"village":"v1","target":"<pk>"}}` |
| Accept owner | `{"VillageAcceptOwner":{"village":"v1"}}` |
| Cancel owner transfer | `{"VillageCancelOwner":{"village":"v1"}}` |
| Recover abandoned | `{"VillageRecover":{"village":"v1"}}` |
| Treasury deposit | `{"VillageDeposit":{"village":"v1","items":{"wood":4}}}` |
| Treasury withdraw | `{"VillageWithdraw":{"village":"v1","items":{"wood":2},"approver":null}}` |
| Create project | `{"VillageProjectCreate":{"village":"v1","id":"p1","definition":"well","x":12,"z":12,"required":{"wood":4,"stone":2}}}` |
| Contribute | `{"VillageProjectContribute":{"village":"v1","id":"p1","items":{"wood":2}}}` |
| Block project | `{"VillageProjectBlock":{"village":"v1","id":"p1","reason":"Flooded"}}` |
| Cancel project | `{"VillageProjectCancel":{"village":"v1","id":"p1"}}` |
| Complete project | `{"VillageProjectComplete":{"village":"v1","id":"p1"}}` |

- Founding consumes exactly `village::founding_cost()` (`wood 10`, `stone 10`)
  from the founder inventory into treasury.
- `definition` must be one of `bridge`, `well`, `mill`,
  `communal_workshop`, `watchtower`, `community_hall`.
- Deposits/contributions remove items from the actor inventory atomically;
  withdrawals/refunds grant into the actor/contributor inventories atomically
  (failure to fit refunds rejects the whole action). Cancelling a project
  credits each contributor's exact refund once; completing once is enforced.
- Withdrawal requires Owner, or Steward with `approver` equal to the current
  Owner. Only the named successor can accept ownership. Steward recovery is
  explicit via deterministic tick (`last_active_tick + steward_recovery_ticks`).

### Parties

| Action | JSON |
|---|---|
| Create | `{"PartyCreate":{"id":"p1","capacity":4}}` |
| Invite | `{"PartyInvite":{"party":"p1","target":"<pk>"}}` |
| Accept | `{"PartyAccept":{"party":"p1"}}` |
| Kick | `{"PartyKick":{"target":"<pk>"}}` |
| Leave | `"PartyLeave"` |

Capacity is `4..=8`; a player belongs to at most one party; the leader is
deterministically reassigned to the smallest remaining public key on leader
leave and the party dissolves when empty.

### Markets (new escrow market; legacy Offer/Buy/Cancel unchanged)

`VisibilityPolicy`: `"Public"`, `"PartyScoped"`, `"VillageScoped"`,
`"Private"`. Orders need a funded market account; deposits/withdrawals move
items between player inventory and the market account atomically. Expiry and
fills use the deterministic game tick; `expires` is an optional absolute tick
(`null` or omitted = no expiry). Orders lock per-unit escrow from the seller's
market account; fills exchange escrow/payment between buyer and seller market
accounts; cancel/expire refund remaining escrow to the seller account.
Withdraw back to inventory after fill/cancel/expire.

| Action | JSON |
|---|---|
| Deposit | `{"MarketDeposit":{"market":"m1","items":{"wood":20}}}` |
| Withdraw | `{"MarketWithdraw":{"market":"m1","items":{"wood":4}}}` |
| Create order | `{"MarketOrder":{"market":"m1","id":"o1","give":{"wood":2},"want":{"stone":3},"qty":5,"visibility":"Public","expires":null}}` |
| Fill order | `{"MarketFill":{"market":"m1","id":"o1","qty":2}}` |
| Cancel order | `{"MarketCancel":{"market":"m1","id":"o1"}}` |
| Expire order | `{"MarketExpire":{"market":"m1","id":"o1"}}` |

### Handoffs (two-signature escrow transfers)

Handoff accounts hold bundles and enforce capacity; deposit/withdraw move
items through player inventory. `HandoffPropose` verifies an Ed25519 signature
(`sig`: 128 lowercase hex chars) from the proposer over the canonical
`serde_json::to_vec(&HandoffTerms)` bytes with field order
`id,proposer,counterparty,give,want` (BTreeMap keys sorted; `proposer` is the
action sender). `HandoffAccept` verifies the counterparty's signature over the
same bytes; `HandoffCancel` verifies the proposer's signature. Accepted
offers exchange account bundles atomically; cancelled offers keep account
balances available for withdrawal.

| Action | JSON |
|---|---|
| Open account | `{"HandoffOpen":{"capacity":10}}` |
| Deposit | `{"HandoffDeposit":{"items":{"wood":2}}}` |
| Withdraw | `{"HandoffWithdraw":{"items":{"stone":1}}}` |
| Propose | `{"HandoffPropose":{"id":"h1","counterparty":"<pk>","give":{"wood":1},"want":{"stone":1},"sig":"<128hex>"}}` |
| Accept | `{"HandoffAccept":{"id":"h1","sig":"<128hex>"}}` |
| Cancel | `{"HandoffCancel":{"id":"h1","sig":"<128hex>"}}` |

## Projection fields

### `Player` (additive)

```json
{
  "name": "Scout 12345",
  "realm": "haven",
  "bag": {"wood": 3},
  "inventory": {
    "owner": "<pk>",
    "capacity_slots": 24,
    "weight_limit_100": 4000,
    "weight_100": 150,
    "slots": {
      "0": {"slot_id": 0, "item_id": "wood", "qty": 3, "quality": 0, "instance_id": null}
    },
    "unique_items": {
      "mig:<pk>:axe:0": {
        "instance_id": "mig:<pk>:axe:0",
        "item_id": "axe",
        "durability": 100,
        "quality": 0,
        "binding": null,
        "metadata_hash": "legacy-bag:axe:0"
      }
    },
    "equipment": {"MainHand": "mig:<pk>:axe:0"},
    "revision": 4
  },
  "homes": {},
  "memberships": {},
  "survival": {
    "hp": 100, "hunger": 80, "stamina": 100, "status": "Alive",
    "effort_counter": 0, "spawn_anchor": {"realm": "haven", "x": 0, "z": 8}
  },
  "progress": { "...": "CharacterProgress (skills/active_quests/completed_quests/...)" }
}
```

- `inventory` and the legacy `bag` are always synchronized: `bag` is derived
  as `inventory.item_totals()` after every accepted mutation (bag entries are
  item id -> total quantity, including equipped uniques). `inventory` is the
  source of truth once present. Old views/packets without `inventory` migrate
  deterministically from `bag` via `inventory::migrate_legacy_bag(pk, bag)` with
  owner = player public key; old `bag`-only states still deserialize (serde
  defaults + `Game` post-deserialize normalization).
- Old item ids are preserved in the compact registry; legacy 32-hex community
  design item ids are accepted as stackable materials so old bags don't lose
  them. Encounter reward `hide` and the medical/drink items `bandage`/`water`
  are now registered; other unknown non-hex items still trigger encounter
  escrow rather than inventing an item definition.
- `inventory.weight_100` is a computed serialization field (current weight in
  hundredths); it is ignored on deserialize.
- `survival`/`progress` remain additive with existing defaults.

### `Game` and `Realm` (additive, serde-defaulted)

```json
{
  "players": {},
  "realms": {
    "haven": {
      "...": "existing fields",
      "containers": {"0,8": "<Inventory JSON>"},
      "drops": {"10,10": [{"drop_id":"drop:<pk>:<rev>:<slot>","owner":"<pk>","item_id":"wood","qty":3,"quality":0,"unique":null}]}
    }
  },
  "designs": {},
  "history": [],
  "encounters": {
    "encounters": {}, "active_by_actor": {}, "active_by_target": {},
    "consumed_generations": [], "claimed_targets": [], "max_participants": 4
  },
  "villages": {"land": {"roads": [], "spawns": []}, "villages": {}, "revision": 0},
  "parties": {"parties": {}, "membership": {}, "revision": 0},
  "markets": {},
  "handoffs": {"accounts": {}, "offers": {}, "revision": 0}
}
```

- `containers` is keyed by building tile `"x,z"`; `drops` is keyed by tile
  `"x,z"` with ordered dropped items.
- `Game::validate()` checks inventory/bag sync, survival/progress validity,
  container inventories and all module book invariants.

## ABI queries

- Worldgen JSON ABI (`crates/worldgen/src/lib.rs`): `"sites"` with
  `{seed,worldId,epoch,bounds...,x,z,r}` returns `{"sites":[SiteDescriptor...]}`;
  `"wildlife"` with `{...,cx,cz}` returns `{"wildlife":[WildlifeDescriptor...]}`.
- Browser engine ABI (`crates/world-game/src/browser.rs`): canonical domains
  add `"sites" {domain,x,z,r?}` (radius clamped 0..1024) and `"wildlife"
  {domain,cx,cz}`; legacy domains return empty arrays. `"book"` returns
  `{craft, build, quests, skills}`: `craft`/`build` are the authoritative recipe
  and build-cost maps; `quests` is `progression::quest_registry()`; `skills` is
  `{maxLevel, xpThresholds (10 cumulative values starting at 0), ids,
  milestones}` from `progression`. `tile`, `resources`, `merge`, `try`, `reset`
  are unchanged. The browser UI reads quests/skills from `book`, never from
  `content/gameplay-v1/*.json`.
- Rust helpers in `canonical.rs`: `sites_near(x,z,radius)`, `site_at(x,z)`,
  `wildlife_in_chunk(cx,cz)`, `wildlife_at(x,z)`.

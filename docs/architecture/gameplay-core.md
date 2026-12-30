# Playable survival core — implemented foundation

Status: foundational modules implemented and unit-tested; UI/game-loop wiring is
in progress. See `FreeWorld-Playable-Survival-MMO-Implementation-Spec-v1.md` for
the full 11-phase roadmap and ADR 0014 for canonical WSv1 rules.

## Wired into the playable browser path

- **Canonical WSv1 gameplay rules** (`crates/world-game/src/{canonical,game,profile,browser}.rs`):
  - `ws1-<hex>-e<epoch>` domains query canonical `fw-geography-1` height, water,
    vegetation entities and deterministic surface stone/crystal resources.
  - Bounds expand to `-1048576..=1048575`; legacy domains keep ±72.
  - Engine ABI adds `tile {x,z}` and `resources {cx,cz}`; legacy `grid` stays for
    legacy domains/tests.
  - Gather/Craft/Build/Home use canonical rules and settlement structure blocking.
- **Game-rules survival/progression wiring** (`game.rs`):
  - Player JSON is additive: `survival` (hp/hunger/stamina/status/effort/spawn)
    and `progress` (skills/quests/unlocked) default deterministically for old views.
  - Gather/Mining/Craft/Build/Tend/Reap spend survival effort atomically (failed
    or duplicated actions consume nothing; downed/exhausted rejects cleanly).
  - New actions `{Eat: item}`, `{Rest: [x,z]}`, `{QuestAccept: id}`,
    `{QuestClaim: id}`; food/ration consumption and quest item rewards are atomic.
  - Exchange-derived XP awards use per-packet effect IDs through
    `CharacterProgress::apply_effect` for dedup/replay convergence; quest
    objective events advance from applied actions.
  - Inventory/equipment/chest actions remain in the standalone `inventory.rs`
    module pending Game/UI wiring.
- **Runtime/UI survival & progression**:
  - `packages/game-runtime` adds `eat/rest/acceptQuest/claimQuest` commands and
    `selectSurvival`/`selectSkills`/`selectQuests`/`selectEquipment` projections
    driven only by confirmed view state + `content/gameplay-v1` registry.
  - Traveler/Pack/Journal/Guide panels show accessible HP/hunger/stamina bars,
    food actions, rest, equipment/durability, skill XP levels and quest
    accept/claim controls; legacy views without new fields simply omit them.
- **Renderer/runtime**:
  - `streamRenderer.ts` removes the legacy grid overlay, resolves resources from
    canonical chunk entities plus `resources` surface entities, renders crystal
    models, hides harvested/building entities in both Original and Strata, and
    exposes `resourceAt(x,z)` for starter goals and prompts.
  - Movement uses `packages/motion` collision helpers (buildings, resources,
    steep slopes, unloaded chunks) and bounded A* click-to-move (blocked goal
    tiles stop adjacent).
  - WSv1 presence bounds cover canonical coordinates; client `verifyPacket`
    keeps legacy ±7200 hundredths for non-`ws1` domains.
- **Domain foundation modules** (compiled in `world-game`; survival/progression
  are wired into `Game`, others are standalone pending runtime/UI wiring):
  - `inventory.rs` — stacks/unique items, 24 slots/40.00 weight, atomic
    plan/commit, equipment/tools/durability, drops, containers transfer, repair,
    salvage, deterministic legacy bag migration.
  - `survival.rs` — hp/hunger/stamina, effort costs, hunger drain, food, rest,
    downed/respawn/revive.
  - `progression.rs` — 8+ skills, thresholds/perks, effect-id XP dedup, quests and
    atomic claim-once rewards.
  - `encounter.rs` — deterministic cooperative PvE reducer, bounded participants,
    choices/damage/telegraphs, missing-participant policy, claim-once rewards and
    escrow on full inventory, death/respawn hooks.
  - `village.rs` — village roles/claims/policies, parties, treasury/projects,
    market orders/escrow and handoff rules (standalone domain foundation).
- **Content registry** (`content/gameplay-v1/`): validated JSON definitions for
  items, recipes, buildings, foods/survival tuning, skills, quests, biomes,
  resources, wildlife, encounters, NPCs and sites; `pnpm content:validate`
  produces a pinned digest.
- **Worldgen sites** (`crates/worldgen/src/sites.rs`): deterministic POI and
  wildlife descriptors with stable IDs, bounds/spacing/biome validity; frozen
  chunk golden output unchanged.
- **Persistence** (`packages/world-storage`): `NodePatchReader` (separate
  terrain/entities contract WASM bytes), chunk-wide terrain/entity merge,
  deterministic entity resolution, snapshot/version roots and
  `openShardReconcile` GET→subscribe→gap-GET/polling with fencing. Streamer
  accepts an injected `PatchReader`; browser runtime wiring needs terrain/entity
  contract WASM ports and a persistent node connection before enabling.
- **Presence** (`packages/world-client`): `RegionalPresenceManager` with bounded
  region subscriptions/hysteresis, adaptive 2 Hz moving / 6 s idle cadence,
  per-region latest-sample caps, session/seq handoff dedup and UI-only expiry.
- **Bounded history foundation** (`crates/world-protocol/src/checkpoint.rs`):
  canonical archive segments/chunking, chain validate/divergence, tail-extension
  vs full-replay planning, storage budget/summary metrics and optional
  stewarded-pilot finality certificate checks; advisory only, existing wire
  state bytes unchanged.

## Verification commands

```bash
cargo test --offline -p freeworld-worldgen -p freeworld-world-game -p freeworld-world-protocol # via pueue rust group
node --test tests/world-storage/*.test.ts tests/render/*.test.ts tests/runtime/*.test.ts
node --test tests/motion/*.test.ts tests/sync/*.test.ts tests/content/*.test.ts
pnpm content:validate
pnpm typecheck
```

## Remaining integration work

- Wire inventory/equipment/chest actions into `Game`/UI and action-adapter
  types (panels already render inventory/equipment fields if present).
- Wire encounter/village/site/wildlife rules into runtime commands/renderer/UI
  and the signed game log with reach validation.
- Enable browser `NodePatchReader` (terrain/entities WASM ports, persistent
  socket transport, entity/terrain write path) and explicit epoch/profile
  migration for the new game contract key.
- Wire regional presence into the active transport/UI and add real multi-browser
  and load evidence.
- Full browser/desktop/mobile playtest and 30–60 minute loop validation.

# Playable survival core — implemented foundation

Status: foundational modules implemented and unit-tested; authoritative
gameplay-wire actions are wired through the runtime/UI playable path (`tests/runtime/authoritative-actions.test.ts`,
`tests/ui/authoritative-selectors.test.ts`); human playtest remains open. See
`FreeWorld-Playable-Survival-MMO-Implementation-Spec-v1.md` for the full 11-phase
roadmap and ADR 0014 for canonical WSv1 rules.

## Wired into the playable browser path

- **Canonical WSv1 gameplay rules** (`crates/world-game/src/{canonical,game,profile,browser}.rs`):
  - `ws1-<hex>-e<epoch>` domains query canonical `fw-geography-1` height, water,
    vegetation entities and deterministic surface stone/crystal resources.
  - Bounds expand to `-1048576..=1048575`; legacy domains keep ±72.
  - Engine ABI adds `tile {x,z}`, `resources {cx,cz}`, `sites {x,z,r}` and
    `wildlife {cx,cz}` (canonical domains; legacy domains return empty
    sites/wildlife and keep `grid` for legacy tests).
  - Gather/Craft/Build/Home use canonical rules and settlement structure blocking.
- **Game-rules survival/progression/inventory/encounters/economy wiring** (`game.rs`):
  - Player JSON is additive: `inventory` (24 slots, weight, stacks, unique
    items, equipment, revision; migrated deterministically from legacy `bag`
    when absent), `survival` (hp/hunger/stamina/status/effort/spawn) and
    `progress` (skills/quests/unlocked). `bag` stays synced as the derived
    `inventory.item_totals()` view for old selectors/tests.
  - Gather/Mining/Craft/Build/Tend/Reap spend survival effort and operate
    atomically through canonical inventory; tool bonus uses equipped/carried
    unique tools with durability spent only on accepted gathers; Eat/Rest
    consume from inventory; quest item rewards grant into inventory.
  - New `{Inventory: <InventoryAction>}` action (grant/world Drop/Pickup
    rejected, food UseItem applies survival), `ChestStore`/`ChestTake` with
    persistent per-realm `containers`, bounded per-realm `drops` with
    `Drop`/`Pickup`, chest building cost `plank × 4` and non-empty remove guard.
  - Encounter actions (`EncounterStart/Join/Begin/Choice/Resolve/Retreat/Peaceful/Settle/Claim/Missing/Respawn`)
    wire the Rust `EncounterBook` into `Game`: canonical site/wildlife
    validation, snapshots, item consumption from inventory, defeat/respawn
    survival hooks, claim-once rewards via inventory with escrow on full
    inventory, generation consumption on settle.
  - Village/party/market/handoff actions wire `VillageBook`, `PartyBook`,
    `Market` and `HandoffBook` into `Game` with atomic inventory/escrow
    movement, deterministic history tick, exact project refunds/completion and
    market/handoff withdrawals. Legacy `Offer/Buy/Cancel` trade stays intact
    and now moves items through canonical inventory.
  - Exchange-derived XP awards use per-packet effect IDs through
    `CharacterProgress::apply_effect` for dedup/replay convergence; quest
    objective events advance from applied actions.
  - Full action JSON shapes, projection fields and limits are documented in
    `docs/architecture/gameplay-wire.md`.
- **Runtime/UI survival & progression**:
  - `packages/game-runtime` adds `eat/rest/acceptQuest/claimQuest` commands and
    `selectSurvival`/`selectSkills`/`selectQuests`/`selectEquipment` projections
    driven only by confirmed view state + `content/gameplay-v1` registry.
  - Authoritative gameplay-wire commands are wired in `runtime.ts`:
    inventory (`moveStack/splitStack/mergeStack/equip/unequip/useItem/repair/salvage/dropItem/pickupItem/chestStore/chestTake`),
    encounters (`startWorldEncounter/joinEncounter/beginEncounter/encounterChoice/resolveEncounterAction/retreatEncounter/peacefulEncounter/settleEncounter/claimEncounter/missingEncounter/respawnEncounter`),
    villages/projects (`foundVillage`…`completeVillageProject`), parties, escrow
    markets and signed handoffs (`proposeHandoff/acceptHandoff/cancelHandoff` sign
    canonical `HandoffTerms` bytes with the session identity). `sitesNear` /
    `wildlifeInChunk` expose the canonical engine `sites`/`wildlife` ABI ops.
    Local P10 preview commands remain labelled sandbox preview only.
  - Selectors add `selectInventory(...).inventory`/`selectInventoryModel`,
    `selectTargetTile`, `selectWorldEncounters`, `selectVillages`,
    `selectParties`, `selectMarkets` and `selectHandoffs`; all legacy views stay
    null/absent-safe.
  - Traveler/Pack/Journal/Guide panels show accessible HP/hunger/stamina bars,
    food actions, rest, equipment/durability, skill XP levels and quest
    accept/claim controls; Pack adds the 24-slot grid, slot actions, chest/drops;
    Map adds authoritative encounter controls; Village/Market add village,
    project, party, market-order and signed-handoff controls; legacy views
    without new fields simply omit them.
- **Renderer/runtime**:
  - `streamRenderer.ts` removes the legacy grid overlay, resolves resources from
    canonical chunk entities plus `resources` surface entities, renders crystal
    models, hides harvested/building entities in both Original and Strata, and
    exposes `resourceAt(x,z)` for starter goals and prompts. Wild tree models
    render at 1.8× scale in both Original (`streamModels.ts` `TREE_SCALE`) and
    Strata (`procedural/index.ts` pooled `pine`/`broadleaf`).
  - Tree gathering is a 2 s client interaction channel in the runtime
    (`harvest` state, HUD progress bar, cancelled by movement/selection/panel);
    the authoritative `Gather` action is unchanged and remains deterministic.
  - Movement uses `packages/motion` collision helpers (buildings, resources,
    steep slopes, unloaded chunks) and bounded A* click-to-move (blocked goal
    tiles stop adjacent).
  - WSv1 presence bounds cover canonical coordinates; client `verifyPacket`
    keeps legacy ±7200 hundredths for non-`ws1` domains.
- **Domain modules** (compiled in `world-game`; wired into `Game` actions and
  runtime/UI commands/panels):
  - `inventory.rs` — stacks/unique items, 24 slots/40.00 weight, atomic
    plan/commit, equipment/tools/durability, drops, containers transfer, repair,
    salvage, deterministic legacy bag migration, computed `weight_100`
    projection field.
  - `survival.rs` — hp/hunger/stamina, effort costs, hunger drain, food, rest,
    downed/respawn/revive.
  - `progression.rs` — 8+ skills, thresholds/perks, effect-id XP dedup, quests and
    atomic claim-once rewards.
  - `encounter.rs` — deterministic cooperative PvE reducer, bounded participants,
    choices/damage/telegraphs, missing-participant policy, claim-once rewards and
    escrow on full inventory, death/respawn hooks.
  - `village.rs` — village roles/claims/policies, parties, treasury/projects,
    market orders/escrow (with bounded `withdraw`), handoff rules (with bounded
    `withdraw`).
- **Content registry** (`content/gameplay-v1/`): validated JSON definitions for
  items, recipes, buildings, foods/survival tuning, skills, quests, biomes,
  resources, wildlife, encounters, NPCs and sites; `pnpm content:validate`
  produces a pinned digest.
- **Worldgen sites** (`crates/worldgen/src/sites.rs`): deterministic POI and
  wildlife descriptors with stable IDs, bounds/spacing/biome validity; frozen
  chunk golden output unchanged. `WorldGenerator.sites(world,x,z,r)` (radius
  clamped 0..1024) and `wildlife(world,cx,cz)` wrap the bounded JSON ABI ops with
  typed `SiteDescriptor`/`WildlifeDescriptor` exports and coordinate validation.
- **Sites/wildlife rendering** (`packages/renderer-three`): both Original and
  Strata render deterministic POI markers (village, abandoned_camp, ore_deposit,
  ruins, scenic_viewpoint, forest_grove; distinct procedural models in each
  style) and bounded decorative wildlife per chunk (rabbit/deer/boar/stone
  guardian silhouettes) from the rules engine's canonical `sites`/`wildlife`
  ops. Queries use bounded LRU caches, dedupe stable IDs across overlapping
  queries/chunks, skip blocked tiles and expose additive visual queries
  (`sitesNear`, `wildlifeNear`, `info().sites`/`info().wildlife`). Wildlife
  positions/poses are decorative-only (never authoritative for encounters,
  loot or HP) and reduced motion freezes the cosmetic idle/wander.
- **Persistence** (`packages/world-storage`): `NodePatchReader` (separate
  terrain/entities contract WASM bytes), chunk-wide terrain/entity merge,
  deterministic entity resolution, snapshot/version roots and
  `openShardReconcile` GET→subscribe→gap-GET/polling with fencing. The browser
  build now bakes `world-storage-terrain.wasm`/`world-storage-entities.wasm`
  (`FW_WS1_TERRAIN_WASM`/`FW_WS1_ENTITIES_WASM`) into `RuntimePorts.ws1`, and
  shared WSv1 boot creates a persistent bounded `WorldStorageNode` transport +
  `openBrowserWorldStorage` (verified `NodePatchReader`, shard reconcile
  watchers, bounded `WorldPatchWriter`). `WorldStreamer` receives the verified
  patch reader, watches loaded chunks and applies verified shard updates through
  its renderer subscription; `runtime.getWs1PatchStatus()` / `ws1.onPatchStatus`
  expose verified-shard/degraded mode, and node failures fall back to locally
  generated chunks with a notice. `WorldEditController` (`editor.ts`) derives
  deterministic revisions from streamer + verified remote shards, signs terrain
  (`editable`) and entity (`editEntity`) records for a writer in the world's fixed
  `writers` allowlist, applies them optimistically to the streamer, writes via
  `WorldPatchWriter` and supports bounded `pendingStatus`/`retryPending`. Runtime
  commands `editWorldTerrain`/`editWorldEntity`/`retryWorldEdits` and the Worlds
  panel editor expose this at the selected reachable tile when the session
  identity is an authorized writer (fixed-allowlist reads/writes stay disabled for
  unauthorized travelers by protocol policy; the default shared world's synthetic
  owner is read-only). Live-node read/write/overwrite/removal/unauthorized/reload
  E2E passed in `scripts/freenet/test-world-storage-node.sh`.
- **Presence** (`packages/world-client`): shared WSv1 sessions wire
  `RegionalPresenceManager` into `store.ts`: heartbeat and the fast
  `presenceUpdate` feed (runtime 250 ms presence timer) feed its position, the
  sweep ticks interest/expiry, and `view.visitors` shows only maintained-region
  samples via the presence book. It provides bounded region-grid interest with
  subscribe/unsubscribe hysteresis, adaptive 2 Hz moving / 6 s idle cadence,
  per-region latest-sample caps, deterministic overflow, session/seq handoff dedup
  and UI-only 15 s expiry (live-only, never durable state or replay). With
  `FW_WS1_PRESENCE_WASM` (`artifacts/wasm/world-presence.wasm`, contract
  `contracts/presence`), WSv1 publishes and subscribes per-region contracts
  through `PresenceContractTransport` (canonical `FWPR1` params per world
  prefix/epoch/realm/region, latest signed sample per author, ≤64 authors,
  live-only baseline + unseen-packet delivery). Missing contract WASM falls back
  to the older filtered shared-game-log transport; legacy non-ws1 domains keep
  the v1 `Here`/`PresenceChannel` path unchanged. Two-browser isolated-node E2E
  verifies the region contract holds both authors, Map travelers render, and a
  signed Name action converges across browsers.
- **Bounded history foundation** (`crates/world-protocol/src/checkpoint.rs`):
  canonical archive segments/chunking, chain validate/divergence, tail-extension
  vs full-replay planning, storage budget/summary metrics and optional
  stewarded-pilot finality certificate checks; advisory only, existing wire
  state bytes unchanged.
- **Epoch/profile migration** (ADR 0015): the shared default world now targets
  the gameplay-v1 rules epoch 2 (`freeworld/v1/ws1-9bce1b77a739275f-e2`, new game
  contract key from the gameplay rules WASM code hash + epoch-2 params) with the
  same fixed worldId/seed/owner. The shared world starts fresh at epoch 2;
  epoch-1 shared contract state stays untouched/read-only as fallback and
  epoch-1 packets/state are rejected by the epoch-2 engine and contract. Local/
  solo legacy bag-only Player JSON migrates deterministically via Rust
  `inventory::migrate_legacy_bag` into canonical `inventory` with synced `bag`
  (Rust tests); `tests/world-storage/migration-epoch.test.ts` verifies the epoch
  bump, key/domain split, epoch-1 rejection and canonical inventory/bag replay.
  Rollback is a route/config revert to epoch 1 keeping both histories; identity
  vault/delegate WASM bytes stay frozen.

## Verification commands

```bash
cargo test --offline -p freeworld-worldgen -p freeworld-world-game -p freeworld-world-protocol # via pueue rust group
node --test tests/world-storage/*.test.ts tests/render/*.test.ts tests/runtime/*.test.ts
node --test tests/motion/*.test.ts tests/sync/*.test.ts tests/content/*.test.ts
pnpm content:validate
pnpm typecheck
```

## Remaining validation (non-feature)

- Public-write policy remains intentionally fixed-allowlist: the default shared
  world's synthetic owner cannot sign terrain/entity records, so its editor is
  read-only; worlds configured with an authorized writer allowlist can edit and
  write (live-node E2E passes).
- Human 30–60 minute feel/onboarding review and physical desktop/mobile GPU
  session are still human validation steps; automated coverage now includes the
  loop soak (`tests/node/gameplay-loop.ts`, 385 accepted actions), two-browser
  shared E2E, 100-client isolated-node load, presence/world-storage node tests
  and the e2e gameplay panel spec.
- WAN/multi-host partisan/sybil stress and true per-region privacy are not claimed
  beyond the isolated loopback-node evidence.

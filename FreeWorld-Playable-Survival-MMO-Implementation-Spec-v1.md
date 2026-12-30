# FreeWorld — Playable Survival MMO: Complete Implementation Specification

**Version:** 1.0 proposed • **Date:** 2026-12-30  
**Repository:** https://tangled.org/taquangkhoi.tngl.sh/freeworld  
**Audited baseline:** main @ `afd0210` (2026-12-29 Strata style-picker deployment record)  
**Audience:** coding agents, maintainers, gameplay designers, release operators  
**Scope:** complete all 11 development phases; turn the existing browser/Freenet sandbox into a persistent cooperative survival RPG supporting a measured 100-player pilot.

> This is an implementation plan, not a claim that the systems described are implemented. Names, balance values, limits, and proposed wire records below are design defaults requiring fixtures and review. Existing signatures, public contract identifiers, persisted state, and game-rule versions must never be silently reinterpreted.

## 0. Executive decision

Build one coherent, playable free-to-play survival world on Freenet, not a new engine or a centralized MMO server. Preserve React/TypeScript, Three.js and both Original/Strata Surface render styles. Rust owns deterministic rules. Compile the same rules for browser WASM and Freenet WASM. All durable shared gameplay must be validatable by network peers. No gameplay server or IndexedDB is required; node-backed contracts hold durable state; an encrypted traveler backup remains available offline.

The priority path is:

```mermaid
flowchart TD
  P01[01 Canonical world and resources] --> P02[02 Movement and interaction]
  P01 --> P03[03 Persistent chunk and game state]
  P02 --> G0[Core world gate]
  P03 --> G0
  G0 --> P04[04 Inventory equipment]
  P04 --> P05[05 Survival]
  P05 --> P06[06 Crafting and building]
  P06 --> P07[07 Skills and progression]
  P07 --> G1[Playable survival gate]
  G1 --> P08[08 Wildlife NPC exploration]
  P08 --> P09[09 PvE combat and loot]
  P09 --> P10[10 Community economy]
  P03 --> P11[11 MMO scaling and sharding]
  P10 --> P11
  P11 --> G2[100-player pilot gate]
```

Phase 11 design and capacity instrumentation start in Phase 1; actual cross-contract economy migration waits for Phases 3 and 10 invariants. A small vertical slice must remain runnable after every phase.

### 0.1 Product definition

- Camera: third-person/isometric orbit, existing controls WASD, run, jump, click-to-move, E interact, 1–8 menus; maintain accessible touch controls.
- Shared world: one fixed public world ID and seed by default, all traveler identities join it. Worlds/realms are separate geographical/economic spaces, connected through explicit portals.
- Core loop: Explore → collect → craft → eat/rest → build → improve skills → explore dangerous areas → cooperate/trade → repeat.
- First session: within 10 minutes a player makes a useful tool; within 20 minutes makes camp; within 30–60 minutes completes a renewable food source, upgrades equipment, explores a new location and has an optional cooperative objective.
- Play styles: explorer, builder, farmer, crafter, trader, fighter. PvE first. PvP, real-money economy, permanent character death, destructive public terraforming, and infinite unbounded live state are out of scope for the MVP.
- Solo uses precisely the same rule version and content definitions. Solo progression is not silently merged into a shared economy; import remains explicit and remapped or rejected under the destination rules.
- No paid dependency, required account, central authoritative gameplay service, third-party assets, or remote model/image host. Existing MIT procedural art pipeline stays.

### 0.2 Current repository facts and gaps

| Area | Baseline evidence | Required change |
|---|---|---|
| World geography | `crates/worldgen`, 128-bit seed, deterministic 32×32 chunks, stable entity IDs | Make it authoritative for game actions |
| Legacy rule port | `crates/world-game/src/{game,terrain,profile}.rs`: seed 7351/81924, R=72 | Remove fixed grid from new version, keep immutable compatibility path |
| Rendering | `packages/renderer-three/src/streamRenderer.ts`, `render/strataEntities.ts`: canonical visual stream + old grid resource overlay | Query real canonical resources, apply live patches and collision |
| Runtime | `packages/game-runtime/src/runtime.ts`: `prepareWs1`, `interact`, action wrappers, local encounter preview | Inject canonical realm-aware providers and verified action API |
| WSv1 identity | `packages/world-storage/src/ids.ts`: fixed default, private identity worlds disabled | Keep shared default; versioned parameters bind world and seed |
| Storage | `packages/world-storage/src/streamer.ts`, `contracts/world-storage`, `crates/world-protocol`: terrain/entity shard codecs exist; runtime constructs streamer without remote patch reader | Connect verified patch read and durable write flow |
| Game contract | `crates/world-protocol/src/game.rs`: signed union log, full replay | Bounded replay/checkpoint plan; safe economy authority |
| Presence | `packages/world-client/src/store.ts`: signed Here samples limited ±7200 hundredths; same game log | Separate versioned regional presence, extend position range |
| Character state | `Player` bag counts, homes, realm/memberships | Equipment, survival, skills, inventory capacity |
| Economy | Escrow and deterministic conflicting buys already exist | Preserve atomicity and add settlements, transport, prices/contracts |
| V2 prior work | `contracts/world/src/v2/*`, `packages/motion`, `packages/encounters` and UI mirrors | Audit, compile, reuse proven logic; do not claim previews are authority |
| Network evidence | `verification/evidence/strata-v1/clients.json`: isolated 3 nodes, 100 WS clients, p95 ack 1001.3 ms, one restart transport error, roots converge | Sustained gameplay and real multi-host/browser tests |
| Persistence | identity-vault, game state + chat on Freenet; session cache/outbox volatile in hosted iframe | Node/delegate-backed recovery where supported, honest offline state |

Audit reproduced with packaged WASMs: Gather(0,7), Gather(2,7), Craft(plank), Build(hut) succeeded; Gather(73,0) and Build(73,0) returned Outside the map. Chunk (0,0) had 81/1024 vertex-sampled cells where legacy and WSv1 height sign classification differed. Strata overlays actual old-grid resources as visual markers; do not mistake those for real WSv1 generated entities. The legacy rule suite ran 11 passing tests; two WSv1 suites could not start because dependencies were not installed. This audit did not verify current deployment live or run browser gameplay.

### 0.3 Agent working contract

1. Re-clone/fetch main and record HEAD, worktree status, release hashes; read root and nearest `AGENTS.md` for each edited path (DOX). Resolve drift from baseline. Never modify unrelated work.
2. Read architecture overview, world-storage architecture, verification guide, ADRs, existing protocol specifications and Strata specification. Preserve immutable legacy fixtures/artifacts.
3. Every change must include actual Rust rules, browser binding, renderer/UI behavior and tests as applicable. No empty stubs, fake data, optimistic success passed off as confirmed, or documentation-only completion.
4. Keep TypeScript for new TS/JS sources; Rust authority and TS presentation/adapter separation. Follow repository dependency boundaries and Phosphor UI icons; maintain accessible keyboard/mobile controls.
5. Develop atomic commits per ticket; keep `pnpm start` and solo artifact playable. If unable to compile Rust, stop the authoritative rule change at a blocker, not a JavaScript substitute. Record command, dependency/tool issue, and what remains unverified.
6. Before publish: rebuild and verify artifacts, run applicable gates, update docs and nearest AGENTS.md, obtain/verify release authorization and target network per repo policy. Do not load-test public Freenet. Deploy verified changes per maintainer policy, not half-complete schema changes.
7. This document proposes **new ruleset/epoch** for incompatible gameplay; create ADR and wire freeze before writing new persisted state. Never mutate existing website/vault/contract signing identities or delete old worlds. All proposed IDs below are symbolic, not actual live keys.

## 1. Cross-cutting architecture and protocol

### 1.1 Ownership layers

| Layer | Owns | Integration location |
|---|---|---|
| Canonical geography | Seed, height, water, biome, entity descriptors, spawn, spatial query | `crates/worldgen`, `crates/world-spatial`, `crates/world-types` |
| Game domain | Actions, deterministic reducer, inventory, survival, combat, economy | `crates/world-game`; reuse reviewed `contracts/world/src/v2` logic |
| Codec and contracts | Versioned params, validation, bounds, merge, summaries, delta, checkpoints | `crates/world-protocol`, `contracts/world-storage` |
| Client adapters | WASM bridge, signatures, outbox, storage sync, state selectors | `packages/wasm-bindings`, `world-client`, `world-storage`, `identity`, `freenet-client` |
| Runtime | Input mapping, session lifecycle, intents, state projections, corrections | `packages/game-runtime` |
| Presentation | Spatial mesh, entities, camera, interpolation, visibility | `packages/renderer-three` |
| UI features | HUD, pack, crafting, building, character, market, social, map | `apps/web/src/features/*`, widgets, screens |
| Content | Item/recipe/biome/NPC/encounter/task definitions, validated versioned registry | `content/` plus generated Rust/TS manifests |

Business rules must not depend on renderer or arrival order. Renderer must never invent assets that imply interactable state. Rules compile to browser engine and contract from the same Rust package and content hash. TS may calculate a preview but cannot authorize inventory, rewards or world mutation.

### 1.2 World and coordinates

Use the existing World Storage coordinate system: signed tile bounds -1048576..1048575, chunks 32×32, regions 32×32 chunks. Store heights in eighths of a tile; movement in integer hundredths of tile (i32 fits bounds), velocity and energy fixed-point. Extend comparisons and intermediate math to i64/u64 where required; checked conversion and overflow rejection. Floor division/modulo semantics are canonical for negative positions. A tile belongs to exactly one chunk. Vertices at borders have one authoritative owner or deterministic shared derivation.

```text
WorldConfig = { worldId: bytes32, epoch: u32, profileId: bytes32,
  generatorId: string, generatorHash: bytes32, contentHash: bytes32,
  realmId: bytes32, seed: bytes16, bounds, seaLevel: i32,
  geometryVersion, economyAuthorityId }
EntityRef = { realmId, chunkX: i32, chunkZ: i32, entityId: bytes16 }
TileRef = { realmId, x: i32, z: i32 }
Position = { realmId, x100: i32, z100: i32, yawDeg: i16, anchorSeq: u64 }
```

Bind world configuration into immutable contract parameters or a verified genesis commitment; never allow a client to choose a terrain seed when validating actions. For each realm, derive a versioned seed from world seed and authenticated realm creation ID; worlds with different rule/content hashes are different authority domains. Chunk cache keys include realm, epoch, generator and coords.

### 1.3 Signed intent, receipt, projection

Reuse audited `world/v2` canonical codec design where compatible, extend it only under a fresh version/fixture. The following are **logical fields**, not frozen byte layouts. Freeze binary/canonical JSON encoding, tags and max sizes in `protocols/` before implementation.

```text
Intent = { version, domain, authorPk, seq, prevAuthorId, basisRootOrId,
  realmId, tag, args }; signed over exact canonical bytes
IntentId = SHA-256(canonicalBody)
Receipt = { intentId, outcome: Pending|Applied|Rejected,
  reasonCode?, effectIds[], ruleVersion, basisRoot, projectionRoot }
Effect = { effectId, target, kind, canonical before/after or delta }
```

- Distinct signing domains for intent, presence, chat, shard receipt and recovery. Ed25519 key signatures prove author control, not human identity or fairness.
- Limit intent body initially to 2048 bytes, 32 intents per client batch, reject unknown tags/trailing bytes, malformed text, invalid bounds, huge allocations and duplicate structural fields before signature work. Never interpret untrusted claims as validated state.
- Every author sequence is monotonic with a signed previous intent. Causal dependencies resolve deterministically (depth then canonical ID). Forks consume one sequence slot via deterministic winner; distinguish missing deps from rejected gameplay. Pending gets no effect. Rejected action must not change material balances, except explicit protocol bookkeeping.
- Reducer applies atomically (plan, validate, commit). Reordered duplicate, batch and concurrent deliveries must yield identical roots. Preserve rejection reasons and corrections after late branches; no automatic re-sign.
- Open trust mode lacks global finality. A receipt is evidence of acceptance at a stated root, not an irreversible transaction. Network acknowledgment ≠ inclusion ≠ applied ≠ finalized; visible UI states must distinguish.
- Define `gameRoot` (material world/progression) and `protocolRoot` (intent/outcome graph). Presence never changes gameRoot.
- Use stable effect IDs domain-separated from intent ID plus effect ordinal. Never count effects twice.

### 1.4 Time and trust model

A decentralized contract cannot prove wall clock, real-time movement, or that a user was physically present. Client time is useful for rendering, local heartbeat expiry and UI estimates only. No authoritative hunger regeneration, currency, crop growth, loot, XP or combat outcome from unsigned client time; do not simulate time by submitting empty actions that mint unlimited rewards.

Default open gameplay uses deterministic **effort units**: accepted purposeful actions consume stamina and advance relevant player/crop/encounter counters; paid rest actions restore resources under fixed limits. For events requiring timed windows, choose one of: bounded signed steward/committee tick protocol (explicit opted-in trust profile, deterministic failover and equivocation rules), or turn/effort-based substitutes. Do not secretly add a time oracle or assume global consensus. Visual day/night and weather can be cosmetic without affecting rules. Document limitations of bot resistance and turn-based fallback.

### 1.5 Error taxonomy and UX

Stable error codes: BAD_SIGNATURE, WRONG_DOMAIN, BAD_SEQ, BAD_PREV, MISSING_DEP, BAD_REALM, OUTSIDE_WORLD, CHUNK_UNCONFIRMED, NOT_FOUND, ALREADY_GATHERED, OUT_OF_REACH, BLOCKED_PATH, NOT_WALKABLE, NO_ACCESS, TILE_OCCUPIED, MISSING_ITEMS, BAG_FULL, WRONG_TOOL, BROKEN_TOOL, LOW_STAMINA, NO_FOOD, DOWNED, COOLDOWN, STALE_BASIS, CONFLICT, RATE_LIMIT, STORAGE_FULL, OFFLINE, UNKNOWN_ACK, UNSUPPORTED_VERSION.

Local UI translates codes; rollback affected optimistic visuals and refresh inventory projection. Never show mined resources, completed building, rewarded quest or trade as confirmed until observed in validated state. Provide retries, actionable feedback and an export/recovery path.

### 1.6 Content system

A versioned registry with schemas and validation tool. Assign stable IDs; if semantics change, update content version/hashes and migrate. JSON authored under `content/`; derive canonical sorted registry and Rust embedded/validated data. Include item, tool, recipe, building, biome resource table, food, animal, NPC, quest, skill and encounter definitions. Reference IDs must exist, no cyclic recipe graph unless explicitly recyclable with loss, no negative inputs, no free currency/output exploits, reject zero costs for valuable output. Registry digest pinned in build and contract rule version. Add `pnpm content:validate` proposal.

### 1.7 Storage and transport principle: one authority per invariant

Initially keep inventory+gather+building+market atomic in one **bounded game authority** per world/realm. Chunk/entity stores initially become verified materialized projections or terrain-only authority under explicit policy, not independently accepted economic state.

Do not design an unsafe two-step commit that lets player receive an item without consuming its world resource, or lets two inventories spend the same item. Freenet related-contract validation capabilities must be confirmed from installed SDK/node; do not assume transactional multi-contract writes. Phase 11 specifies migration to spatial economy shards with lock/claim certificates only if the necessary verification/finality assumptions are supported.

Scope of data:
- Durable: player actions, inventory, ownership, cleared/tombstoned resources, construction, skill unlocks, quest rewards, trade escrow and applicable terrain changes.
- Ephemeral: camera, animation, presence, chat, local graphics style, visual weather; bounded independently.
- Private: traveler secret key/vault capability, recovery codes. Never put secrets in public contracts, debug traces, exports or crash logs.

## Phase 01 — Canonical terrain, resources and realm generation (P0)

**Goal:** Any loaded valid reachable tile in the shared world obeys the same resource and terrain rules in Rust, browser WASM, contract and both render styles. Gameplay is not capped at ±72.

### 01.1 Implementation tickets

| ID | Work | Primary code |
|---|---|---|
| FW01-01 | Define new profile/epoch/genesis binding to full 128-bit seed and generator version | `world-types`, `world-protocol`, ADR |
| FW01-02 | Add pure canonical terrain provider with typed tile/entity/surface queries and small bounded memoization | `worldgen`, `world-game` |
| FW01-03 | Replace legacy tile/grid calls in new Gather/Build/Tend/Reap/Home/Travel/claim rules | `world-game/src/game.rs` |
| FW01-04 | Resource registry and stable per-entity ID, depletion and regeneration generation counter | `worldgen/src/entities.rs`, content, reducer |
| FW01-05 | Realm-specific generator configuration and stream session lifecycle on portal | `game-runtime/src/runtime.ts`, `world-storage` |
| FW01-06 | Remove old-grid overlays and legacy bounds in streamed interaction, map and starter guide | `streamRenderer.ts`, `render/strataEntities.ts`, selectors |
| FW01-07 | Build new browser ABI/contract artifacts, conformance and migration fixture | scripts, tests |

### 01.2 Query interface and behavior

```rust
// Proposed domain interface, names illustrative.
trait WorldQuery {
    fn tile(&self, realm: RealmId, x: i32, z: i32) -> Result<Tile, RuleError>;
    fn entity(&self, reference: EntityRef) -> Result<EntityDescriptor, RuleError>;
    fn surface(&self, realm: RealmId, x100: i32, z100: i32) -> Result<Surface, RuleError>;
    fn occupancy(&self, tile: TileRef) -> Result<Occupancy, RuleError>;
}
```

WorldQuery is built from immutable generator configuration plus validated live overrides and game projection. Rust can generate relevant chunk deterministically, without external network calls or arbitrary client height inputs. Avoid regenerating full 145×145 grids. Limit expensive queries per intent; chunk memoization affects performance only. Canonical surface uses one documented triangle interpolation rule and integer rounding; visual geometry must match. Distinguish wet from height<=sea: water layer/material and water surface also matter.

Gather accepts EntityRef and expected generation. Verify exists, collectible, current generation not depleted, tool requirements, claim ACL, reach (Phase 2), energy/inventory preconditions. Atomically deplete entity and credit item; same resource contested by two players yields one winner under canonical order. Initial resource table: pine/broadleaf → wood + seed, rock → stone, reeds/flax → fiber + seed, ore/crystal → type-specific resource. Author actual canonical ore/crystal templates if absent rather than pretending scenic rocks are ore. Noninteractive scenic vegetation/buildings are clearly marked decorative; generated village visuals later become NPC sites.

Build queries canonical water, slope across footprint, protected POIs, collision and existing structures for every tile, not old height and resource grid. Placement preview calls same rules without mutation. Define bridge exceptions and explicit demolition rights. Harvested resource regeneration must increment generation, be bounded by explicit deterministic renewal policy (Phase 5/8), not local real time.

Realm switch: validate source portal and destination, generate destination spawn, clear pending renderer queues and rebind cache/stream by realm; ignore stale async responses. Each realm uses its own seed, not the same default stream. Keep map names and save format versioned. Origin safe spawn and reachable initial material set verified for every published seed.

### 01.3 Acceptance tests

- Golden vectors match Rust/wasm/browser/contract including negative chunk borders, range extremes, seed/realm changes, canonical water/height.
- Gather/build at e.g. (73,0) or another verified valid target outside old grid succeeds when all actual rules allow; out-of-bounds beyond configured world rejects.
- Two actors contest same entity; replay permutations converge and total resource credited once.
- Actual visually selected entity maps to same canonical entity ID in both styles; removed entity disappears, no phantom collectible tree.
- Realm A and B at identical coordinates produce independently correct target/resource and preserve separate state; return portal restores correct realm.
- Starter spawn tests choose real reachable trees/rocks within 40 tiles, dry ground and legal construction site; failure rejects publication or selects next deterministic candidate.
- Existing legacy release and persisted events retain previous semantics. No silent migration.

**Exit:** browser and real contract WASM built from same rules, new version fixture passed, playable gather→craft→hut inside and outside old atlas.

## Phase 02 — Spatial movement, physics and interaction (P0)

**Goal:** Movement feels responsive locally while gameplay reach is validated deterministically. Do not make render frames network transactions.

### 02.1 Tickets

- FW02-01: audit `packages/motion` and `contracts/world/src/v2/motion.rs`; port compatible validated budget/anchor/route rules to shared domain.
- FW02-02: character controller in renderer/runtime, fixed-step prediction (60 Hz target; cap catch-up), horizontal collision using player capsule approximation, slope/water/bridge queries.
- FW02-03: deterministic nav grid per chunk with blocked terrain/structures and pathfinder; bounded A* with max nodes, no expensive global path in contract.
- FW02-04: action anchors and reach validation across all spatial intents including farm, portal, interact, build, NPC, loot.
- FW02-05: camera and interaction feedback, touch joystick, keyboard accessibility, correction interpolation and no pass-through barriers.
- FW02-06: protected chunk boundaries, portal/teleport and respawn validation, peer movement interpolation.

### 02.2 Rules and parameters (initial tuning)

| Parameter | Default |
|---|---:|
| Player radius / height | 0.35 / 1.7 tile |
| Walk / sprint / swim speed | 2.8 / 4.8 / 1.5 tiles/s (visual only in Open mode) |
| Max ordinary slope | 35°; fixed rational threshold in Rust |
| Gather/interact reach | 2.2 tiles from committed anchor to nearest target footprint |
| Build reach | 3.0 tiles, no building intersecting player |
| Max move route segments | 32 per signed anchor update |
| Max anchor route length | 16 tiles/intent, configurable |
| Pathfinding budget | 4096 expanded nodes per local search |

Movement commands send bounded quantized route/anchor, validated against collision, bounds, slope, water, occupancy and per-profile stamina/effort budget; reject invalid steps. Open profile cannot prove speed or physical presence, so enforce permitted route plus effort accounting, not claimed elapsed time. Use integer squared distance, safe overflow, swept segment sampling with canonical interpolation and footprint tests. Local visual jump allowed; no jump bypass of contract solid object rules. Swimming reduces visual speed, deep water restricts construction and consumes deterministic effort. Avoid massive client-chosen teleport. Only spawn, authorized home/portal travel or death can reset anchor.

Prediction uses latest confirmed anchor plus input; serverless ack reconciliation updates prediction and smoothly corrects small drift, snaps on realm change/large mismatch with notice. Never allow interaction from prediction alone without applicable route dependency. Define action/route batching to avoid one signed packet per frame. If route stale or chunk not loaded, stop and show target blocked; do not silently sample missing chunk as ocean/land. Collision layer uses canonical occupied footprint plus relevant entity state, independent of art mesh simplification.

### 02.3 Acceptance

- Walk around wall/tree/rock, cannot cross invalid cliffs, bridge and water behavior consistent; map click routes around obstacle.
- Forged long-range Gather/Build, invalid teleport, crossing locked claim and wrong realm rejected under rule policy.
- At most bounded route/anchor network writes, no per-frame updates; 60 Hz visual prediction stable under simulated 500 ms acknowledgment delay.
- Cross chunk/negative bounds, stale chunk callback, route invalidated by new building, disconnect, movement correction and mobile control all tested.
- Real browser test steps move to a resource, press E, observe accepted action and correct model removal.

**Exit:** spatial rules are used in WASM/contract and all current UI action entry points.

## Phase 03 — Persistent chunk/entity state and reliable sync (P0)

**Goal:** Shared changes survive reload, node restart and network convergence without requiring publisher online.

### 03.1 Contract boundaries

Reuse existing WS schemas where semantics match; introduce new params kinds/versions for incompatible records. Keep authoritative economic mutation in game reducer; entity shard projections carry verified source receipts/root, cannot mint item independently.

| Contract | Scope | Authority / data |
|---|---|---|
| WorldHead | world | publisher-approved configuration, current epoch/manifest pointer |
| WorldEpoch | world + epoch | immutable rule/profile/registry config, bounds |
| GameAuthority | world/realm (initial) | signed intents, material state, player inventory, deterministic outcomes |
| ChunkTerrain | world/epoch/realm/chunk/layer/page | authorized tile overrides/reset/tombstone, existing fixed page sizes |
| ChunkEntities | world/epoch/realm/chunk/page | bounded entity slots or immutable page manifest, confirmed effects, versioned depletion/build state |
| SaveManifest/Archive | world/epoch | verified roots, content-addressed history segments, migration and backup references |
| Presence (Phase 11) | world/epoch/realm/region | latest bounded signed samples, ephemeral |
| IdentityVault | existing frozen contract | encrypted identity only; do not alter vault artifact identity |

Terrain patches for MVP use explicit owner/steward/allowlist permissions; open public physics-changing terraforming is a later reviewed policy. Chunk entity mutations from gathering/building are game-authorized; do not allow arbitrary signed LWW edits to material inventory/ownership. A generated resource can be represented by compact depletion marker; absence of an entity patch is not proof a resource remains.

### 03.2 Logical records

```text
TerrainRecord { version, tile, layer, value|reset, writerPk, seq, prev,
  authPolicyId, signature }
EntityRecord { entityId, kind, generation, footprint, owner?, status,
  effectId, sourceAuthority, sourceRoot, sourceProofOrReceipt }
ChunkSnapshot { chunkRef, baseDigest, verifiedPatchRoot, entitiesRoot,
  status: generated|syncing|confirmed|pending|error,
  versionVectorOrBoundedSummary }
```

Use existing codec constraints (terrain four 256-cell pages per layer, entity pages max 64 fixed slots) unless migrated. Preserve merge properties of LWW register for purely allowed terrain edits; never use LWW for spending or double-gather. Entity page assignment must be deterministic from identity/content or signed allocator; collision/full pages yield next bounded page via verified manifest. Reject unbounded page fan-out and out-of-scope records.

### 03.3 Sync pipeline

1. Resolve world/epoch/realm once; generate base on worker, bounded memory cache (existing 96 entries); verify generator ID and digest.
2. Render base with explicit unconfirmed status, no final mutation before valid authority/patch check. Read relevant terrain/entity shard pages and authoritative game projection. GET errors distinguish not found from offline, timeout, invalid or unavailable; verified genesis/manifest policy establishes empty state.
3. Subscribe to loaded shard contracts, generation-fenced callbacks; GET→subscribe→gap GET, dedup and validate deltas; unsubscribe on eviction. Where SDK cannot subscribe, bounded visible polling with backoff.
4. Gather/Build/Terrain action submits signed intent to authoritative contract and enters outbox. Show local pending preview; verified receipt + inclusion updates/rolls back, propagate materialized chunk effects.
5. Render diff only affected chunk/entities; no full-world mesh refresh. Evict stale pages and inflight work safely.
6. On reconnect use known roots, reconcile missing history, separate unknown/rejected/applied, never resubmit with new sequence blindly. Preserve same signed intent for retry.
7. Persistence without IndexedDB: shared confirmed state in contracts, outbox in memory plus optional **explicit** node-delegate/capability-addressed encrypted recovery journal (confirm SDK capability, security and retention). If unavailable, make exports and unsent-loss warning available, keep disconnect gameplay read-only or provisional. Never claim volatile queued intent is durable. Solo export saves traveler separately from world, includes version/content and verified state; no implicit shared import.

### 03.4 Disaster recovery & DA baseline

Use subscribed replica nodes and signed/content-addressed archive manifests; operator can verify hash, replay, restore cold node. Replication count is evidence of observation, not guaranteed permanent durability. Record archive checksum, root and sources; keep at least 3 independently managed replica nodes for pilot, periodic GET reconciliation, offline export. Checkpoint/pruning in open union needs explicit finalized prefix or archive-based safe history; never discard tombstones or rejected/late intents silently.

### 03.5 Tickets and gates

- FW03-01: implement PatchReader/subscribe in `WorldStorageNode`, wire `prepareWs1` and realm cache.
- FW03-02: validate record lineage, entity slot manifest and confirmed game effects in `world-protocol`; projection adapter.
- FW03-03: improve outbox, reconciliation and correction view using `world-client/src/sync`.
- FW03-04: chunk edit/build UI flow; signed restricted terrain editing (height/material/reset, no unrestricted public edits).
- FW03-05: recovery exports, node replication/runbooks and tests.

Tests: A gathers/builds; B sees exactly one depletion/building; C joins later and sees same; publisher offline; disconnect and retry same intent; node C restarted from disk; duplicate/out-of-order merges; invalid signature/unavailable shard; crossing eviction boundaries; two nodes partition then reconnect. All same game root, no double output. Three nodes on isolated network first, then two machines. No confirmed state loss after restart. Provide visual pending/error states.

**Gate G0:** real screenshot/video of two browser identities performing the same gameplay loop, canonical terrain outside ±72, shared state persisted after reload, convergence logs.

## Phase 04 — Inventory, item model, equipment and containers (P1)

**Goal:** Replace count-only bag with deterministic, extensible item instances and stacks; preserve economy invariants.

### 04.1 Model (proposed)

```text
ItemDef { id, category, maxStack, weight100, rarity, tags, durabilityMax?,
  equipmentSlot?, toolType?, toolTier?, useEffect?, contentVersion }
Stack { slotId, itemId, qty, quality }
UniqueItem { instanceId, itemId, durability, quality, binding?, metadataHash }
Inventory { owner, capacitySlots, weightLimit100, slots[], revision }
Equipment { mainHand?, offHand?, head?, body?, legs?, feet?, accessory? }
Container { id, realm, footprint, kind, capacity, ACL, inventory }
```

Derive UniqueItem ID from effect ID; no random client IDs. Stack identity and merge canonical (item/quality/binding), deterministic slot order. Default 24 slots, weight 40.00 units; starting tools optional tutorial grants are single-use per admitted player/profile (Sybil risk disclosed). Stacks: wood/stone 64, fiber/grain/food 32, seeds 64, equipment 1. Item quantity u32 with checked arithmetic and explicit registry max. No negative, duplicate instance, overcapacity or durable unknown item. Every material has exactly one location at a given root.

### 04.2 Actions and atomicity

MoveStack(from,to,count), SplitStack, MergeStack, Equip, Unequip, UseItem, Drop, Pickup, Deposit, Withdraw, Repair, Salvage. All validate ownership, revision/basis, capacity, item type and spatial/ACL rules. A drop is bounded durable world entity with item provenance; pickup consumes it atomically; no dropped item clone. Despawn only by explicit deterministic expiry policy that does not unexpectedly erase offline-player inventory. Chests support owner/shared-village access lists; no client-local inventory as authoritative. Failed craft/build/use does not consume materials.

Tools: stone axe/pick, copper, iron, crystal tiers; tool type and durability checked against node; durability spent only on applied gather/combat actions. Broken equipment stops providing benefits and supports repair/recycle. Tool ID is unique; recipe returns unique item. No free repair loops or salvage yielding more than recipe.

### 04.3 UI

Extend existing PackPanel/CraftPanel/CharacterScreen: 24-slot grid, hotbar quick slots, quantity labels, durability bar, equipped indicators, weight and capacity, keyboard/touch move, split dialog, target chest panel; preview effect and precise failure reason. Persist confirmed loadout in reducer. Do not need drag/drop to be sole input.

### 04.4 Tickets and tests

FW04-01 schema + registry; FW04-02 reducer and WASM; FW04-03 containers/drops and ACL; FW04-04 React inventory/hotbar/equipment; FW04-05 migrate old bag counts to deterministic stacks, overflow migration crate with explicit claim, never truncate.

Tests: stack splitting/merging conservation, unique equipment moves, capacity rejection atomic, simultaneous withdraw/pickup/double equip, durability exactly once, salvage invariant, old bag roundtrip, two browsers transfer and reload.

**Exit:** players can gather and craft/equip a tool, manage chest safely, lose durability and repair it, with verified state.

## Phase 05 — Survival system (P1)

**Goal:** Resource and food choices matter; no login-time punishment due to ambiguous time.

### 05.1 State and balance defaults

```text
Survival { hp: 0..100, hunger: 0..100, stamina: 0..100,
  status: Alive|Downed, effortCounter: u64, restState?, buffs[], spawnAnchor }
```

All integer values. Hunger is fullness (100 full), stamina is energy. Starting 100 HP/80 hunger/100 stamina. Starting spawn safe; players unable to act receive a bounded recovery path. Sample accepted effort costs: Gather stamina 4, mining 6, Build 8, Craft 2, Tend 2, committed movement 1 per 4 tiles (sprint higher), combat 5–12. Each 10 accumulated effort units decreases hunger by 1; at hunger 0, strenuous actions blocked or cost HP under documented rule. No depletion while offline merely due to local time. Eat consumes food (berries +8 hunger, bread +20, stew +35). Regen HP only on accepted heal/rest with food/bandage requirements; protect against repeated free gain. Rest requires own/shared bed/camp at reach; consumes ration and restores e.g. 40 stamina with fixed recovery action. Avoid irreversible softlock: return-to-safe-spawn action if exhausted, tradeoff e.g. no XP and bounded carried penalty; define final balance.

Crop growth: plant seed, care actions consume water/effort, growth stages deterministic (e.g. 0..3), harvest once per cycle, seed return low but sufficient for sustainable farm. Tree Grove renews via bounded care cycles and distinct generations. Wood/stone resources should not be exhausted near spawn forever: replenishment via explicit renewal actions/region cycle policy anchored in authoritative rules; nonrenewable ore encourages exploration. No client-clock respawn farming or synthetic heartbeat creating material.

Health & death: at 0 HP downed, cannot spend except respawn, revive or permitted inventory recovery. PvE death respawns at confirmed eligible home/spawn, durable downed event and configured durability loss; avoid full inventory loss in MVP. No griefing offline player. Add cooldown by authoritative effort/turn where needed, not wall-clock spoofing.

### 05.2 Tasks

FW05-01 state/rules + deterministic effort and food registry; FW05-02 rest/camp/food/heal; FW05-03 farming/renewal generation counters; FW05-04 death/respawn; FW05-05 HUD bars, warnings, low-energy action feedback and tutorial; FW05-06 balance simulation and exploit tests.

### 05.3 Acceptance

- Gather consumes stamina and hunger according to cost; invalid/duplicated action consumes nothing.
- Food/rest are spent once, stamina/HP clamped, cannot generate unlimited resources by reconnecting or timestamp mutation.
- Downed/respawn/revive and durable state converge; no softlock at zero stamina/food.
- A complete plant→care→harvest→cook loop works solo and shared; cannot double-harvest under concurrency.
- Offline/reload keeps material state; visual day/night does not alter authoritative stats.
- First-session scripted player can complete 30-min goal using nearby materials and food without exploit or exhausting irreversible resources.

## Phase 06 — Crafting, construction and production chains (P1)

**Goal:** Transform simple instant recipes into a meaningful progression of tools, homes, farming and village industry.

### 06.1 Initial content and recipe graph

The table is a proposed starter balance, not a claim about current existing assets. Retain compatible existing plank/axe/hut/farm/mill recipes where practical; add definitions and tuning tests.

| Tier | Inputs | Station | Output/unlock |
|---|---|---|---|
| 0 | 2 wood → 2 planks | hand | basic construction |
| 0 | 3 stone + 2 wood → stone axe or pick | hand | efficient gathering |
| 0 | 2 fiber → cloth | hand | shelter and bandage |
| 0 | 3 wood + 3 stone → campfire | hand/build | cook and rest |
| 1 | 4 plank + 2 stone → workbench | hand/build | advanced recipes |
| 1 | 2 seed + 2 wood → farm plot | hand/build | renewable food |
| 1 | 2 grain → bread | campfire/mill | food recovery |
| 1 | 4 plank → chest | workbench | storage |
| 1 | 4 stone + 2 plank + 1 cloth → improved hut | workbench/build | home/rest |
| 2 | 8 stone + 2 clay → furnace | workbench | metal processing |
| 2 | 3 copper ore + 1 fuel → 1 copper ingot | furnace | copper tools |
| 2 | 2 copper ingot + 2 wood → copper pick | workbench | iron access |
| 3 | 3 iron ore + 1 fuel → 1 iron ingot | furnace | iron tools/armor |
| 3 | 3 iron ingot + 2 wood → iron pick | workbench | crystal access |
| 4 | 2 crystal + 2 iron ingot → crystal tool | advanced forge | exploration upgrade |

Define exact item yields by biome/skill and tool tier; avoid circular recipes with net gain. Tier 0 materials available safely near spawn, higher tiers require travel to distinct biome or cooperative trading.

```text
RecipeDef { id, stationTag?, inputs[], outputs[], toolRequired?, skillReq?,
  effortCost, actionStages, unlockId, salvagePolicy }
CraftJob { jobId, owner, stationId, recipeId, reservedInputs, stage,
  status: Active|Ready|Claimed|Cancelled, createdIntentId }
```

MVP uses instant accepted action or multi-stage deterministic effort, not countdown based on unsigned wall clock. Reserve inputs atomically at StartCraft; progress only validated station interaction; ClaimCraft emits unique output effect once; cancel returns exactly allowed reserved inputs; if station demolished, cancel safely or transfer to overflow recovery. Limit jobs per station/player, registry output and recipe batches. Stations shared via ACL and actual proximity. CraftPlan preview and reducer validate same bill, capacity and unlocks.

### 06.2 Construction

```text
BuildingDef { id, requiredMaterials, footprintCells[], collisionMask,
  foundationMask, permittedSurface, supportRule, maxSlope,
  stationTags[], storageCapacity?, maxHp?, upgradeTo[], unlock }
Structure { id, owner, realm, anchor, rotation90, definitionId,
  footprint, version, health, acl, upgradeLevel }
```

Begin with grid modular walls, floor, roof, fence, door, campfire, chest, hut, farm, grove, path, bridge, mill, workbench, furnace, community hall. Reuse original procedural model grammar and materials in both styles; no new graphics engine. Rotation restricted 0/90/180/270 to simplify exact footprint. Place only if sufficient support and land policy, no overlap with solid objects or players, and clearance/path accessible. Wall/door collision, locked door ACL; fences block where policy allows. Terrain edits, if available, cannot invalidate a building without explicit rule. Upgrade preserves authorized ownership and contents. Remove verifies empty dependent storage/jobs and support; refund explicit fractions to avoid craft-demolish profit. MVP roof is cosmetic if full multi-level physics is unsupported; clearly mark limitation rather than allowing floating unsupported levels.

Building ghost: green valid / red invalid with textual reason; snap/rotate, preview cost, confirm action, pending indicator, correct removal on rejection. Multi-cell action all-or-nothing. Damage in PvE only when explicitly enabled; offline griefing prevention with protected home/settlement zones.

### 06.3 Tickets and tests

FW06-01 content/recipe validation graph, station definitions; FW06-02 job and escrow plan; FW06-03 footprint and placement reducer; FW06-04 construction UI; FW06-05 renderer/diff/collision for doors and modular structures; FW06-06 shared stations and upgrade/migration; FW06-07 balance playthrough.

Tests: failed craft no cost, recipe prerequisites and tool tier, no output overflow, simultaneous craft claim, station destroyed/cancelled, footprint rotated on negative chunk boundary, overlapping building conflict, remove/upgrade storage safety, protected claim, construction persistence/peer rendering. Playthrough hand tools → campfire → bench → farm → chest → furnace → metal tool.

**Exit:** at least 12 useful recipes, 8 placeable building types, functional station progression and construction preview in both renderer styles.

## Phase 07 — Skills, quests and character progression (P1)

**Goal:** A reason to return and a guided 30–60-minute session; skill specialization creates cooperative value.

### 07.1 Progression model

```text
SkillProgress { skillId, xp: u32, unlockedMilestones[] }
CharacterProgress { skillMap, completedQuestIds[], activeQuests[],
  discoveredSites[], achievementIds[], reputationBySettlement }
QuestDef { id, version, prerequisites[], objectives[], rewardBundle,
  scope: Player|Party|Settlement, repeatPolicy, sourceNpcOrBoard }
QuestProgress { questId, acceptedAtIntent, objectiveCounters,
  completed, claimed, claimEffectId? }
```

Skill IDs: woodcutting, mining, farming, construction, smithing/crafting, cooking, exploration, combat (enabled with Phase 9). Start level 1. Define total XP thresholds for level 2..10 (e.g. 30, 80, 160, 280, 450, 700, 1000, 1400, 1900), bounded level caps and fixed milestone registry. Example: 1 XP per successful basic gather, 3 XP per successful tier-appropriate craft, 5 XP per first landmark discovery, 8 XP per new settlement milestone. Award from applied effect ID only; repeated actions may award XP if genuinely consume resources/effort, but no XP for failed, duplicate, self-cancelled, or no-op actions. Recipe unlocks deterministic. No direct client XP setter. Do not require exponential grind to complete starter goals.

Skill perks: increase yield modestly (e.g. +1 on relevant resource at milestone), unlock tools or recipes, reduce effort with lower bound 1; do not multiply random loot endlessly. All content definitions pinned. Exploration reward keyed by world epoch+site ID; visit requires committed anchor and discovery radius. Cap durable discovered sites or use verified paged quest journal.

### 07.2 Starter quest chain

| Quest | Objective | Reward / next step |
|---|---|---|
| Welcome to the Frontier | move to marked nearby resource | guide unlock |
| First Tools | collect wood and stone; craft/equip stone tool | recipe unlock or small starter ration |
| A Place to Rest | build campfire and a shelter | unlock home/rest guide |
| Food for Tomorrow | plant, tend, harvest; cook/eat bread | farming milestone |
| A Workshop | build workbench; craft chest, repair a tool | unlock metal processing |
| Beyond the Shore | discover first verified landmark/biome | exploration milestone |
| Neighbor in Need | visit village/board, fulfill a delivery | reputation and trade tutorial |
| Optional after Phase 9 | clear a low-risk PvE encounter | combat progression, one-time reward |

Quest system observes authoritative events, not DOM clicks; objective consumption and reward claim atomic. Repeatable quest cycles require unique authorized cycle IDs and funded reward pools; no unlimited self-created quest mint. Team milestones can aggregate verified contributions, each contributor eligible once per cycle. Failed/expired quest returns reserved goods per explicit policy.

### 07.3 Implementation and UX

FW07-01 progression reducer/XP provenance; FW07-02 registry and quest objective evaluator; FW07-03 integrate existing `GuidePanel.tsx`, Journal, Character screen, sticky objective HUD, map waypoint; FW07-04 rewards/unlock UI, visible requirements; FW07-05 accessibility/localization; FW07-06 first-session playtest.

Show meaningful next action, nearest valid resource with reachable path, quantities required, completion/reward. Avoid walls of tutorial text. Let players skip tutorial without losing accessible starter recipes or critical help. Distinguish achievements from actual resource rewards.

Tests: XP/quest claim dedup and rollback after conflict; late branch removes invalid XP; level threshold boundaries; rank/milestone unlock parity; two party members same discovery; restart mid-quest; missing materials guide handles depleted spawn by finding real alternative. No reward for fake discovery anchor.

**Gate G1 — Playable Survival Alpha:** fresh solo and two shared identities independently complete the first six objectives in a scripted 30–60-minute session, build persistent shelter/chest, craft/equip tool, plant→eat, level up, travel outside old grid, exit/reload with all confirmed state. At least one non-developer human playtest records friction and fixes critical blockers.

## Phase 08 — Wildlife, NPCs, exploration and world simulation (P2)

**Goal:** Give generated terrain purpose: discoverable places, animals, service NPCs and renewable resources.

### 08.1 Canonical points of interest

Define procedural site ID from world/realm/epoch+site anchor+template. Site placement deterministic from region generator; include safe spacing, terrain validity, no cross-chunk duplicate. Existing worldgen settlement descriptors become verified site entities. Initial POIs: village, abandoned camp, ore deposit, ruins, scenic viewpoint, forest grove. Avoid world-changing random events based on local entropy. Some sites scenic, some have actionable triggers. Travel waypoint displays direction/range, not all hidden loot.

```text
SiteDef { templateId, biomeAllowlist, minDistance, footprint, discoveryRadius,
  serviceNpcTemplates[], resourceSpawns[], encounterTemplate?, safeZone }
SiteState { siteId, status, generation, discoveredByOrJournalRef,
  questBoard, resourceGenerationCounters, sourceRoot }
NpcDef { id, role, dialogueTree, serviceRules, scheduleMode, inventoryPolicy }
NpcState { entityRef, homeSiteId, serviceStatus, generation, stockRef? }
```

NPC services are deterministic rule interactions, not a remote model request. Merchant stock comes from explicit initial budget/production or funded trades; no infinite buy/sell arbitrage. Dialogue text versioned, localization-ready, no executable content or untrusted HTML. Dialogue options submit typed intents for quest/service only. Start with static NPC anchor plus cosmetic walking animation; authoritative location must be service anchor, do not render interactable NPC far away from actual service reach.

### 08.2 Wildlife

Initial templates: deer/rabbit-type passive creatures, boar-type territorial creature, simple hostile creature for Phase 9. Deterministic spawn anchors by biome, max per chunk/region. State: stable entity ID, species, generation, health, anchor, behavior state, encounterRef, owner if tamed later. No per-frame network writes. For unsupported consensus clock, use anchored encounters and deterministic turn transitions; purely decorative roaming is indicated and cannot be harvested independently. A real gather/hunt action binds verified wildlife encounter, not visually animated position alone.

Local AI rendering: idle, wander, alert, flee, chase indicators; gameplay AI transitions computed by deterministic encounter reducer using fixed rules/turn inputs. Agents not running in offline nodes cannot cause arbitrary damage to absent players. Chunk unload/reload preserves material loot/depletion and encounter status.

### 08.3 Environment

Visual day/night, weather and wind are first cosmetic; existing Graphics settings remain device-local. Gameplay modifiers (cold, rain crop bonus, drought, season) need an explicitly versioned effort-cycle or opted-in signed epoch/tick authority. Do not make client clocks authoritative. Use deterministic weather seed per world cycle if enabled; effect values fixed and limited. Environmental danger tooltip and accessibility options; no visual obstruction hiding crucial controls.

### 08.4 Implementation and acceptance

FW08-01 registry + site discovery, tests; FW08-02 worldgen canonical POI service/biome resource descriptors; FW08-03 NPC dialogue/quest board/merchant UI; FW08-04 wildlife entity system and bounded spawn; FW08-05 map markers, visual environment; FW08-06 persistent POI stock/renewal and verification.

Tests: POI stable across peers and negative border, no duplicate discovery rewards; two players see same service NPC/stock, race on limited stock one winner; offline unload/reload preserves state; invalid out-of-range conversation; deterministic spawn bounds; cosmetic weather does not change material roots; seeded world exploration path reaches at least 3 distinct POI types and 2 resource tiers.

**Exit:** exploration exposes actual meaningful sites and NPC interactions; wildlife state connected to shared encounter authority, not a local-only reward preview.

## Phase 09 — PvE encounters, combat, loot and recovery (P2)

**Goal:** Cooperative combat and loot with deterministic resolution and honest network semantics. Start with tactical/turn-based PvE over a shared encounter, not authoritative 60 Hz real-time combat.

### 09.1 Combat decision

Reuse existing `packages/encounters/src/{engine,client,content}.ts`, `contracts/world/src/v2/encounter.rs`, registry and EncounterSection as reference. Audit compatibility/bugs; actual new reducer lives in shared Rust authority and compiles. Client visualizes attacks and telegraphs but does not award HP loss or loot independently.

```text
Encounter { id, templateId, world/realm/site, enemyGeneration, phase,
  participants[], turn, turnCap, enemyState, choicesByMember,
  resolvedTurnIds[], rewardState }
Combatant { pkOrEnemyId, hp, stamina, equipmentSnapshotRef, effects[], status }
Choice = Attack(target, style)|Guard|Dodge|UseItem(itemRef)|Support(target)|Retreat
Loot { effectId, encounterId, playerPk, itemBundle, status }
```

Phase transitions Waiting→CollectChoices→Resolve→CollectChoices or Victory/Defeat/Retreat→Settled. StartEncounter validates anchor, target generation, no active overlapping encounter, party membership and safe-zone rules. Join only before permitted turn; participants and max party size (initial 4) bounded. Equipment locked or versioned during combat; use items atomically from inventory. Deterministic choice ordering (e.g. priority table then actor ID) and enemy action table, no arrival-order RNG. Any deterministic randomness uses fixed encounter ID/turn/content plus domain-separated hash; expose predictability/grinding limits, never claim cryptographic fairness without a committed randomness source. Choose stable target tie-break. Resolve permission: all active participants submitted, or explicit deterministic retreat/exclusion/turn policy; do not rely on client wall-clock timeout. If a peer disappears, remaining party can use defined retreat or recovery path; avoid one abandoned player blocking others forever. Solo resolves automatically after own choice.

Initial tuning: light attack 6–12 damage, heavy attack 12–18 with higher stamina, guard reduces damage by 50%, dodge avoids telegraphed attack only if valid, bandage heals 15 HP, enemy templates e.g. small 20 HP, boar 45 HP, ruin guardian 100 HP; max 12 turns for basic, 24 boss. Rule arithmetic integer clamped. No friendly fire or PvP. Each resolved turn idempotent; retreat consumes applicable costs, no reward for retrying repeatedly. Death/respawn uses Phase 5.

Rewards: fixed deterministic bounded bundles by encounter template/difficulty + valid contribution, unique settlement effect ID keyed by encounter+enemy generation+player. Exactly one payout; if inventory full create claimable escrow or recovery chest, not silently drop. Reserve/deplete world enemy generation as part of encounter settlement. Cooperative members receive their configured rewards without duplicating one shared loot pool; specify split or per-player allocation explicitly. Peaceful quest/avoidance path may grant story unlock only, not duplicate combat material reward.

### 09.2 Controls and presentation

World click identifies enemy, interact initiates encounter; HUD shows phase, participant HP/stamina, enemy telegraph, turn and allowed actions. Animations preview chosen action; apply hit feedback after verified resolve. Show other participant choices or hidden choices according to rules. Confirm retreat and recovery; accessible keyboard equivalent. Existing local preview remains labeled sandbox/debug until replaced; never present preview rewards as actual shared reward. Optionally add real-time PvE later only after trust/latency architecture changes; no unsupported fast PvP.

### 09.3 Tickets and tests

FW09-01 freeze combat rules/codec; FW09-02 shared Rust encounter reducer + inventory/health effects; FW09-03 hostile entity spawn/depletion; FW09-04 runtime commands and world target UI; FW09-05 real cooperative encounter panel/animations; FW09-06 reward/party/recovery and balance.

Tests: replay every choice permutation; invalid target/reach/turn/fork; one turn resolves once; unopened/gone enemy cannot be fought; two parties contest same enemy; invalid heal does not consume; missing participant recovery; reward claim repeated/capacity full; stale basis correction; no loot from local preview import. Solo and two players defeat enemy, equip reward, reconnect and see identical durable results.

**Exit:** at least three PvE templates at different difficulty, cooperative encounter and real persistent loot; graceful disconnect handling and no PvP claims.

## Phase 10 — Economy, trade, professions, settlements and governance (P2)

**Goal:** Players need each other for trade, construction and community goals; economy remains conservation-safe in open trust.

### 10.1 Market and transfer

Preserve current escrow behavior from Game::Offer, Buy, Cancel. Extend to item instances and stacks. MVP barter with no real-money conversion. Optional coin only after supply/faucet/sinks specification and audit; use checked integers and no arbitrary mint. A market order has one availability/reservation authority.

```text
Order { id, marketId, sellerPk, escrowBundle, wantBundle, quantity,
  filled, status, createdIntent, version, visibilityPolicy }
TradeReceipt { orderId, buyerPk, consumedEscrow, paymentBundle,
  creditedLocations, effectIds, outcomeRoot }
DeliveryQuest { id, issuer, fundedReward, requestedBundle,
  deliverySite, eligibleParty, status, completionEffectId }
Village { id, founderPk, name, claimCellsOrBounds, roles, policyVersion,
  members, treasuryContainer, projects, membershipRequests }
Project { id, definitionId, targetSite, requiredBundle, fundedEscrow,
  contributors, stage, status, permissions }
```

Offer reserves exact item/instance; buyer consumes payment and receives goods, seller receives payment atomically in same authority. If either lacks capacity, reject without side effects or route to explicit escrow inbox. Cancel only owner and remaining unfilled quantity, partial fills if enabled by version; order race canonical first eligible buyer wins. Expiry effort/tick only under profile policy. Trade UI distinguishes asked price vs executed price, total quantity, delivery location and confirmation. Direct player handoff requires both signed agreement or trade offer acceptance; avoid gift acceptance griefing by capacity checks. Identity names are not unique: use stable short public-key suffix.

Regional market requires travel or delivery; remote listing discovery can be eventually consistent, but settlement authority validates actual escrow. Delivery job reward funded by issuer upfront. Never promise liquidity or revenue; no automated real currency exchange.

### 10.2 Village, territory and social play

Extend existing hall/nation/claim/access rules. Claim footprint bounded per village and nonoverlapping; founding cost + role; protected spawn/public roads reserved. Roles Owner, Steward, Builder, Member, Visitor, each minimum permissions. Owner transfer via signed accept; cannot be ambiguously reassigned by display name. Define policies for harvest, build, storage, door use and membership; versioned changes cannot confiscate existing private inventory. Open/closed admission and leave; no admin ability to mint arbitrary assets. Shared treasury deposits, approved withdrawals, public contribution receipts. Community projects: bridge, well, mill, communal workshop, watchtower. Contributions reserved and counted exactly once; when bill met, authorized completion builds once. Refund/cancel policy if blocked. Protect against malicious founder abandonment with clear, pre-agreed recovery policy; no assumed central moderator.

Party system: create/invite/accept/kick/leave, bounded 4–8 members, scoped chat/presence and cooperative quests. Separate chat transport from game state; reuse bounded World channel, local mute/block/report. Public action names, positions, trades may be visible; explain this before joining. No private messages stored as plaintext in public contracts. User-generated names/dialogue validated, normalized and escaped; local safety policy not global censorship promise.

### 10.3 Specialization and balancing

Regional resource distribution creates trade incentive; weighted materials ensure no hard-block for essential food/tools. Crafting perks grant modest efficiency and access, not permanent monopolies. Resource regeneration and sinks (repair, food, building, project consumption) modeled; simulate 100 actors with resource faucets/sinks and median time to milestones. Monitor stock concentration, starvation lockout, market fill and invalid action rate. Closed economy loop must not inflate via craft/salvage or trade cancel cycles. Document Sybil risk (free identities, starter grants); avoid valuable scarce assets pegged to money.

### 10.4 Tickets and acceptance

FW10-01 item-aware atomic market/escrow; FW10-02 direct/delivery trade; FW10-03 village ACL and role/member policy; FW10-04 projects/treasury; FW10-05 party and social UX; FW10-06 balancing/simulation and moderation/runbooks.

Tests: simultaneous buy/cancel, partial fill arithmetic, expired/cancelled escrow, full inventories and double spending; malicious role escalation, overlapping claim/road, unauthorized treasury withdrawal, project completion once, no duplicated partial refund; two browsers exchange distinct items and fund a shared mill, reload/restart; all material conservation invariants hold. Verify clear receipts and correction on late competing branch.

**Exit:** actual specialization (two or more players exchange resources/tools), village shared building/project, persistent orders and auditable escrow.

## Phase 11 — MMO scaling, bounded state, sharding and release qualification (P3)

**Goal:** qualify 100 concurrent real players with sustained gameplay, predictable replication budgets and an honest consistency model. Existing 100-WS-client Name/Here benchmark is a useful baseline, not acceptance.

### 11.1 Capacity first, then sharding

Measure a bounded single game authority under real workload before deciding partition size. Existing implementation signs union packets and replays all events; presence shares that log and summary grows with history. Calculate per-event serialized bytes, validation/replay p50/p95/p99, bytes read/write, active subscription counts, retained disk, JS/WASM memory and CPU. Set caps **below actual installed node/SDK limits**; do not assume other projects' 6 MB settings apply. Start proposed engineering budgets: game authority target ≤1 MiB active state, hard cap ≤2 MiB or smaller measured platform limit; max 256 KiB update/delta or platform limit; summary ≤4 KiB where codec allows; 32 intents/request; ≤ 32 outstanding intents/player; tune based on real evidence. Reserve capacity for settlement, corrections and recovery; do not fill state until even refunds fail. Guard allocations and invalid traffic before costly verification.

100 players × 2 material actions/min × 60 min = 12,000 material actions/hour; at illustrative 400 bytes each ≈ 4.8 MB/hour before state/index overhead. This is not a measured packet size. A permanent append-only monolithic log cannot sustain that indefinitely.

### 11.2 Proposed authority layout

```mermaid
flowchart TD
  H[WorldHead / epoch manifest] --> A[Bounded game or regional economy authority]
  H --> T[Terrain shards]
  H --> P[Regional presence]
  H --> C[Archive / checkpoint manifests]
  A --> E[Verified chunk/entity projections]
  A --> M[Market discovery projections]
  A --> C
  R[Read-only replica nodes] --> C
  R --> A
  R --> T
```

Keep related balances and entity mutations in one authority when atomic. Phase 11a = bounded replay and partition by separate realms or noninteracting economies (explicit portal transfer policy). Phase 11b = region partition plus verified migration/settlement protocol if trust and related-state proof support is demonstrated. Spatial terrain/entity shards are desirable without splitting fungible ownership prematurely. A region is a routing/interest unit; do not make each 32×32 chunk an independent inventory authority.

### 11.3 Presence, interest management and network load

New PresenceContract uses signed domain world/epoch/realm/region, actor key, session/seq, quantized position/yaw, optional action pose and declared sample time. Latest bounded sample per identity; age/visibility based on receiver local time as hint only, not gameplay authority. Reject invalid positions including wrong region, oversize sample, bad signature, malformed seq. Region handoff carries signed monotonic session lineage; duplicate presence across regions dedup by identity+session seq, never material ownership. Keep latest sample TTL visibility ~15s (UI only); prune via deterministic bounded ranking and explicit policy, no local wall time inside merge. Cap per page/region with deterministic overflow pages and admission assumptions; Sybil flood detection/rate limits are mitigations, not proof of human identity.

- Target near peer sample rate 1–2 Hz max moving; idle heartbeat every 5–8s; adaptive rate based on congestion; no frame-rate intent/presence writes.
- Subscribe to current + nearby relevant regions and chunk pages, not every world contract. Camera/near LOD tiers restrict rendering; far peers shown as map markers only when authorized.
- Hysteresis on boundary movement, debounce subscribe/unsubscribe; bound inflight requests and retries. Prioritize own actions and nearby state over distant background discovery.
- Separate chat bounded ring, no game replay.
- Snapshot/delta transport: GET→subscribe→gap GET, exponential jittered reconnect, dedup packets by canonical IDs, per-connection queues/backpressure, maximum bytes/count, ACK observation and error metrics.

### 11.4 Checkpoints, history and actual finality

Reuse reviewed `contracts/world/src/v2/index.rs`, `sync.rs`, `snapshot.rs` where appropriate; full Rust compile and parity test required. Incremental replay uses verified prefix checkpoints and invalidates when late branch changes prefix. Content-address immutable archive segments (e.g. 256–1024 events or measured bytes), manifest includes segment root, prev segment root, rule/profile/epoch, range and full state root; verify archive contents before admission/recovery. Cache checkpoint ≠ authority; trustless validation needs proof from genesis or explicit finalized checkpoint policy. Keep archive DA and correction path. An open merge log cannot safely prune arbitrary conflicting history just by age/sequence; if no finality mechanism, retain necessary signed proofs and bound world/epoch lifespan, use operator-approved new epoch with migration or start separate bounded test world. Do not hide this tradeoff.

Opted-in stewarded pilot can define threshold signature finalized checkpoint, e.g. 2-of-3 explicitly selected community stewards, immutable signer set/version, no double-signing, deterministic validation of valid certificates, conflicting certs halt settlement until resolution. That introduces trust and must be labeled; it is not global Freenet consensus. Document offline quorum and rollback limitation. Open game default stays provisional/nonfinancial.

### 11.5 Cross-shard movement and economic transfer (only after feasibility gate)

A safe design must have a single authoritative location for each player's spendable state / item, no double placement and no dual spend. Freenet contracts alone do not automatically offer atomic multi-contract transactions. The following is a **candidate protocol** for a trust profile that can verify a canonical or finalized source state; otherwise keep a single economy authority or use portals without item transfer.

```text
TransferId = H(profile, sourceAuthority, destinationAuthority, player, seq, intentId)
Prepare { transferId, sourceStateRoot, exactLockedAssets, destination,
          player, migrationNonce, sourceFinalityProof }
Claim { transferId, prepareDigest, destAuthority, acceptedAssets,
        destinationReceiptProof }
Finalize { transferId, claimDigest, destinationFinalityProof }
Abort { transferId, authorized mutually-exclusive abort proof }
```

1. Source validates ownership, locks exact assets against spend and exports prepare certificate backed by approved finality/validation proof; no copyable unsecured bearer receipt.
2. Destination verifies source identity/profile, canonical proof, exact assets and destination binding; consumes transferId once, stages claim. Assets become spendable only at defined finalized transition. Record tombstone resistant to replay.
3. Source finalizes and consumes locked assets based on destination claim proof. Recovery handles unknown ack by query, never issue second transfer with same locked assets.
4. Abort only with verifiable proof that claim cannot subsequently succeed (e.g. explicit mutually exclusive certified state), not client timeout. If unavailable, keep assets locked and visible as pending; define manual steward recovery under opted-in trust. No insecure timeout refund plus delayed claim.
5. For player migration, disable old region's material actions after lock, validate destination anchor and session/sequence lineage; reconcile old presence independently.

Feasibility acceptance: installed node supports necessary verified related state or independently verifiable certificate flow; concurrent source forks, duplicated receipts, delayed claim, partition, rollback, failed finalization, source/dest restart, double spend and abort race all tested. If any fail, **do not enable cross-shard trade**, record blocker and ship one-authority or separate-realm pilot. No pretend distributed 2PC over eventually consistent unfinalized records. Document whether packet proofs are accessible/data available and rule hash pinned.

### 11.6 Performance, observability, data availability

Instrument without player secrets: request result category, authority/shard type, event/payload size, queue length, verified projection duration, wasm CPU/memory, roots, ack/observation delay, chunk load p50/p95, renderer frame time, browser console errors, missing/failed shards. Redact signed message bodies, vault token/keys, full user identifiers where possible. Maintain bounded logs. Replicas retain/archive and independently validate; archive availability probes; restore cold node from backup and network; check latest verified manifest before accepting write. At least 3 geographically/operationally distinct nodes for pilot; measure connectivity and restart resilience. Avoid promising eternal persistence.

Graphics target: desktop hardware GPU 45 FPS typical (p95 frame time <=22.2ms target), lower-supported/mobile tier 30 FPS (p95 <=33.3ms); 15-min soak then 60-min session, report actual hardware/browser/quality. Existing SwiftShader checks are smoke only. Browser test physical low/mid-range mobile plus Chromium/Firefox, Safari if actual supported. Avoid hardware-independent requirements without recorded reference devices.

### 11.7 Load matrix and acceptance targets

Use isolated disposable identities and local network first; then consented multi-host private pilot; no public-network stress.

| Stage | Workload and environment | Required evidence |
|---|---|---|
| 2 | two real browsers, different profiles, shared gather/build/quest/trade | verified state roots, UI outcomes, reload |
| 8 | 3 nodes, 8 browser/headless players and scripted material actions | concurrency and conflicts |
| 16/32 | sustained 30 min, mixed gather/move/craft/build/trade/PvE | latency/state size/CPU and no leakage |
| 64 | 3+ isolated nodes, chunk travel, disconnect/reconnect | interest churn, bounded queues |
| 100 | 100 active simulated clients, 60 min mixed gameplay, 10% churn; then 100 real browser sessions on multiple machines for visual qualification | p95 ack/observation, roots, capacity, FPS and recovery |
| Chaos | node restart, partition, delay 50–500ms, duplicates, drops, invalid signatures, near-full state | deterministic convergence, conservation, explicit pending, no corrupt confirmed state |

Proposed starting SLOs (tune only with documented evidence): local material action preview <=100ms; network acknowledgment p95 <=1.5s isolated and <=3s private WAN; validated observation p95 <=3s isolated/<=6s WAN under test profile; near chunk render <=1s p95 warmed and <=3s cold while pending indicator accurate; convergence after restored stable network <=30s for test-sized region; no accepted material duplication/loss; zero sustained unbounded state/queue growth; no crash through 60-minute soak. Distinguish provisional rollback from confirmed data loss; late conflicts expected in Open. Do not advertise 100-player production MMO if only synthetic clients or one host tested. Gate on real measured limits, not arbitrary throughput estimates.

### 11.8 Tickets

FW11-01 instrument measured node limits and budgets; FW11-02 bounded log/index/checkpoint/summary and DA; FW11-03 separate regional presence and subscription manager; FW11-04 sharded projection/manifest and pagination; FW11-05 optional trust-profile finality and verified cross-authority settlement feasibility; FW11-06 concurrency/invariant/chaos tests; FW11-07 real GPU/mobile/WAN/load tests; FW11-08 release migration, rollback, pilot operator and incident playbooks.

**Gate G2:** all 11 phases implemented with evidence, bounded storage and validated gameplay under sustained 100-client load; 100 real browsers/multi-host evidence required before claiming that experience. If optional cross-shard settlement infeasible, retain measured bounded single authority/separate realm and accurately label the scope. Public pilot must explicitly document open trust, Sybil and rollback limitations; only publish after approved release criteria.

## 2. Implementation order, backlog and checkpoints

Use tickets above as issue IDs. Each ticket gets a small PR/commit, acceptance test and artifact output; no parallel branch writing incompatible schemas. Interface-first freeze for cross-team work.

| Milestone | Depends on | Required demo | Do not do yet |
|---|---|---|---|
| M0 baseline | clean audit + tools | current solo loop, recorded artifact versions | rewrite worldgen |
| M1 canonical slice | FW01, FW02 | harvest and build outside old grid | inventory schema overhaul until rule version frozen |
| M2 persistent slice | FW03, M1 | two peers, shared changes, retry and restart | public unrestricted writes |
| M3 survival core | FW04–06, M2 | food/rest/tools/shelter/chest/metal | PvP |
| M4 progression | FW07, M3 | guided 30–60 min gameplay | expansive content before balance |
| M5 living world | FW08–09, M4 | sites, NPC, cooperative PvE rewards | realtime combat authority |
| M6 community | FW10, M5 | economic exchange, projects, ACL | real-money economy |
| M7 MMO pilot | FW11, M6 | sustained measured 100-player profile | unsupported sharded economic transfer |

### 2.1 First vertical slice coding checklist (execute first)

- [ ] Capture audited current behavior, test artifact and version.
- [ ] Introduce new profile with canonical seed and rule/content binding, preserve old version.
- [ ] Implement WorldQuery, canonical entity resolve and integer surface; remove R=72 checks only in new rules.
- [ ] Extend WASM ABI and typed TS wrapper; compare native/WASM vectors.
- [ ] Replace stream renderer legacy grid target mapping for new profile; correct realm streams.
- [ ] Load actual generated starter resources + verified state; select entity via ID.
- [ ] Move to canonical target, gather, craft, build at validated site beyond ±72.
- [ ] Write two actor contested resource/build test; rejected action no mutation.
- [ ] Wire verified chunk/entity read+subscription, A/B/C persistence tests.
- [ ] Verify builds, manifests, docs, tests and gate G0; then proceed to survival features.

### 2.2 Definition of done per ticket

- Source compiles and behavior is reachable from real runtime path (not unused prototype).
- Rust authoritative/native/browser/contract behavior matches where material; TS typed and architecture checks clean.
- User-visible status/error/recovery path implemented. Accessibility: keyboard/touch, readable labels, color not sole indicator.
- Unit, negative, invariant, integration and regressions pass; include before/after trace.
- All changed artifacts rebuilt reproducibly; update hashes, release manifest, docs and agent hierarchy.
- Explicit actual test results vs blocked/untested; no claim of passing unexecuted tests.
- Migration or compatibility test where state/wire changes. No silent old data loss.
- No unexplained new dependency, no secrets, test keys disposable. Public deployment only under repository authorization after checks.

## 3. Verification and acceptance suite

### 3.1 Shared invariant suite (run against native Rust, browser engine, actual contract)

| Invariant | Verification |
|---|---|
| Determinism | same canonical action set + config → same accepted/rejected outcomes and roots; random arrival permutations |
| Conservation | inventory + equipped + drops + escrow + containers + transfers change only by explicit allowed sources/sinks |
| Ownership | one unique item/structure owner and one spendable location at a root |
| Depletion | entity generation consumed at most once; regeneration distinct generation |
| Atomicity | invalid craft/build/trade/loot claim leaves material state unchanged |
| Causality | missing dep pending, invalid seq/fork handled deterministically; no auto-resign |
| Authorization | wrong identity/role/realm/claim/signature fails |
| Spatial correctness | canonical query, boundaries, reach and occupancy match renderer |
| Persistence | reconnect/restart/cold replica produces same validated root and material projection |
| Limits | size/count/CPU bounds before expensive operations; near-full state retains recovery path |
| Compatibility | old WASM/fixtures/IDs unchanged; explicit migration builds new version |
| Privacy | no secret keys/vault token in public contract, logs, exports or telemetry |

Property-based test generators: valid/invalid signed action sequences, duplicate/reordered batches, conflicting branches, negative/extreme coords, malformed codec, overflow values, missing dependencies, cross-realm mismatch, late updates. Differential test reference reducer vs incremental/cached implementation. Fuzz parser/reducer inputs under bounded memory/time. Include fixed fixtures in tests/fixtures versioned; never regenerate golden vectors just to make failing behavior pass unless reviewed semantic change.

### 3.2 Proposed test layout

- `tests/world-storage/`: canonical generator, surface parity, terrain/entity sync, realm isolation.
- `tests/runtime/`: actual shared runtime intents, inventory/survival/progression.
- `tests/motion/`: route/anchor/collision bounds, prediction reconciliation.
- `tests/rules.test.ts`: preserve legacy tests; create separate new rule suite.
- `tests/encounters/`, `tests/progression/`, `tests/economy/`: authoritative differential tests, not preview-only.
- `tests/sync/`, `tests/convergence/`: signed union/unknown ack/outbox, adversarial delivery.
- `tests/e2e/`: real browser Playwright: movement→gather→craft→build→farm→eat→skills→NPC→PvE→trade. Test full gameplay, not only panels.
- `scripts/art/network.ts` or dedicated TypeScript load tool, `scripts/lab/`: isolated multi-node, realistic signed material actions and archived evidence.
- `verification/evidence/gameplay-vNext/` (choose exact version): machine-readable results, release hashes, hardware/network details and sample screenshots.

### 3.3 Baseline commands and new gates

Recheck current package scripts and tool versions first. Commands present in audited baseline include:

```bash
pnpm install --frozen-lockfile
rustup target add wasm32-unknown-unknown
pnpm typecheck
pnpm lint
pnpm check:arch
pnpm build:worldgen
pnpm build:world-storage
pnpm compile
pnpm test
pnpm test:all
pnpm test:world-storage
cargo test --locked --workspace
pnpm test:e2e
pnpm test:node
bash scripts/release/verify-release.sh
bash scripts/release/gate-all.sh
```

Some workspace features require explicit contract/browser ABI flags; use actual build scripts and Cargo manifest rather than assume cargo test covers all compiled artifacts. Add new targeted commands (names proposed, implement before use): `pnpm test:gameplay`, `pnpm test:parity`, `pnpm test:multiplayer`, `pnpm test:load:isolated`, `pnpm content:validate`, `pnpm test:migration`. Ensure install/build reproducible; tool availability is an explicit gate. If test cannot run, mark BLOCKED and attach command+error. Use local Freenet scripts with isolated ports, not standard production node. Distinguish unit test count from behavior coverage.

### 3.4 End-to-end acceptance scenario (repeat for both Original and Strata)

1. Fresh identity opens default shared world, tutorial and public-state consent.
2. Walk/sprint/path to visible real entity, gather correct wood/stone, peer sees depletion.
3. Craft/equip tool; inventory/durability/hunger/stamina reflect confirmed state.
4. Build campfire, shelter and chest; check collision, role access and persistence.
5. Plant, tend, harvest, cook, eat, rest; skill level unlocks and quest advances.
6. Explore beyond old grid and cross negative chunk/realm via portal; discover distinct site.
7. Visit NPC/board; accept and deliver quest once.
8. Two travelers join PvE, resolve validated encounter, claim loot once.
9. List barter offer, second player buys, both see atomic exchange.
10. Create village and fund project, check unauthorized actor denied.
11. Disconnect during material action, reconnect and reconcile same signature; no duplicate, exact pending/corrected UI.
12. Reload both browsers, restart replica; verify same world/game roots and identities.
13. Export recovery backup and validate import preview; do not implicitly publish solo inventory.

Record player session length, blocker count, time to first tool and shelter, resource availability, action confirmation latency and network correction UX. At least one human review for feel; fix bad onboarding before adding content.

## 4. Migration and deployment specification

1. Freeze audited v1 and any existing v2 preview artifacts; archive manifest and verified state. Export signed history and traveler files separately. Never modify identity vault/delegate bytes without a separate safe migration plan (existing keys depend on code).
2. Create an ADR for new immutable game profile and schema; bind full canonical generator config + content hash + rule version. Build engine and contract artifacts; compute actual instance keys with repository tools. Do not hardcode invented keys or reuse old signing domain.
3. Choose migration policy per data type. Existing world resource coordinates may refer to a different terrain; preserve old legacy atlas read-only/playable fallback. Map only validated compatible resources/buildings where new geometry and ownership fit; convert remaining legitimate material inventory to deterministic migration stacks/overflow crates and record source proof. No direct re-sign of old actions as new rules. Migration requires authenticated consent, unique source-root/profile/actor import receipt, one import per eligible old asset and explicit destination. If reliable source proof/finality absent, default fresh shared world and allow legacy archive viewing/solo copy only.
4. Verify dry-run with fixtures: old inventory totals, unique item IDs, homes/claims, lost/incompatible placement report, collision and realms. Migration cannot mint duplicates by restoring twice. Test upgrade and rollback with throwaway users.
5. Release manifest maps website version, protocol/rule/content/generator hashes, contract artifacts, epoch and keys. Rebuild artifacts, regenerate release manifest and SHA256SUMS, run integrity and all appropriate gates. Record actual code commit versus served bundle; verify deployed sandbox page and world.js hash, baked keys and engine hash. Do not claim live verification from README alone.
6. Deploy isolated local; approved private pilot gradually (2→8→32→100); preserve old route/fallback. Follow root AGENTS standing authorization and relevant runbook for network publication only after verified feature/fix. A new incompatible profile warrants explicit migration decision; do not silently switch active default mid-session or during unresolved material writes.
7. Rollback is route/config revert to last compatible version, not destructive inverse mutation of new contract. Keep both histories, never overwrite old signed data. Stop writes on detected invariant failure, display recovery notice; collect sanitized evidence, reconcile or migrate by published policy.
8. Release decision report: GO/HOLD/NO-GO per profile/tier, observed version, hashes, test gates, untested limitations, node status, known risks and support steps.

## 5. Risk register and explicit tradeoffs

| Risk | Severity | Mitigation / decision |
|---|---|---|
| Different visual vs economic terrain | Critical | Phase 1 canonical query and parity, no legacy overlay in new profile |
| Double gather/trade or split atomicity | Critical | one economy authority initially, proof-gated sharding |
| Full-log state growth / expensive replay | Critical | measured capacity, bounded checkpoints/archive, explicit finality tradeoff |
| Sybil/automated actions/conflicting branches | High | signed sequences, bounded inputs, effort/ACL, correction feedback; open trust remains limited |
| Fake time/respawn/reward mint | High | deterministic effort/turns, opted-in signed clock only |
| Unavailable chunks or volatile outbox | High | pending/error status, verified sync, encrypted recovery/export, replicas |
| Rule upgrade forks/identity loss | Critical | versioned profile/new domain, frozen vault, explicit migration/rollback |
| Renderer performance | Medium | bounded cache/instancing/LOD, actual GPU/mobile qualification |
| Poor onboarding / depleted spawn | High | deterministic accessible seed, renewal, guide real targets |
| Live network assumptions | High | isolated tests, multi-host consented pilot, no unsupported guarantees |

Deferred optional extensions after v1 pilot: real-time authoritative combat, PvP, volumetric caves, vehicles, pets/taming, advanced farming seasons, complex physics, WebGPU, customizable user asset uploads, cross-world financial exchange. None are required to call the core survival prototype playable. Cross-authority economic transfer is conditional on verifiable finality/proof feasibility, not an assumed feature of Freenet.

## 6. Final delivery checklist for coding agent

- [ ] Phase 01: canonical 128-bit world rules, no legacy ±72 bound in new world, realm-specific geography.
- [ ] Phase 02: collision, pathfinding, spatial intents and safe movement.
- [ ] Phase 03: persistent verified patches/entities, reliable outbox/recovery and multi-peer convergence.
- [ ] Phase 04: stacks, unique tools, durability, equipment, chests and atomic movement.
- [ ] Phase 05: HP/hunger/stamina, food/rest, renewable resources, death/respawn.
- [ ] Phase 06: useful tiered recipes/stations and modular construction.
- [ ] Phase 07: XP/skills, quests/tutorial, real rewards and progression HUD.
- [ ] Phase 08: generated POIs, NPC services, wildlife and honest environment simulation.
- [ ] Phase 09: verified cooperative PvE, loot, recovery.
- [ ] Phase 10: safe barter, delivery jobs, village governance, projects/social.
- [ ] Phase 11: bounded state, separate regional presence, DA, load tests, migration and measured 100-player profile.
- [ ] G0/G1/G2 evidence and actual observed deployment identity; all blockers recorded.
- [ ] Original and Strata style parity; no unnecessary graphics rewrite.
- [ ] No secret leakage, double-spend, fake confirmations, unsupported global-finality claims or silent legacy migration.

## 7. References inside the audited repository

Repository root: https://tangled.org/taquangkhoi.tngl.sh/freeworld
- README.md; AGENTS.md; docs/architecture/overview.md; docs/architecture/world-storage.md; docs/architecture/strata-art-engine.md; docs/architecture/game-runtime.md.
- protocols/world/v2/specification.md; protocols/world-storage/v1/specification.md; protocols/world-storage/v1/binary-codec.md; existing ADRs 0004, 0005, 0006, 0010, 0012, 0013.
- crates/world-game/src/{game,terrain,profile,lib,browser}.rs; crates/worldgen/src/{entities,chunk,lib}.rs; crates/world-protocol/src/{game,state,params}.rs; contracts/world-storage/src/lib.rs.
- contracts/world/src/v2/{motion,economy,encounter,progression,index,sync,snapshot}.rs; packages/game-runtime/src/{runtime,selectors}.ts; packages/world-client/src/store.ts and sync/; packages/world-storage/src/{streamer,ids,generator}.ts; packages/renderer-three/src/streamRenderer.ts and render/strataEntities.ts.
- apps/web/src/features/{inventory,building,character,goals,combat,governance,trading,world-map,worlds,social}; tests/runtime/ws1.test.ts; tests/world-storage/game.test.ts; tests/e2e/baseline.spec.ts.
- verification/evidence/strata-v1/{README.md,clients.json,network.json}; verification/reports/release/; docs/runbooks/.

**Implementation request for the coding agent:** Use this single specification to finish every phase, not just generate scaffolding. Begin by reconciling the current main branch and the immutable protocol/migration decisions; implement the Phase 1 vertical slice, verify it, then proceed in dependency order. Keep a runnable game through every milestone. If an authoritative feature cannot be implemented honestly within the Freenet trust or toolchain constraints, report the blocker and ship the safe bounded alternative rather than simulating success.


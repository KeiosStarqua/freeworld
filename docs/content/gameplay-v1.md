# Gameplay content registry v1

`content/gameplay-v1/` is the plain-data content registry for the survival MMO spec (Phases 04–08). It is additive: existing `content/economy`, `content/encounters` and `content/seasons` registries are unchanged and keep their own schemas.

## Version and manifest

- `manifest.json` uses schema `freeworld.gameplay.manifest.v1`, `contentVersion: "gameplay-2026-12-30.1"`, `registryVersion: 1`, `digestAlgorithm: "sha256"`, a sorted `files` list and `pinnedDigest`.
- Every data file declares `schema: "freeworld.gameplay.v1.<name>"` (for example `freeworld.gameplay.v1.items`) and the same `contentVersion`.
- The content digest is the sha256 of canonical JSON over `{ manifest, files }` with `manifest.pinnedDigest` removed, object keys sorted recursively, `manifest.files` sorted, and arrays of objects with an `id` sorted by `id`. Reordering authoring keys/collections therefore does not change the digest.
- Semantic changes require bumping `contentVersion` and re-pinning `pinnedDigest` from the validator output.

## Data files and schemas

All IDs are stable snake_case (`^[a-z][a-z0-9_]*$`), all numbers are integers, text is bounded printable ASCII, and unknown keys are rejected.

| File | Contents | Key fields |
|---|---|---|
| `items.json` | 30 items | `id`, `name`, `category` (`raw`, `refined`, `food`, `seed`, `tool`, `equipment`, `consumable`), `maxStack` (1–64), `weight100` (1–10000), `rarity`, `tags`, optional `durabilityMax`, `equipmentSlot`, `toolType`/`toolTier` (tools only), `useEffect` (`hunger`/`hp`/`stamina`, food/consumables only). Tools/equipment have `maxStack: 1`. |
| `recipes.json` | 18 crafting recipes | `station` (`hand` or building station tag), optional `alternateStations`, `inputs`/`outputs` (`{itemId, qty}`, positive, ≤ item `maxStack`), `effortCost`, `skillId`, `xp`, `actionStages`, `salvagePolicy`, optional `skillReq`, `toolRequired`, `recyclable`. Inputs and outputs must be disjoint. |
| `buildings.json` | 19 modular buildings | `category` (`station`, `storage`, `shelter`, `farm`, `structure`, `path`), `requiredMaterials`, `footprintCells` (unique `[x,z]`, includes anchor `[0,0]`), `collisionCells`/`foundationCells` subsets of footprint, `permittedSurface`, `supportRule`, `maxSlope`, `stationTags`, `storageSlots`, `maxHp`, `upgradeTo` (acyclic), `restSite`, optional `requiresStation` (must be another building's station tag). |
| `survival.json` | Survival tuning and 3 foods | `tuning.maxHp/maxHunger/maxStamina` (100), starting values (100/80/100), effort costs (`gather` 4, `mining` 6, `build` 8, `craft` 2, `tend` 2, movement/sprint/combat), `effortPerHungerPoint: 10`, `rest` (40 stamina, ration food, cooldown), `respawn` (no inventory drop), `farm` (4 stages, water/care/harvest/seed return), `healing` (bandage 15). `foods`: berries +8 hunger, bread +20, stew +35, matching item `useEffect`. |
| `skills.json` | 8 skills | `maxLevel: 10`, shared `xpThresholds: [0, 30, 80, 160, 280, 450, 700, 1000, 1400, 1900]`, skills `woodcutting`, `mining`, `farming`, `construction`, `crafting`, `cooking`, `exploration`, `combat`, each with fixed level milestones of kind `yield_bonus`, `effort_reduction` or `unlock`. |
| `quests.json` | 7-quest starter chain | `version`, `prerequisites` (acyclic), `objectives` (`gather`, `craft`, `equip`, `build`, `plant`, `tend`, `harvest`, `cook`, `eat`, `discover`, `discover_biome`, `visit`, `deliver`, `repair`), `rewardBundle` (`items`/`xp`/`unlocks`), `scope`, `repeatPolicy`, `sourceNpcOrBoard`. Starter chain: Welcome to the Frontier → First Tools → A Place to Rest → Food for Tomorrow → A Workshop → Beyond the Shore → Neighbor in Need. Repeatable quests would require a funded `rewardPoolCap`. |
| `biomes.json` | 6 biomes, 10 resource nodes | Biomes `meadow`, `forest`, `highland`, `wetland`, `coast`, `crystal_cavern`. Resources: `biomes`, `yields`, `skillId`, `xp`, `staminaCost`, optional `toolType`/`minToolTier`, `renewable`, `renewalEffort` (renewable only), `maxPerChunk`. Ore/crystal gates: copper pick tier 1, iron tier 2, crystal tier 3; wood/stone/fiber/berries/water/clay are tier 0. |
| `wildlife.json` | 4 wildlife templates, 3 encounter templates | Wildlife `behavior` (`passive`, `territorial`, `hostile`, `decorative`), biomes, spawn bounds (`maxPerRegion >= maxPerChunk`), `hp`, `damageMin/Max`, `drops`, `skillId`, `xp`, optional `encounterTemplateId`. Encounters bound `wildlifeId`, `maxTurns` 1–24, `maxParticipants` 1–4, `rewardItems`, `skillId`, `xp`. |
| `npcs.json` | 3 NPC templates | `role` (`guide`, `merchant`, `steward`), `services` (`guide`, `quest_board`, `trade`), bounded `trades` (`giveItemId/qty` player gives, `receiveItemId/qty` player receives, `stockLimit`), bounded `dialogue` graph with localization `textKey`s and typed actions, `scheduleMode`, `inventoryPolicy`. Trade merchants require a stocked policy and distinct exchanged items. |
| `sites.json` | 6 canonical POI templates | `village`, `abandoned_camp`, `ore_deposit`, `ruins`, `scenic_viewpoint`, `forest_grove` with biome allowlists, `minDistance`, `footprint`, `discoveryRadius`, `safeZone`, `serviceNpcTemplates`, `resourceSpawns` (`resourceId`, `minCount`, `maxCount`) and optional `encounterTemplateId` (forbidden on safe zones). |

## Validation rules

`scripts/content/validate.ts` enforces:

- manifest/file schema match, matching `contentVersion`, exact expected file set, and pinned sha256 digest;
- unique IDs, key and type checks, numeric bounds, no negative/zero recipe, building or trade costs, and no zero-stat food;
- all cross-references exist (items, recipes, buildings, stations, skills, biomes, resources, wildlife, NPCs, sites, quests, dialogue nodes, upgrades);
- recipe cycles must include an explicitly `recyclable: true` recipe, no cyclic recipe may produce more units than it consumes, and cyclic groups must lose at least one unit overall;
- quest prerequisites and building upgrades are acyclic; rest/farm/healing/survival references match their item/building effects;
- every item, recipe and building is production-reachable from raw resources, wildlife drops and farm harvests using `hand` or constructible station tags (skill level requirements are pacing gates and intentionally ignored by reachability).

## Commands

```sh
node scripts/content/validate.ts        # or: pnpm content:validate
node --test tests/content/registry.test.ts
```

The validator prints a deterministic JSON summary containing `contentVersion`, `digest`, counts and reachability totals, and exits non-zero on the first validation error with a stable error code (`SCHEMA`, `UNIQUE_ID`, `REFERENCE`, `BOUNDS`, `NEGATIVE_COST`, `ZERO_COST`, `RECIPE_CYCLE`, `RECIPE_NET_GAIN`, `QUEST_CYCLE`, `UPGRADE_CYCLE`, `UNREACHABLE`, `DIGEST_MISMATCH`, `MANIFEST`, `MISSING_FILE`).

## Scope limitations

This change authors and validates data only. It does not wire the registry into Rust/WASM reducers, the browser runtime, renderer or protocol hashes; consumers must load the pinned registry and implement the referenced actions, recipes, footprints, survival math, quests and site spawning. Recipe net-gain detection is a conservative unit-count check on strongly connected components; it does not prove value conservation for arbitrary acyclic chains.

# content/gameplay-v1/

## Purpose

Versioned plain-data gameplay registry for the survival MMO spec (Phases 04–08): items/equipment/tools, recipes, buildings/footprints, survival/food tuning, skills, quests, biomes/resources, wildlife, NPCs and site templates.

## Ownership

- `manifest.json` — schema `freeworld.gameplay.manifest.v1`, `contentVersion`, registry version, sorted file list, sha256 `pinnedDigest`.
- `items.json`, `recipes.json`, `buildings.json`, `survival.json`, `skills.json`, `quests.json`, `biomes.json`, `wildlife.json`, `npcs.json`, `sites.json` — data files; each declares its `freeworld.gameplay.v1.<name>` schema and matching `contentVersion`. This registry is design/validation/art-catalog data only; the runtime gameplay authority (recipes, build costs, quests, skills) is `crates/world-game` exposed through the `book` ABI.
- `content/AGENTS.md` indexes this child; validator/test tooling lives in `scripts/content/validate.ts` and `tests/content/registry.test.ts`.

## Local Contracts

- All values are integers or ASCII strings; stable snake_case IDs; no executable content, URLs or client-defined offsets.
- Recipes/construction inputs are positive; no recipe may input and output the same item; item cycles require an explicit `recyclable: true` recipe and a net unit loss across the cycle.
- Every item, recipe and building must be reachable from raw resources/wildlife/farm production via `hand` or constructible station tags (skill gates are pacing, not reachability blockers).
- `contentVersion` changes whenever semantics change; update `manifest.json` and re-pin `pinnedDigest` from the validator digest. Never hand-edit `pinnedDigest` to an unverified value.

## Work Guidance

- Edit the JSON source, run `node scripts/content/validate.ts` to obtain the canonical digest, update `manifest.json:contentVersion`/`pinnedDigest`, then rerun validation and tests.
- Keep the starter loop (`wood/stone -> stone tools -> planks/cloth -> campfire/tent/workbench -> hut/chest/farm -> grain/bread -> furnace -> copper/iron/crystal tools`) intact.
- Do not duplicate or override existing `content/economy`, `content/encounters` or `content/seasons` data; this registry is additive.

## Verification

- `node scripts/content/validate.ts` — schema, reference, bounds, cycle/net-gain, reachability and digest checks.
- `node --test tests/content/registry.test.ts` — repository validation plus bad-fixture, cycle, net-gain, starter-loop and deterministic-digest tests.

## Child DOX Index

No child documents.

# content/

## Purpose

Authored plain-data content registries used for validation, tooling and art catalogs. Runtime gameplay rules live in Rust (`crates/world-game`); the browser reads recipes/buildings/quests/skills from the engine `book` ABI, not from these JSON files.

## Ownership

- `gameplay-v1/` — survival MMO content registry (items, recipes, buildings, survival, skills, quests, biomes/resources, wildlife, NPCs, sites) and its manifest.
- `economy/` — P08 economy balance data (`trade.json`).
- `encounters/` — P10 encounter/NPC/biome/telegraph/drop data (`registry.json`).
- `seasons/` — P11 progression/quest/season/community data (`registry.json`).

## Local Contracts

- Content is pure JSON data: no scripts, URLs or executable payloads; stable IDs and explicit versions.
- Do not change an existing registry's semantics without updating its version and verification evidence; keep older registries immutable unless their owning task says otherwise.

## Work Guidance

- Prefer additive registries for new gameplay content; keep existing economy/encounters/seasons files untouched when adding `gameplay-v1/`.
- Run the owning validator for any content directory you edit.

## Verification

- `node scripts/content/validate.ts` / `node --test tests/content/registry.test.ts` — gameplay v1.
- `node --test tests/economy/economy.test.ts`, `node --test tests/encounters/encounter.test.ts`, `node --test tests/progression/*.test.ts` — existing registries.

## Child DOX Index

- `gameplay-v1/AGENTS.md` — survival MMO gameplay registry schema, contracts and validation.

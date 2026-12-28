# content/encounters/

## Purpose

Bounded plain-data content definitions for P10 NPCs, original opponents, biomes, telegraphs, drop tables and peaceful alternatives (`registry.json`, schema `freeworld.encounters.content.v1`).

## Ownership

- `registry.json` — single source for three NPC roles (harbor guide, gardener, cartographer), three standard opponents plus one multi-stage guardian, three biomes, four encounter definitions, their telegraphs/tutorial text, bounded drop tables and peaceful story alternatives. Read by Rust via `include_str!` and by JS/Node via JSON parse; never executable code.

## Local Contracts

- Pure data only: no scripts, functions, URLs, or unbounded text; unknown keys and non-ASCII/control text are rejected by both `contracts/legacy-world/src/v2/encounter.rs` and `packages/encounters/src/content.js`.
- Machine telegraph codes (`THORN_LASH`, etc.) are separate from localized display text; all damage <= 5, drop assets must be P08 native assets, guardian requires 2..=4 stages, standard opponents exactly 1 stage.
- Peaceful alternative story id must equal the encounter story id so combat is never mandatory for story access.
- Content version changes require regenerating `tests/encounters/golden-vectors.json` and publishing new vectors.

## Verification

- `node --test tests/encounters/encounter.test.mjs` validates the registry and rejects malformed content.
- Rust parsing/validation tests live in `contracts/legacy-world/src/v2/encounter.rs` (BLOCKED without permitted Rust build).

## Child DOX Index

No child documents.

# content/seasons/

## Purpose

Bounded plain-data content for P11 progression, quests, seasons and community goals (`registry.json`, schema `freeworld.progression.content.v1`, content version `seasons-2026-12-27.1`).

## Ownership

- `registry.json` — single source for XP rules, 10 level unlocks, 20 landmarks, 3 repeatable expeditions, the season manifest (10 objectives, 8 required, explicit transitions), 3 optional cooperative projects (6 stages; first stage requires 30 wood and 15 stone), 12 rewards, 12 authored quests (5-step first session, 3 co-op, restoration ending, peaceful route, repeatable expedition, memorial) and migrations. Read by Rust via `include_str!` and by Node via `tests/progression/validate.mjs`; never executable code.

## Local Contracts

- Pure data only: no scripts/functions/URLs, ASCII bounded text, exact keys, unique IDs, references to P08 assets/buildings/recipes and P10 story IDs.
- Quest graph must be acyclic (Kahn's algorithm) and reachable; quest target/costs must reference known P08 recipes/construction; first community project stage 1 is exactly 30 wood + 15 stone; ending and peaceful quests cannot require co-op.
- Unlock entries are pure affordances (`level`,`kind`,`id` only); no yield multipliers or paid advantage. Content updates must preserve quest IDs or add a migration.
- Changing content requires updating `content_version`, refreshing evidence under `verification/evidence/P11/` and keeping Rust/JS mirrors aligned.

## Verification

- `node tests/progression/validate.mjs content/seasons/registry.json` validates content, graph and balance simulation.
- `node --test tests/progression/progression.test.mjs` runs content validation, FW-034..FW-036 and migration checks.
- Rust embedded tests in `contracts/legacy-world/src/v2/progression.rs` are BLOCKED without a permitted Rust build.

## Child DOX Index

No child documents.

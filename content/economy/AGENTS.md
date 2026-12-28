# content/economy/

## Purpose

Player-facing economy balance data for P08: stable asset IDs, asset classes, bounded built-in recipe bills, construction costs, farm/mill yields and authored realm economy groups.

## Ownership

- `trade.json` — `freeworld.economy.balance.v1`: assets/classes/tool bonuses, built-in recipes, construction costs, farm policy, trade bounds, authored realm groups and reward source types.

## Local Contracts

- Asset IDs are stable across realms; `native_assets` are raw resources and arbitrary recipes must never output them.
- Only `tool` assets in the fixed built-in table declare bonuses, and only a tool in the active economy group bag applies one.
- Player-created realms own a private `realm:<eventId>` group; authored realms share a group only when every manifest entry in that group sets `share_group_permitted: true`.
- `contracts/legacy-world/src/v2/economy.rs` mirrors these constants; update both together and keep fixture version 1 untouched (economy records are a proposed P00 protocol extension).

## Work Guidance

- Keep all numeric bounds positive and checked; no caller-supplied balances or reward amounts skip receipt validation.
- Changes that alter trade/farm/recipe meaning require a P00-approved protocol revision.

## Verification

- `node --test tests/economy/economy.test.mjs` asserts `content/economy/trade.json` matches the JS mirror constants and runs FW-025..FW-027 plus conservation checks.
- Rust `contracts/legacy-world/src/v2/economy.rs` tests are checked in; local cargo/rustc builds are prohibited, so Rust native/WASM status is BLOCKED until a permitted build.

## Child DOX Index

No child documents.

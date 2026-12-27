# examples/

## Purpose

Shipped example world data for trying populated maps.

## Ownership

- `Reed-Landing.json` — starter map with a hall, nation, open land, mill, harvest-ready field owned by the builder, cottage, tent, portal at (−2, 7), recipe, and quest. Merging is additive and can change conflicting actions.

## Local Contracts

- Map imports are signed world history; must remain valid under the current rules engine and atlas domain.
- The sample builder is a disposable identity; never include private keys or live presence in examples.

## Work Guidance

- Regenerate examples with the repo tooling when action formats or rule validation change.
- Keep example size within the 8 MB import limit.

## Verification

- Merge through **Worlds → Merge map** in a fresh solo save, or load via the repo's map tooling, and confirm it is accepted.

## Child DOX Index

No child documents.

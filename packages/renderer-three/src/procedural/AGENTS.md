# Strata procedural models

## Purpose

Compile the bundled MIT shape catalog to reusable local meshes.

## Ownership

- `catalog.json` owns palette roles, recipes and semantic variants.
- `grammar.ts` owns validation, cosmetic hashing and expansion without Three or browser APIs.
- `bake.ts` owns indexed hard faces and socket transforms.
- `index.ts` maps worldgen IDs, grid resources, structures and six design styles to geometry.

## Local Contracts

- Validate the entire graph before expansion. Only signed semantic fields may select art. Never evaluate or fetch recipes.
- The model pool is finite. Each renderer retains it and releases once on teardown. Realm buildings are caller-owned.
- Keep all player construction inside the tile footprint. Preserve ground anchors and interaction identity across detail levels.

## Work Guidance

Follow `docs/art/authoring.md`. For an intentional catalog change, review the generated variants, document the visual change and update the fingerprint fixture.

## Verification

- `node scripts/art/validate.ts`
- `node --test tests/render/strata-art.test.ts`

## Child DOX Index

No child documents.

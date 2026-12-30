# Strata terrain

## Purpose

Build presentation-only surfaces from decoded World Storage v1 chunks.

## Ownership

- `sampling.ts` validates renderer bounds, reads the visual surface, copies shared edges and creates isolated terrace previews.
- `prepare.ts` and `biomes.json` produce typed chunk-local land, water and vegetation buffers. Worker and synchronous fallback use the same code.
- `index.ts` adapts buffers to Three, owns shader hooks and applies reversible ground-cover masks.

## Local Contracts

- The SW–NE triangle diagonal and eighth-unit vertex heights match Original. Keep `sampleHeightAt` separate for gameplay queries. Use `surfaceAt` only for visual anchors.
- The owner of an edited vertex is its positive-side chunk. Refresh west, north and northwest consumers with `withHalo` when the owner changes.
- Only collapse planar blocks with identical material and biome. Preserve all outer-edge samples and stitch to unmerged interiors. Shade global contours without displacing vertices.
- Clip every wet cell to the submerged part of its two triangles. Only the v1 sentinel means dry. Water and cover ignore raycasts.
- Keep `previewTerraces` in the isolated gallery. Freeze all borders and wet vertices. Its sloped connectors have no authority over movement.
- The renderer disposes each surface group's geometries and materials. Keep worker input independent of Three and DOM. Transfer only newly created buffers.

## Work Guidance

- Palette entries are six-digit sRGB, converted once before upload. Match biome and material IDs to `crates/worldgen/src/geography.rs`.
- Call `maskCover(group, blocked, resourceAt?)` on the surface group when player occupancy or resources change; `resourceAt(x,z)` returns the canonical resource code at a tile. The original indices are retained for restoration.

## Verification

- `node --test tests/render/strata-terrain.test.ts` covers geometry, seams, clipping, ownership, cover, picking, invalid input and preview behavior.

## Child DOX Index

None.

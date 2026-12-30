# Authoring Strata models

Edit [catalog.json](../../packages/renderer-three/src/procedural/catalog.json).
These original FreeWorld recipes and primitives are MIT licensed with the
repository. They contain no downloaded images, fonts, models or executable code.
The catalog ships with the client. Keep player data and URLs out of it.

## Add a cottage

Add this entry inside `modules`, then append `"harbor"` to `variants.hut`.

```json
{
  "harbor": [
    {"id":"walls","op":"module","ref":"shell"},
    {"id":"tiles","op":"module","ref":"gable","tone":"slate"},
    {"id":"light","op":"primitive","shape":"crystal","color":"gold",
     "at":[0,0.75,0.44],"scale":[0.05,0.09,0.05],"lod":0}
  ]
}
```

One tile is one unit. Keep the ground anchor at local zero, Y up, door facing
+Z, player buildings within ±0.5 in X and Z. Village halls scale by 2.4 and
village cottages and mills by 1.9 at the model adapter. Generator rotation
and size still apply to each instance. A new pine can reuse `trunk` and
stack tapered `cone` crowns as in `spire`. Register its root under `variants.pine`.
Check the full tree and the crown silhouette from all sides.

## Grammar

Each node has a unique sibling `id`, a fixed `op`, and optional `scale`,
`rotate`, `at` vectors applied in that order under the parent transform.
Use thousandths or coarser. Euler angles are XYZ degrees within ±360,
translations within ±8 and scale components from 0.005 to 8. Optional
`lod` is the last detail level that includes the node, from 0 near to 2 far.

| Operation | Fields |
| --- | --- |
| primitive | `shape` is box, slab, bevel, wedge, hex, taper, cone, rock, crystal or blade. Use a palette key for `color` or inherit `$tone`. Bevels become boxes past LOD0. |
| group | Apply a common transform to `children`. |
| module | Expand `ref` with optional `tone` palette argument. |
| choose | Select one of 1–16 `choices`, each with a module `ref` and integer `weight` from 1 to 65535. |
| repeat | Emit `children` for 1–32 copies using `count`. Multiply `step` and `turn` vectors by the zero-based index. Nest for a grid. |
| mirror | Emit `children` and reflect them across `axis` x or z. The baker corrects face winding. |
| if | Expand `children` when `param` equals `equals`. Compare growth to an unsigned byte, mature to a boolean or tone to a palette key. |
| socket | Record the named local matrix in geometry metadata. |
| empty | Emit nothing. |

Use wood and plaster for body surfaces, bark and shadow for recesses, slate
or roof for roofs, cream and gold for highlights and jade for crystalline
accents. Palette colors are sRGB and the baker converts them once. Bright
details use vertex colors under scene lighting. Growth has three visual
stages (0, 1, 2+). Realm rules alone determine harvest readiness.

The validator traverses unselected branches too. Keep the source under
1 MiB, each module within 64 KiB, 16 palette roles, eight variants per
semantic ID, eight levels and 256 expanded nodes per root. Triangle limits
are 12000, 4000 and 500 by level. Common plants have 300, 250 and 100.
The CLI also compares Rust template numbers and construction costs,
checks footprints, then prints indexed buffer bytes and triangle counts.

## Stable variants and review

Variant selection hashes the ordered fields `freeworld/art/1`, style,
catalog fingerprint, stable ID, semantic name and `silhouette`, modulo
the number of roots. Each UTF-8 field has a four-byte little-endian byte
length. The 32-bit FNV-1a accumulator starts at 2166136261 and uses
`Math.imul` with 16777619. The avalanche uses shifts 16, 15, 16 with
multipliers 0x7feb352d and 0x846ca68b. Zero is valid. Fingerprints use
this cosmetic function on compact JSON with sorted object keys. Keep
array order deliberate. Weighted choices use style, root and stable node
path so repeated instances share baked geometry.

Run `node scripts/art/validate.ts` from the repository root. An alternate
catalog path is accepted as its first argument for offline review.
Inspect the local preview at near and far settings, especially roof overhang,
foot contact, resource readability, silhouettes and shadows. Compare the
same coordinates using Original. Intentional edits change the fingerprint
and can redistribute variants throughout the world. Review before recording
new vectors in `tests/render/strata-art.test.ts`, then run that file with
`node --test`. The fingerprint has no gameplay or signature role.

The adapter maps the nine Rust generator template IDs in order from hall through
reed, surface crystal/ore (template 10) and neutral markers for allowed template
IDs 11–15, separate Gather kinds 1–5, all construction costs and custom design
styles 0–5. Six site templates and the four canonical wildlife kinds (rabbit,
deer, boar, guardian) also have recipes. Unrecognized designs use a neutral
stone marker; invalid template IDs return undefined for the renderer's neutral
fallback. Inventory-only objects retain their existing UI and have no terrain
model.

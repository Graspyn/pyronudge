# Meshes on demand (spec 92d)

`make_mesh` builds a mesh from a small JSON recipe in the engine (`engine/fx/fx_mesh_ops.gd`, run by
`engine/tools/make_mesh.gd`) and stores it as a `.glb` asset of the project (kind `mesh`). A mesh layer draws it with
the material stack (`glb: "asset:<id>"`); a debris layer throws its pieces as chunks.

Previews `make_mesh` drew (each from four sides): a twisted horn swept along a spine, a lathe vase with a groove cut
by a boolean, a displaced rock in eight Voronoi pieces (pulled apart), an extruded blade.

```json
{
  "parts": [
    {"shape": "sweep", "spine": [[0,0,0],[0.1,0.5,0],[0.4,0.9,0],[0.8,1.0,0]], "radius": 0.18, "radius_to": 0, "twist": 200},
    {"shape": "sphere", "radius": 0.2, "at": [0, 0, 0], "op": "subtract"}
  ],
  "deform": [{"op": "displace", "amount": 0.05, "scale": 3}],
  "shading": "smooth",
  "size": 1
}
```

## Parts

Each part is placed with `at`, `rotate` (degrees) and `scale` (a number or [x, y, z]) and joins the parts before it
with `op`: `union` (default), `subtract` or `intersect` (CSG). Plain unions are kept as overlapping parts (cheaper,
every UV kept) unless the first part has `weld: true`.

| shape | fields |
|---|---|
| `sphere`, `rock` | `radius`, `segments`, `rings` (rock: a low sphere, meant for displace or flat shading) |
| `box` | `size`, `subdivide` (cuts per side, for deforms) |
| `cylinder`, `cone` | `radius`, `radius_top`, `height`, `segments`, `rings` |
| `torus` | `radius`, `thickness`, `segments`, `sides` |
| `capsule` | `radius`, `height`, `segments`, `rings` |
| `lathe` | `profile` [[radius, y], ...] turned around Y, `segments`, `closed` (caps) |
| `sweep` | `spine` [[x, y, z], ...] (rounded `smooth` times), `radius` to `radius_to` along `radius_curve`, `sides` or a `section` outline, `twist` degrees |
| `extrude` | `outline` [[x, y], ...], `depth`, `scale_back` (below 1: a bevelled blade) |

Every part also takes `color` (`"#rrggbb"`, spec 95a): the part's own colour, kept as vertex colours in the `.glb`
(parts without one are white). A mesh layer shows them with `material: {"tint": {"vertex": 1, "amount": 1}}`, so a
chest has wooden boards and gold bands instead of the palette's one ramp. Parts joined by `subtract` or `intersect` lose
their colours (the boolean bakes a new surface).

## Deform, fracture, finish

`deform` steps run in order on the whole: `displace` (`amount`, `scale`, `seed`, `octaves`, `ridged`, `cells`),
`twist` (`deg` over the height), `taper` (`amount`), `bend` (`deg` around Z), `scale` (`by`).

`fracture` (`pieces` 2 to 24, `seed`, `spread`) cuts the mesh into Voronoi cells (convex cells cut by the bisector
planes of seeds inside the mesh, each intersected with the mesh by CSG). Each piece is one node of the `.glb`.

`shading`: `smooth` (normals shared across edges under 50 degrees) or `flat` (faceted). `size`: the largest side in
metres; `origin`: `center` or `bottom`.

Limits: 12 parts, 64 points per list, 96 segments, 8 deform steps, 24 pieces, 40 000 triangles. The engine refuses
anything over them with the reason; the zod schema (`meshRecipe` in `app/shared/src/made.ts`) refuses first.

## Using it

- Mesh layer: `"glb": "asset:<id>"`. The file is used in its own units and axes, every node merged into one mesh.
- Debris layer: `"glb": "asset:<id>"`. Chunk i takes piece i of the file in turn (at most 8 pieces, one draw each),
  each sized to 1 at its largest side times the layer's `size`. Without `glb` the built-in shapes draw as before.

The answer has a preview from four sides (three-quarter, front, side, top), the triangle count, pieces and size.
Headless renders read project meshes from `FX_MESH_DIR` (or `FX_TEX_DIR`) as `asset_<id>.glb`; the web player gets
them with `fxPlayer.addMesh(name, bytes)`.

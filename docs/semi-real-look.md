# The semi-real look (spec 92b)

The realistic style now aims at a dense, gritty, lit look for a dark isometric action RPG: simulated smoke and fire
that the scene's lights actually light, ground marks that cool and crumble, and real chunks of stone, ice, bone and
metal that tumble, bounce and kick up dust where they land. Every feature is opt-in (new layer fields, off by default),
so the 115 stylized-mobile effects stay pixel-identical. The 24 realistic exemplars are rebuilt on it and judged on the
high isometric camera first, the side view second.

Strips: the high isometric view (pitch 55°, from the front left) and the side view at the impact, +0.3 s and +0.8 s,
next to the reference clip (`bench/reference/spin-strike.mp4`, a generated clip that is not in the repository):

## 1. Lit simulated flipbooks

`pipeline/fxpipe/sim3d.py` simulates on a 3D grid and renders an 8 x 8 sheet at 2048 px (256 px a frame) with its
companions:

| File | What |
|---|---|
| `<name>.png` | the sheet as before (grey value + alpha, mapped onto the palette) |
| `<name>_mv.png` | motion vectors: where each pixel moves to in the next frame, for smooth blending at any speed |
| `<name>_6a.png` | six-way light, first half: RGB = light from the right, from above, from the camera's side; A = the sheet's own glow (fire, plasma, magic) |
| `<name>_6b.png` | six-way light, second half: RGB = light from the left, from below, from behind; A = coverage |

The six-way sheets hold how much light reaches each pixel from each of six directions through the smoke's own
thickness, so a thick puff lit from behind shows only its thin edges and a puff lit from the camera's side is bright on
its front. New in the simulation: a fine detail pass (`detail`, noise carried along with the flow and rendered at
`upres` x the grid), looping sheets (`loop`, the end blends into the start), a top view for marks seen from above
(`dust_ring`), rings (`ring`), spray (`ichor_burst`), and pulled, orbiting plasma (`pull`, `arms`, `climb`).

The library set of 12 (`effects/library/library.json`, tags `simulated`, `lit`): `lib_lit_fire_burst`,
`lib_lit_fire_loop`, `lib_lit_smoke_puff`, `lib_lit_smoke_column`, `lib_lit_dust_burst`, `lib_lit_dust_ring`,
`lib_lit_explosion`, `lib_lit_ichor_burst`, `lib_lit_poison_gas`, `lib_lit_ice_mist`, `lib_lit_plasma`,
`lib_lit_magic_swirl`. Rebuild one with `python3 -m fxpipe library --only lib_lit_<name>` (about ten minutes each).

### Smoke layer fields

| Field | What |
|---|---|
| `six_way` | 0..1: lights each puff from the six-way sheets, so the key light and the effect's `light` layers light it from their real direction (0 = as before) |
| `six_gain` | scales that light |
| `sheet_glow` | > 0: the sheet's fire glows by itself (6a's alpha), coloured from the palette between `glow_lo` and `glow_hi`; 1.3 to 1.8 keeps a fire's core orange, not white |
| `loop_cycles` | > 0: plays a looping sheet that many times over a puff's life, every puff from its own phase |
| `motion` | 1: blends frames along the motion vectors (as for the older simulated sheets) |
| `upright` | for the sheets that stand on the floor (`fire_loop`, `smoke_column`, `dust_burst`, `poison_gas`, `ice_mist`): cards stay upright (a slight tilt, no spin) with the bottom of the frame on the puff's point, so the simulation's flat base stays on the ground |
| `fire` | 0..1 (spec 96a): the sheet reads as burning fire, not lit dust: the glow is pushed up and the lit albedo darkened where the sheet glows, so the flames stay orange and the smoke round them dark. 1 for `fire_loop` pools, 0.4 to 1 for `fire_burst` |
| `emit` `disc`, `line` | (spec 96a) `disc` spreads the puffs evenly over a disc of `radius` (a pool of flames on the ground); `line` spreads them from `offset` to `offset + line` with `radius` to the sides, born in order over `emit_time` (fire running along a fissure) |

Without the companion sheets every field stays off, so a graph that names them on another texture draws as before.

## 2. Lit ground decals

`ground_mark` has five lit marks, drawn with `fx/fx_decal.gdshader` from a packed texture made by
`pipeline/fxpipe/decals.py` (R = shade on the palette, G = distance to a glowing seam, B = height, A = coverage):

| `mark` | What |
|---|---|
| `molten` | a shattered crater whose cracks glow and cool, the glow retreating into the deepest seams |
| `burn` | a scorch with glowing embers |
| `frost_pool` | a glossy sheet of ice with glinting cracks and frost feathers |
| `poison_pool` | a glowing pool of poison with bubbles, its surface wobbling |
| `blood_pool` | a glossy splatter with drops and streaks (no glow) |
| `char` | a charred scorch: near-black soot with ember specks that cool to black (spec 97b) |

They take the scene's lights with normals from their height, shifted a little with the view (`parallax`, cheap: one
step). Fields: `erode` (the last share of its life the mark is eaten away through noise instead of fading), `seam_end`
(how far the glowing seams shrink as it cools over `cool_time`), `relief`, `parallax`, `wet` (-1 rough .. 1 glossy over
the kind's own). The older marks (`scorch`, `frost`, `crack`, `rune`) are unchanged. Library: `lib_decal_*`.

Charred marks (spec 97b). A fire mark drawn from the palette cools to a pale or orange disc on the dark semi-real
ground. `charred` (0..1) on any lit mark turns its surface to near-black soot whatever the palette, more so as it cools,
keeping a little of its shade so the cracks and relief still read; `embers` (0..1) scatters round ember specks over it
that glow in the palette's hot colours, flicker, shrink and cool to black over `cool_time`. The `char` kind is the burn
texture with `charred` 1 and `embers` 0.45. Both are -1 by default (the kind's own, 0 on every other kind), and a mark
without them leaves the shader as it was.

### A dark distortion core (spec 97b)

`distort` rings and heat patches take a core: `dark` (0..1) darkens the middle out to `core` of the ring's radius (of
the patch for heat), `core_bend` pulls the picture inside it in towards the centre like a lens, and `core_rim` draws a
thin edge in the palette at `color_at`. The core is drawn over the floor and the characters (no depth test), so a
camera-facing core half sunk into the ground still reads from the high iso camera. A pull into darkness (a gravity
well, a void) reads on a dark ground with it, where a dark sprite does not. `dark` 0 (the default) draws as before.

### A pillar from above (spec 97b)

From the iso camera a fire column's open cylinders read as a ring of flames. The `fire_column` recipe adds what reads
from above: a white-hot core disc on the ground under the column (a ground sprite, `glow`, ramp 0.75 to 1) and thick
streaks rising inside it (`spark_field`, size 0.03, stretch 14), and its burn mark chars as it cools.

## 3. Lit debris

`debris` with `chunk` set to `rock`, `ice`, `bone` or `metal` draws faceted chunk meshes (`fx/fx_lit_chunks.gd`: four
variants per kind, made once from a fixed seed) with a lit material (`fx/fx_lit_chunk.gdshader`: detail in the chunk's own
space so it keeps its pattern while it tumbles, a little tone per chunk, a rim on ice). `heat` > 0 makes the veins glow
from the palette's hot end and cool to stone over `heat_time` s. The four variants are one mesh drawn in one call per
layer, each chunk showing its own. With `glb` set (a mesh from `make_mesh` or the library), the file's pieces take the
lit chunk material instead of the variants. Chunks tumble, fall and bounce as before; their landings
are `hit` events, so dust where they land is one more layer:

```json
{"type": "debris", "id": "chunks", "chunk": "rock", "heat": 2.5, "heat_time": 1.0, "count": 12, "bounce": 0.3},
{"type": "smoke", "texture": "lib_lit_dust_burst", "six_way": 1, "motion": 1, "spawn_from": "chunks",
 "spawn_on": "hit", "spawn_max": 5, "count": 1, "size_from": 0.35, "size_to": 0.7, "puff_life": 1.0}
```

## 4. The realistic exemplars

`engine/tools/rebuild_realistic.py` rebuilds the 24 exemplars from their versions before this package, so it can run
again: the older simulated sheets become the lit set with `six_way` (fire with `sheet_glow`), the ground marks become lit
decals, the 3D debris becomes lit chunks, and each exemplar gets its own additions (a table in the script). It writes
the cards' layer budget and a "Semi-real look" paragraph too.

Stage shots have a new `iso` view (`tools/stage_shots.gd`): the high isometric game camera, pitch 55°, from the front
left, framing the target (or the middle of the two figures when they stand close, or the origin for an effect of a
place).

## Performance

Web frame times of the 24 realistic exemplars against main, in the web player (Compatibility renderer, headless
Chromium, software rendering): the median is within 2 % of main (555 ms against 544 ms a frame on the software
rasterizer); the heaviest new looks (spin strike, projectile, poison cloud) cost up to about 1.5x, the place effects
(campfire, torch) and the auras are cheaper than before. The table.

What keeps the lit look cheap: the six-way sheets are read once per pixel for both halves with one motion lookup;
fully six-way lit puffs skip the slope normal (four flipbook reads); looping sheets play without motion blending;
chunks are one MultiMesh per layer (the four variants in one mesh); a lit decal is one plane with a one-step parallax.
The 12 lit sheets add about 40 MB to the web export (2048 px sheets plus three half-size companions each).

## Tests

- `pipeline/tests/test_semireal.py`: six-way sheets light the side that faces the light, fire glows from the sheet, loops
  end where they start, the dust ring is seen from above, spray and plasma draw, the detail pass changes the picture,
  the older kinds keep their parameters, every decal is packed, library entries build their companions, and the bundled
  set is in `engine/tex`.
- `engine/tools/test_semireal.gd` (`xvfb-run -a godot --rendering-driver opengl3 --path engine -s
  tools/test_semireal.gd`): chunk meshes face out, lit debris draws four variants and cools, chunks land with hit events,
  lit decals lie flat, cool and erode, six-way sheets reach the smoke material only when asked, and the 24 exemplars
  build and play.

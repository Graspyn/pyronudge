# The stylized look: toon puffs, toon chunks and bouncy timing

The stylized pack aims at the look of a polished mobile strategy game: chunky, round shapes with real volume, two or
three hard tones from a soft warm key light, a dark outline, and timing that pops, overshoots, squashes and settles.
Flat cards with soft gradients cannot carry that look, so this package adds three engine parts and rebuilds the 24
stylized exemplars with them (spec 92c):

- a `puff` layer: round, lumpy toon smoke balls with hard tone steps and an outline (fire balls, dust rings, poison
  clouds, magic bursts, chimney smoke);
- toon debris: the `debris` layer with `toon` on draws chunky faceted meshes (rock, wood, star, coin, crystal) in hard
  tones with an outline, and each chunk pops in and squashes when it lands;
- a bouncy envelope on every layer: named easings (back, elastic, bounce, pop) and squash and stretch on spawn and at
  the effect's impact, for any layer that has scale.

Everything is opt-in. A graph that does not use the new fields plays exactly as before: the 115 stylized regression
samples stay pixel-identical (`check_graph.gd` 115 effects, 0 differ; stored 118, 0 differ; 345 of 345 stage shots
byte-identical with main).

Rows: before (game view, three-quarter view), after (game view, three-quarter view). Columns run from just before the
impact to 0.85 s after it. More pairs: area fire, pickup,
poison cloud, landing,
campfire.

## The `puff` layer

`engine/fx/layers/fx_puff.gd`, shaders `fx_puff.gdshader` (body), `fx_puff_line.gdshader` (outline) and the shared
`fx_puff.gdshaderinc`. One MultiMesh of low-poly spheres for the bodies and one inverted-hull pass for the outline: two
draw calls for the whole layer, whatever the count. The vertex shader pushes the surface out along a scrolling noise
(`lumps`, `boil`), so the balls read as soft, lumpy smoke and not as marbles.

| Field | What it does |
| --- | --- |
| `count`, `offset`, `spread`, `flatten`, `core_first` | the cluster: `count` puffs within `spread` m of `offset`, squashed vertically by `flatten`; the first puff is the biggest and sits in the middle |
| `ring` | > 0: the puffs sit evenly on a ring of this radius on the ground and roll outwards (dust rings of landings and slams) |
| `outward`, `rise`, `drift`, `travel_ease` | how far each puff travels out and up over its life, a shared wind, and how hard the travel stops (> 1 = fast start) |
| `size`, `size_jitter`, `grow` | diameter at full size, variation, and size at the end of its life (x size) |
| `stagger`, `puff_life` | births spread over `stagger` s; with `puff_life` > 0 each puff lives that long (a steady stream of smoke) |
| `puff_pop`, `puff_overshoot`, `puff_squash` | each puff pops to full size in `puff_pop` s past its size by `puff_overshoot`, stretched along its way at birth, then squashes and settles |
| `shrink`, `dissolve` | share of the end of its life in which a puff shrinks to nothing, or is eaten by holes |
| `heat`, `heat_time`, `flash` | start at the palette's hot end and cool to the puff tones in `heat_time` s (fire balls); a white pop flash at birth |
| `light`, `mid`, `shadow` | the three tones; alpha 0 takes them from the palette ramp at `ramp_hi`, the middle and `ramp_lo` (element puffs leave them, dust and smoke set them) |
| `tones`, `shade`, `rim`, `gloss`, `key_dir` | 2 or 3 hard steps, how much lies in shadow, a bright rim on the shadow side, a small hard highlight, the key light |
| `lumps`, `boil`, `segments` | surface bumps (share of the size), how fast they roll upwards, sphere detail |
| `outline_width`, `outline_dark` | outline in m (0 = none), colour = shadow tone x `outline_dark` |

Puffs have `death` events, so other layers can spawn where each puff ends (`spawn_from`, `spawn_on: death`).
The sound pass gives a layer of big enough puffs (`size` x sqrt(`count`) >= 0.8) a soft poof.

## Toon debris

`engine/fx/layers/fx_debris.gd` with `toon: true`, meshes in `engine/fx/fx_chunks.gd`, shaders `fx_chunk.gdshader` and
`fx_chunk_line.gdshader`. The shapes are built once and cached: a faceted rock (a jittered icosahedron with flat
normals, so each facet takes one tone), a splintered plank (`wood`), a puffy five-pointed `star`, a thick `coin` and a
`crystal`. The outline pushes the hull out radially, so the flat facets leave no gaps at the corners.

| Field | What it does |
| --- | --- |
| `toon` | switches the chunk mesh and the toon material on (without it, debris draws lit exactly as before) |
| `shape` | rock, crystal, coin, wood, star (wood and star are new; without `toon` they draw lit) |
| `tint`, `color_jitter` | the chunk colour (alpha 0 = from the palette at `color_at`) and how much each chunk varies |
| `shine` | a hard highlight (coins, gems, ice) |
| `outline_width` | m; 0 = no outline |
| `spawn_pop` | s to pop to full size with an overshoot |
| `land_squash` | a chunk squashes flat when it lands, by how hard it hit, and springs back |

## The bouncy envelope (every layer)

`engine/fx/fx_bounce.gd`, fields on the base layer (`engine/fx/layers/fx_layer.gd`). When any of them is set the
instance puts the layer's node in a pivot node and scales the pivot every frame; the layer itself is not changed, so
the envelope works for sprites, meshes, rings, trails, beams and every other layer kind.

| Field | What it does |
| --- | --- |
| `pop_in`, `pop_from`, `pop_ease`, `pop_amount` | grows from `pop_from` to full size in `pop_in` s with `pop_ease`, overshooting by `pop_amount` |
| `pop_out` | a small swell, then shrinks to nothing over the last `pop_out` s of its life |
| `squash`, `squash_axis`, `squash_speed` | squash and stretch on spawn: starts `squash` stretched along the axis, squashes, settles in about 0.4 s / speed |
| `squash_impact` | a squash, then a stretch, at the effect's `impact` |
| `pop_pivot` | the point (layer space) the layer scales round: the base of a dome, the hand that holds an orb |

Squash and stretch keep the volume: `s` along the axis, 1 / sqrt(s) across it.

Easings (`pop_ease`, and the third entry of a material key, `[k, value, "back", 0.4]`): `linear`, `out`, `in`,
`in_out`, `back` (one overshoot), `elastic` (a few shrinking swings), `bounce` (drops onto the end and bounces twice),
`pop` (fast and big). Every easing runs from 0 to 1. Numeric eases on material keys work as before.

## The rebuilt exemplars

All 24 stylized exemplars (`effects/exemplars/stylized/`) were rebuilt. Each card ends with a **Volume and bounce**
note that says what the new parts do in that effect, and the layer budget is updated. The rules the rebuild follows,
which the agent's playbook now carries too:

- Smoke, dust, fire balls and clouds are puffs, not flat cards: a fire ball is hot puffs that pop in white-yellow and
  cool to orange in under 0.2 s, then a few dark smoke puffs rise out of it.
- Landings and slams get a ring of dust puffs that rolls out along the ground.
- Thrown rocks, planks, stars and coins are toon chunks that pop in, bounce and squash where they land.
- Impact stars, shock rings, shields, auras and charge orbs pop past their size, then settle; things struck or released
  squash and stretch round a sensible pivot.
- The mobile budget holds: 18 layers or fewer per exemplar, and the perf meter (`measure_perf`) is the real budget (checked by `engine/tools/test_bounce.gd`).

## Cost

Web player (`engine/tools/test_web_realistic.cjs`, 1280 x 720, headless Chromium with ANGLE on OpenGL, software
renderer in the container), mean frame time over the 24 stylized exemplars:

| | Before | After |
| --- | --- | --- |
| mean frame time | 101.1 ms | 103.2 ms (+2 %) |
| slowest effect | 126.0 ms (light hit) | 126.3 ms (lightning strike) |
| layers, mean / max | 11.5 / 14 | 11.8 / 14 |
| console errors | 0 | 0 |

The renderer here is a CPU rasteriser (llvmpipe), so the absolute numbers say nothing about a phone; the comparison
does. Run to run the same effect moves by up to 10 ms, so only the mean is worth reading: the new look costs about 2 %.
A puff layer is two draw calls whatever its count, toon debris stays one MultiMesh plus its outline pass, and the
envelope is one transform per layer per frame.

The perf meter (`engine/tools/measure_perf.gd`, budgets in `docs/perf-budgets.md`) counts a toon puff or toon chunk
pixel at 2.0 and 1.8 times the plain sprite shader (a toon body plus its outline pass). All 24 rebuilt exemplars are
`ok` or `warn` against the stylized budget: 19 `ok`, 5 `warn`. The warnings are script time (which only ever warns,
and depends on the machine), one light hit at 12 of 11 draw calls, and the spin strike at the edge of its overdraw
(2.75 of 2.5, where it was before the rebuild). The dash, which was over on draw calls before (13 of 11), is now
within them.

## Checks

- `godot --headless --path engine -s tools/test_bounce.gd`: easings, volume of squash, named key eases, the pivot
  envelope (no pivot without it, overshoot, the pivot point stays put, squash then stretch at the impact), puffs (one
  MultiMesh, outline pass, pop, shrink, death events, rings), chunk meshes, toon debris (colour, pop in, landing squash),
  lit debris unchanged, and every stylized exemplar within budget and using the new look.
- `check_graph.gd`: the 115 regression samples and 118 stored effects unchanged.
- The layer schema (`effects/schema/layers.json`) carries the new kinds and fields, and the app accepts colour fields
  and named eases on material keys.

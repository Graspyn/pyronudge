# Any shape, any motion

Spec 91. Effects like "wiggling 3D tentacles that grab the enemy" should always be buildable, from general building
blocks that the AI combines, instead of one special layer per idea. This page describes the blocks. It grows with the
three steps of the spec:

1. **Curves and shape builders**: animated curves as a shared block, the `sweep` layer (a profile swept
   along curves: tubes, blades, lathes, extrusions) and the `instances` layer (a mesh repeated along curves). The
   `tendril` layer now runs on the shared code. `trail`, `beam` and `spark_field` can follow a curve.
2. **Deformers, blobs and stage motions**: a stack of shape changes on any mesh, sweep or instances layer (bend,
   twist, taper, wave, noise, squash, inflate, melt, shatter, follow a curve), the `blobs` layer (metaballs that merge
   and split), and a list of `motions` on each stage character (knockback, lift, spin, slam, freeze, scale, sink, drag
   along a curve, shake) on top of `pull`.
3. **The AI side**: a capability catalogue generated from the schema that `plan_parts` maps briefs onto, shape
   recipes in the playbook (the same for the in-app agent and MCP), and a stress set of 12 hard briefs
   (docs/stress).

Everything is off unless a graph uses it: the 115 stylized-mobile effects stay pixel-identical (`check_graph.gd` 115
effects, 0 differ; stored 118, 0 differ; 345 stage shots at 0.1 s, the impact and 0.6 s, 1280 x 720, against the
base: 0 differ). The tendril sample renders byte-identical before and after the tendril moved onto the shared code.

Rows: game camera, three-quarter, side, top. Columns: 0.6 s, 1.2 s and 2.4 s of
`step1_demo.fx.json`: five tentacles (a `strand` curve on a ring round the
target, grown with `push`, coiled with `wrap`), a star-profiled helix of light round the caster, spikes that fly
together onto an orbit and burst apart (`instances` with `assemble` and `disperse`), and a twisting funnel (a `sweep`
along a straight line, its radius from `width_keys`: a lathe).

## Curves

`engine/fx/fx_curves.gd`. A curve is a Dictionary in a layer's `curves` list (sweep, instances) or its `curve`
(trail, beam) or `emit_curve` (spark_field):

    {"source": "helix", "from": "target:ground", "to": "target:head", "radius": 0.4, "turns": 2.5,
     "count": 2, "keys": {"radius": [[0, 0.8], [0.6, 0.35]]},
     "mods": [{"type": "grow", "in": 0.3}, {"type": "wiggle", "amount": 0.08, "freq": 3}]}

A curve has a parameter u from 0 (its root) to 1 (its tip). `source` makes the shape, `mods` change it in order, `keys`
animate any number of the source over the layer's life (k = 0 at the layer's start, 1 at its end, as the material
stack's keys: `[[k, value], ...]` or `[[k, value, ease]]`); a mod carries its own `keys`. Everything is evaluated every
frame, so a curve on anchors follows the characters (also when a stage motion moves them).

**Points.** `from`, `to`, `center`, `root` and the entries of `points` are a point in the layer's frame (`[x, y, z]`,
metres), an anchor name (`"target:chest"`, `"hand_r"`) or `{"anchor": "target:chest", "offset": [0, 0.2, 0]}`.

### Sources

| Source | Shape | Main fields |
| --- | --- | --- |
| `line` | a straight line | `from`, `to` |
| `points` | a smooth curve (centripetal Catmull-Rom) through control points, or straight segments | `points`, `frames` (keyed control points `[[k, [p0, p1, ...]], ...]`: a shape that changes, a hand that closes), `closed`, `smooth` |
| `path` | from one point to another with a bend | `from`, `to`, `arc` (up), `sag` (down: a hanging chain), `side`, `bulge`, `s_curve` |
| `helix` | a coil round an axis | `from`, `to` (the axis, anchors follow the body), `radius`, `radius_to` (a cone), `turns`, `phase`, `spin` (turns per second) |
| `orbit` | a circle or arc | `center`, `radius`, `tilt`, `arc` (degrees drawn), `phase`, `spin` (degrees per second), `rise` |
| `spiral` | a flat or rising spiral | `center`, `radius_from`, `radius_to`, `height_from`, `height_to`, `turns`, `spin` |
| `wander` | a noisy line | `from`, `dir`, `length`, `amount`, `scale`, `speed` |
| `chain` | springs (verlet), simulated at 120 steps per second: secondary motion, a whip | `from` (pinned, follows its anchor), `to` (a pinned end or `none`), `length`, `links`, `gravity`, `drag`, `stiffness` (0 a rope), `dir`, `kicks` (`[[seconds, [x, y, z]], ...]`: velocity thrown into the free end) |
| `strand` | the tendril's spine: rising from the ground, leaning in, curling, waving | `root`, `inward`, `length`, `lean`, `curl`, `wiggle`, `wiggle_freq`, `wiggle_speed`, `wiggle_root` |
| `join` | curves one after the other, each moved to start where the one before ends | `parts` (curves; a part may carry its own shape mods) |

The chain keeps its state on the layer's node and simulates again from the layer's start when time goes back, so a
scrubbed time always gives the same shape.

### Mods

| Mod | What it does | Main fields |
| --- | --- | --- |
| `grow` | shows the curve from its root (or `tip`, or the `middle`) over time. `style: push` slides the whole shape out of its root instead (a tentacle out of the ground) | `in`, `start`, `ease`, `from`, `stagger` (seconds of seeded delay per copy), `style` |
| `retract` | takes it back at the end | `out`, `to`, `ease` |
| `travel` | a body of `body` share moving along the curve from its root to its tip (a serpent along a path); widths run along the body | `body`, `start`, `in`, `ease` |
| `wiggle` | waves running from root to tip | `amount`, `freq`, `speed`, `root`, `axis` |
| `noise` | smooth 3D noise | `amount`, `scale`, `speed`, `root` |
| `seek` | the tip reaches for a point (1 = arrives), the root stays | `to`, `amount`, `start`, `in`, `power` |
| `wrap` | the tip part coils round an axis between two points (the tendril's coil, any curve) | `from`, `to`, `radius`, `turns`, `share`, `low`, `high`, `start`, `in`, `squeeze` |
| `pin` | pins the root and/or the tip to points every frame | `start`, `end`, `falloff` |
| `move` | turns, shifts and scales the curve | `offset`, `rotate`, `spin`, `scale`, `about` |
| `jitter` | new random jags `rate` times per second (lightning) | `amount`, `rate`, `root` |
| `lash` | a wave packet runs to the tip at each of `times` (a whip crack) | `times`, `amount`, `speed`, `width`, `decay`, `axis` |

### Copies

`count` curves from one spec. `place: ring` stands them round `place_center` at `place_radius` (each copy turned to
face the centre, as the tendril's roots), `place: line` along `place_from` -> `place_to`; `place_jitter` shifts them
(seeded). With `place: same`, helix, orbit and spiral copies spread their phase evenly. `vary` changes each copy's size
by up to that share. Every copy gets its own seeded wave phases, stagger and coil direction.

## The `sweep` layer

`engine/fx/layers/fx_sweep.gd`, using `engine/fx/fx_tube.gd` (shared with the tendril). Every frame each curve is
evaluated and a tube is built round its visible part: (segments + 1) rings of the profile, frames carried along the
curve (parallel transport), one mesh for the layer. The triangles are wound clockwise (Godot's front) with the normals
out, the fix the tendril got in #90, so lit tubes read round from every side instead of showing the inside of the far wall.

| Field | What it does |
| --- | --- |
| `curves` | curve specs (above) |
| `profile`, `sides`, `star_points`, `star_inner`, `aspect`, `custom_profile` | `circle`; `blade` (an ellipse `aspect` as thick as wide: whips, leaves, ribbons with thickness); `star` (thorny vines, crystal ropes); `square`; `ribbon` (a flat strip); `poly` (a custom polygon `[[x, y], ...]`) |
| `width`, `tip`, `taper`, `width_keys` | radius `width` at the root to `tip` at the end, `tip + (width - tip) * (1 - u) ^ taper`, times `width_keys` `[[u, factor], ...]` along the length (a lathe profile, a bulb, a head) |
| `front` | share of the length rounded off at a growing front |
| `twist`, `twist_speed` | degrees the profile turns along the length, and per second |
| `pulse`, `pulse_freq`, `pulse_speed` | bulges running from root to tip |
| `soft_root`, `soft_tip` | alpha fades at the ends (shares) |
| `face` | which way a flat profile lies (spec 95a): `curve` (the curve's own frame, as before), `up` (flat on the ground: a crack or a stream along the floor never stands up as a wall from the side), `camera` (its width across the view) |
| `caps`, `tile`, `segments` | closed ends; texture repeats along the whole curve (V); rings per curve |
| `shading` and `roughness`, `specular`, `rim`, `rim_value`, `fill`, `back_value` | `lit` (default): a solid lit by the stage, hidden below the floor, as the tendril; `unshaded`: drawn like a mesh layer (blend by `additive`) |
| `keys` | layer values over the life: `{"width": [[k, v], ...], "tip": ..., "twist": ..., "pulse": ...}` |
| `material`, `fade_in`, `fade_out` | the material stack of `docs/mesh-materials.md` (U round the profile, V along the curve) |
| `head` | a creature head on every curve's tip (below); `{}` = none |

One layer covers tentacles, vines and roots (a `strand` or `points` curve), chains and ropes of light (a `path` with
`sag`), serpents (`join` + `travel`), whips (`chain` + `lash`), horns (a `path` with a tapering width), a vortex funnel,
rings and crowns (a lathe: a `line` with `width_keys`, or an `orbit` with a `star` profile) and extruded shapes (a
`poly` profile along a short `line` with `caps`).

Events: `hit` at each tip when it has grown, `floor` at each root.

A travelling body (a curve with `travel`) thickens in with its visible length (full width once it is six widths long),
so a body that has only just set out is not a flat disc of the full radius.

### Heads

`head` puts a head on the tip of each curve, so a body moving along a path reads as a creature instead of a ribbon of
fire or water (`engine/fx/fx_heads.gd`). The head is three meshes built once in head units and placed every frame: the
skull (a broad skull with brow ridges tapering to a snout; `dragon` adds two swept-back horns and two short cheek
horns), the lower jaw on a hinge, and the eyes with two fangs. It looks along the tip's direction and stays upright (the
curve's own normal when the tip points straight up or down), takes the body's material (lit or unshaded, its ramp and
texture) and grows in with the body.

| Field | Default | What it does |
| --- | --- | --- |
| `kind` | `serpent` | `serpent` or `dragon` (with horns) |
| `size` | 0 | head length in metres; 0 = three times the body's widest radius near the tip (never under half its widest) |
| `width` | 1 | the head's width as a share of that |
| `jaw`, `jaw_keys` | 18, [] | degrees the mouth stands open, and `[[k, degrees], ...]` over the life (a bite at the lunge) |
| `eyes`, `eye_glow` | 0.97, 1.6 | palette value and brightness of the eyes and fangs, drawn additive; below 0 = no eyes |

    {"type": "sweep", ..., "head": {"kind": "dragon", "jaw": 28}, "curves": [{"source": "path", ..., "mods": [{"type": "travel", "body": 0.5}]}]}

Cost: three more draw calls per curve copy (skull, jaw, eyes); nothing when `head` is empty.

## The `instances` layer

`engine/fx/layers/fx_instances.gd`. One mesh (`shape` of the mesh layer, or a `glb`) repeated along curves, drawn as
one MultiMesh.

| Field | What it does |
| --- | --- |
| `curves`, `count` | pieces per curve copy, evenly along the whole curve; a piece shows while its place is visible (grow, retract, travel) and pops in over `appear` |
| `flow` | slides them along the curve (lengths per second): beads on a string, a stream |
| `size`, `size_keys`, `size_jitter` | size (per axis) x `[[u, factor], ...]` along the length x seeded jitter |
| `orient`, `rotate_deg`, `spin`, `roll` | `tangent` (+Y along the curve), `up`, `outward` (+Y away from the middle), `random`, `camera`; `roll` turns every other piece (chain links: 90) |
| `spread` | metres of seeded offset round the curve: a loose swarm |
| `assemble`, `assemble_start`, `assemble_stagger`, `scatter_radius`, `scatter_center`, `scatter_from` | pieces fly from a seeded ball onto their places (a swarm forming a shape) |
| `disperse_at`, `disperse_speed`, `disperse_gravity`, `disperse_spin` | pieces burst away from the middle, fall, tumble and stop on the floor |
| `shading` and the lit fields, `material`, `fade_in`, `fade_out` | as the sweep |

Events: `hit` where pieces land in their places (assemble), `floor` where dispersed pieces land.

## Curves on existing layers

- `trail.curve`: the ribbon lies along the curve's visible part (tail at the root end, head at the tip) instead of
  trailing a moving point; its `count` copies draw as more ribbons. Grow, travel and retract move it.
- `beam.curve`: the beam runs along the curve instead of the straight line (an arc, a chain of light that sags, a beam
  that snakes); `grow` still reaches along it.
- `spark_field.emit_curve` with `emit: path`: particles start along the curve (all its copies) as it is at the layer's
  start.
- `lightning2.curves` (mode `path`): the bolts ride the curves instead of running from `from` to `to`. Every frame each
  curve is evaluated (12 spans) and jagged by midpoint displacement along it, `count` bolts per curve with `branches`
  side bolts each, the jags drawn anew every `flicker` seconds. The curve's mods move it, so a whip that lashes
  (`lash`), a coil or a rope that sags reads as electricity, not as a glowing tube.

## A layer in another palette's colours

A material's gradient may name a palette instead of a texture: `"material": {"gradient": {"tex": "palette:flesh"}}`
colours that layer with the `flesh` palette's ramp whatever the effect's palette (its ramp_lo and ramp_hi still pick
the range). The `flesh` palette (dark wine, crimson, wet pink) is new for tentacles, and the tendril layer's default
skin uses it now; `palette:anime_earth` gives roots bark, `palette:sunburst` pink and gold petals in a nature effect.

## The tendril on the shared code

`fx_tendril.gd` keeps its fields. Its spine is `Curves.strand_spine` (the `strand` source, with the tendril's seek), its
coil is `Curves.wrap_helix` (the `wrap` mod) and its tube is `Tube.write`. `test_curves.gd` checks the spine value for
value against the tendril's, and the tentacle maelstrom sample renders byte-identical at 1, 2 and 3 s.

Step 2, rows as above, columns 0.6 s, 1.4 s, 2.2 s and 2.8 s of
`step2_demo.fx.json`: the target is lifted, leans back limp, turns and
freezes inside a ball of goo (`blobs`, `cluster` on `target:hips`), drops and shakes as the goo splashes out
(`erupt`); a cylinder with a `curve` deformer coils round it with `inflate` bulges running along it, and a tapered,
twisted pillar bends towards it and shatters.

## Deformers

`engine/fx/fx_deform.gd` and `fx_deform.gdshaderinc`. A mesh, sweep or instances layer takes a `deform` list of up to
6 entries, applied in order in the vertex shader, so they cost next to nothing and run in the web player:

    "deform": [{"type": "bend", "amount": 60, "dir": [1, 0, 0], "keys": {"amount": [[0, 0], [1, 120]]}},
               {"type": "curve", "curve": {"source": "helix", "from": "ground", "to": "head", "turns": 2.5}}]

Every entry takes `axis` (x, y or z), `from` and `to` (the range along the axis in the shown shape's units; by default
the mesh's bounds) and `keys` that animate any number over the layer's life.

| type | what it does | its fields |
|---|---|---|
| bend | bends the range by `amount` degrees towards `dir` | amount, dir |
| twist | turns the cross-section `amount` degrees over the range, plus `speed` degrees a second | amount, speed |
| taper | scales the cross-section to `amount` at the range end | amount |
| wave | `amount` sideways along `dir`, `freq` waves over the range, running at `speed` | amount, freq, speed, dir, root |
| noise | `amount` along the normal, `freq` bumps per unit, changing at `speed` | amount, freq, speed, root |
| squash | stretches along the axis by `amount`, the width keeps the volume | amount |
| inflate | pushes out along the normal; with `freq` as bulges running along the axis | amount, freq, speed |
| melt | 0 solid to 1 a puddle: slumps to the range start in uneven drips, spreading at the bottom | amount, freq, spread |
| shatter | at `at` of the life the mesh breaks into `cells` pieces that fly from `origin`, fall, tumble and rest | at, cells, force, gravity, spin, origin, vanish |
| curve | lays the mesh's axis along a curve (any curve spec): a cylinder becomes a coil round the target | curve, points |

Deformers work on the mesh times the layer's size (`def_scale`), so a bend of a 2 m pillar bends 2 m, not the unit
mesh. Only the `_def` variants of the material shaders (`fx_mat_*_def.gdshader`, `#define FX_DEFORM`) include the
code, so layers without deformers compile and draw exactly as before. Shatter fractures the mesh once on the CPU
(`Deform.fracture`, Voronoi cells) and writes each vertex's cell centre into `CUSTOM0`; it works on `.glb` meshes too.

## The `blobs` layer

`engine/fx/layers/fx_blobs.gd` and `fx_blobs.gdshader`: up to 16 spheres that melt together as one smooth surface
(goo, water bulges, lava, flesh). The shader marches rays through a box round them, writes its own depth (characters
hide it and are hidden by it) and is lit by the stage, so it looks solid from every side and runs in the web player.

- `mode`: `erupt` (thrown up in a cone of `cone_deg` at `speed`, falling with `gravity`, squashed on the floor),
  `orbit` (circling at `spread`), `rise` (rising from the floor), `cluster` (a wobbling clump) or `curve` (spread along
  `curves`, sliding by `flow_along`).
- `gather` keys pull every blob back to the centre (1 = one ball, `gather_grow` larger): goo that erupts, lands and
  draws back into a ball.
- Surface: `merge` (metres over which blobs melt together), `bumps` and `bump_scale`, `clarity` for water and jelly,
  `rim`, `fill`, `shading` lit or unshaded. Colours come from the palette ramp (`ramp_lo` underside, `ramp_hi` top).
- `floor` events where erupted blobs land, for splashes with `spawn_from`.

## Stage motions

`engine/fx/fx_motions.gd`. Each stage slot takes a `motions` list next to `pull`. They run in order on top of where the
slot stands, so they add up (lifted, then spun, then slammed). Times are effect seconds; each motion eases from nothing
at `start` to all of it at `end` and stays, or goes back over `back` seconds. Anchors read the moved slot, so every
layer on the character (coils, auras, blobs) follows it.

    "stage": {"target": {"motions": [
      {"type": "knockback", "start": 0.5, "end": 1.2, "distance": 2.5, "height": 0.6, "tumble": 70},
      {"type": "freeze", "start": 1.2, "end": 3.0},
      {"type": "shake", "start": 1.2, "end": 1.6, "amount": 0.05}]}}

| type | what it does | its fields |
|---|---|---|
| knockback | thrown away from the other character (or `from`) on an arc, tumbling | distance, height, from, tumble |
| lift | levitates, then hovers with a bob; `tilt` leans it back, limp | height, bob, bob_speed, tilt |
| spin | turns about up, forward (a cartwheel) or side (a flip) through the hips | deg, axis, pivot |
| slam | yanked up and slammed down into the floor | height, top, tumble |
| freeze | the animation stops, or slows to `rate` | rate |
| scale | shrinks, grows or stretches about the feet | to (a number or [x, y, z]) |
| sink | sinks into the floor, swaying | depth, wobble |
| drag | dragged along a curve, turning to face along it | curve, relative, face |
| shake | trembles in place | amount, freq |

Extra targets (`extras`) move like the target, from where they stand. `effects/schema/stage.json` lists the types and
fields (`motions`), written by `tools/dump_stage.gd`.

## The AI side

- **Capability catalogue** (`app/api/src/agent/catalogue.ts`): every building block, generated from
  `effects/schema/layers.json` and `stage.json`: layer types with their own parameters and a line on what each makes,
  curve sources and mods, deformers and stage motions with the schema's docs. `catalogueText()` is its compact form.
- **plan_parts** (`parts.ts`) maps each part of a brief to capabilities that now name their `blocks` and a `recipe`.
  Tentacles, wrapping, pull, moving the character, goo, chains, serpents, swarms that form shapes, shattering, whips,
  funnels and growing along a body are `direct`; swallowing, changing the character and physical simulation are
  `approximate` with what they lack; only text is `none`. A part no capability names makes the plan complex and
  brings the whole catalogue, with the instruction to compose it from blocks before calling it not done.
- **Shape recipes** (`shape-recipes.ts`): tentacles grabbing a target, vines growing up a body, a chain binding, a
  serpent of fire circling then lunging, a swarm forming a shape, a goo eruption, a shattering shell and a vortex
  funnel lifting the target, each a small fragment (layers plus stage motions), rendered and checked from four sides.
  They are the playbook section "Any shape, any motion", written once for both readers, so the in-app agent and MCP
  (and the generated skill) say the same. Tests parse every recipe against the schema and check that every block a
  capability or recipe names is in the catalogue.
- **Stress set** (`bench/stress`, `npm run stress`): twelve hard briefs built by this path, rendered from four views
  with the timing critic into docs/stress, each with an honest pass, weak or fail note; the weak
  parts are the backlog. First run: 5 pass (tentacles dragging under, shard hand, goo ball, vortex lift, ice shell),
  7 weak, 0 fail. Every motion in the set works; what is weak is how some bodies read: serpents and dragons have no
  head, the lightning whip reads as a rope, the black hole's core does not show on a dark stage, roots and vines are
  too clean. `npm run stress -- --notes` writes the README again after a verdict changes, without rendering.

## App and schema

`tools/dump_schema.gd` writes the curve sources, mods and copy fields with defaults and a line on what each does into
`effects/schema/layers.json` (`curves`), and the deformer types and fields (`deformers`). `app/shared/src/fxgraph.ts`
reads them: `CURVE_SPEC`, and `curveProblems()` names unknown sources, mods or fields and values of the wrong type in a
layer's `curves`, `curve` or `emit_curve`; `DEFORM_SPEC` and `deformProblems()` do the same for a `deform` list.
`MOTION_SPEC` and `motionProblems()` read the motions from `stage.json` and check a slot's `motions`; `set_stage`
takes `motions` like `pull` (null removes them), and `resolveStage` and `resolveGraph` carry them as given.

## Web player

The sweep and instances layers are plain meshes and a MultiMesh with the existing material shaders, so they run in the
web player (Compatibility renderer). The browser test (`tools/test_web.js`) played the demo graphs with no console
errors; it now also records `processMs`, the engine's script time per frame (`window.fxPlayer.processMs`). All twelve
stress effects and the eight recipes load and play in the web player with no console errors; their frame times are in
docs/stress (`bench/stress/web.json`).

## Tests

    cd engine
    godot --headless --path . -s tools/test_curves.gd       # 45 checks: sources, mods, copies, tubes, round trip
    godot --headless --path . -s tools/test_tendrils.gd     # the tendril on the shared code
    godot --headless --path . -s tools/test_shapes_motion.gd  # deformers, fracture, blobs, motions, stage, round trip
    godot --headless --path . -s tools/check_graph.gd       # 115 / 0 and 118 / 0

# Tendrils, water and pull

Three engine parts for effects that grab, drown and drag: a `tendril` layer (real 3D tubes on animated spines that can
coil round a character), a `water` layer (a lit pool that swells, turns and draws down into a whirlpool) and a stage
motion, `pull`, that moves a character while the effect plays. The sample
`effects/samples/realistic/realistic__tentacle_maelstrom__abyss.fx.json` ("Tentacle maelstrom") uses all three.

Everything is off unless a graph uses it: the 115 stylized-mobile effects stay pixel-identical (`check_graph.gd` 115
effects, 0 differ; stored 118, 0 differ). The lit material is a separate shader (`fx_mat_lit.gdshader`); the shared
include only gains code behind `#ifdef FX_LIT`, so the existing material shaders compile to what they were.

Rows: three-quarter view, side, high (close to the game camera), from behind. Every row is the same render of the same
graph: the tubes, the coils and the whirlpool are geometry, so they hold up from any side, not only from the camera a
picture was made for.

## Why the existing layers could not do it

- Vertex noise on a `mesh` (a tornado or cylinder) only wobbles the surface; the spine stays straight.
- A `trail` is a flat ribbon. A spiral of ribbons round a figure reads as flat rings, and a trail with an anchor
  follows the anchor, not its `path` (that is how the trail is specified, so a helix round a moving target needs
  something else).
- The stage played every move on the spot, so an effect could not drag a character anywhere.

## The `tendril` layer

`engine/fx/layers/fx_tendril.gd`. Each frame every tendril's spine is walked in `segments` equal steps from its root,
and a tube of `sides` vertices is built round it (one `ArrayMesh` for all tendrils of the layer).

| Field | What it does |
| --- | --- |
| `count`, `offset`, `radius`, `radius_jitter`, `angle_deg`, `angle_jitter` | the roots: `count` points on a ring of `radius` m round `offset`, seeded jitter |
| `length`, `length_jitter`, `thickness`, `tip`, `taper` | size: radius `thickness` at the root to `tip` at the end, `tip + (thickness - tip) * (1 - s) ^ taper` |
| `lean`, `curl` | degrees: lean towards the ring's centre at the root, extra bend towards the tip (a hook) |
| `wiggle`, `wiggle_freq`, `wiggle_speed`, `wiggle_root` | waves running along the spine: radians at the tip, waves over the length, per second; the root moves `wiggle_root` of it |
| `pulse`, `pulse_speed` | bulges running up the tube (share of the radius) |
| `grow_in`, `grow_ease`, `retract`, `stagger` | shares of the life rising out of the floor (tip first) and sinking back; seconds of seeded delay per tendril |
| `seek`, `seek_amount`, `seek_from` | bend the spines towards an anchor from `seek_from` of the life |
| `wrap_count`, `wrap_from`, `wrap_to`, `wrap_start`, `wrap_in`, `wrap_radius`, `wrap_turns`, `wrap_share`, `wrap_low`, `wrap_high` | the `wrap_count` tendrils nearest to `wrap_from` coil round the line `wrap_from` -> `wrap_to` (two anchors, read every frame). From `wrap_start` over `wrap_in` (shares of the life) the last `wrap_share` of the tendril becomes a helix of `wrap_radius` m and `wrap_turns` turns between `wrap_low` and `wrap_high` (shares along the line); the rest of the spine bends to meet it |
| `shading`, `roughness`, `specular`, `rim`, `rim_value`, `fill`, `facing`, `gloss`, `back_value` | `lit` (default): lit by the stage and the effect's `light` layers, wet specular, a back-light rim at ramp value `rim_value`, `fill` keeps the shadow side from going black on the dark set, `facing` is a light from the eye (the middle of a tube brighter than its edges, so it reads round from every side) and `gloss` a wet highlight along it; the side facing the centre is paler than the back (`back_value`). `unshaded` draws it like a `mesh` layer |
| `fade_in`, `fade_out`, `material` | the material stack of `docs/mesh-materials.md`; empty = `lib_tentacle_skin` (suckers on the underside, wrinkles) |

Because the coil reads `wrap_from` and `wrap_to` each frame, it stays on the body while the character moves, falls
or is pulled. Below the floor nothing of a tendril is drawn, so it breaks the ground instead of standing on it.

Events (`docs/cause-and-effect.md`): `floor` where each tendril breaks the ground (splashes, dust, foam collars),
`hit` where a coil grabs the body.

Keep `ramp_lo` near 0 and `ramp_hi` at 0.15 to 0.3: flesh in the dark end of the ramp, the bright end left for the
water and the spray. The tubes are lit, so give the effect `light` layers; on the dark set without them they show only
their `fill`.

## The `water` layer

`engine/fx/layers/fx_water.gd` and `engine/fx/fx_water.gdshader`. A unit disc (dense in the middle) whose height,
normals and flow are made in the shader from numbers the layer sets each frame.

| Field | What it does |
| --- | --- |
| `radius`, `grow_in`, `grow_ease`, `shrink_out` | size (m); spreads from the centre and shrinks back when `keys` has no radius |
| `swell`, `swell_width` | a mound in the middle (m, share of the radius): water welling up |
| `whirl`, `whirl_width` | a funnel down in the middle (m, its throat as a share of the radius) |
| `swirl`, `spiral`, `arms`, `inflow` | radians per second at the rim (the throat turns faster), how tightly the foam arms wind, how many, how fast foam drifts in |
| `ripple`, `ripple_freq`, `ripple_speed` | rings running inwards (m, rings over the radius, per second) |
| `foam`, `foam_scale`, `edge_foam`, `depth_value`, `clarity` | foam streaks, the bright ring at the edge, the ramp value deep in the throat, how see-through the shallows are |
| `roughness`, `specular`, `flow_texture`, `foam_texture` | the surface (lit by the stage) and the two noise textures the flow is made of |
| `keys` | `{"whirl": [[k, value], ...], ...}` for `radius`, `swell`, `whirl`, `swirl`, `foam`, `ripple`, as the material stack's keys. The swirl is summed over time, so a swirl that speeds up keeps turning |
| `splashes`, `splash_from`, `splash_to`, `splash_at` | `hit` events on the water: a layer with `spawn_from` this layer's id plays at each (a droplet `spark_field` and faint mist puffs) |

The funnel goes below the floor. The floor is opaque and would hide it, so the water does its own depth test against
the opaque scene and ignores points that lie on the floor: characters and tendrils in front still hide the water,
the floor under the pool does not.

Colour comes from the palette ramp between `ramp_lo` (deep water) and `ramp_hi` (foam). The new palette `abyss` has
violet-black flesh at the low end, green-blue water in the middle and foam at the top.

## Stage motion: `pull`

A slot of `stage` (performer or target) takes `pull`:

    "stage": {"target": {"position": [1.2, 0, 0.5],
              "pull": {"to": [0, -1.9, 0], "start": 1.45, "end": 3.5, "ease": 0.45, "lift": 0.35, "spin": 220, "tilt": 18}}}

Between `start` and `end` (effect seconds) the character travels from `position` to `to`, a `to` below the floor sinks
it. `ease` above 1 eases out, below 1 eases in (dragged faster and faster, the default 0.5), `lift` is the height of an
arc on the way, `spin` degrees turned about up, `tilt` degrees leaned towards where it is pulled. The move keeps
playing. Anchors read the moved character, so every layer on its anchors (a coil, a hit flash, a trail) follows it.
`set_stage` takes it (`target.pull`, null removes it), the app checks it (`pullSchema` in `app/shared/src/fxgraph.ts`)
and `resolve_graph` keeps it.

## Tools

- `tools/stage_shots.gd`: `FX_SHOT_CAM=orbit FX_SHOT_ORBIT="yaw,pitch,distance,x,y,z"` shoots from any angle, for
  clips of one effect from several sides.
- `lib_tentacle_skin`: a procedural library texture (`pipeline/fxpipe/library.py`, recipe `tentacle_skin`).

## Lessons with numbers

- **Winding decides everything on a lit tube.** With the triangles wound the wrong way round, back-face culling kept the
  inside of the far wall: every tube read as a flat ribbon with a rim on both edges, whatever the lights did. Godot
  draws clockwise triangles as the front; the tendril winds them that way, with normals pointing out.
- **Splash sprites read as cut-outs on a 3D scene.** Where a tendril breaks the water or the whirlpool throws water,
  a burst of stretched droplets (`spark_field`, 70 to 110 per event, collide on) plus three or four faint mist puffs
  reads better than the `lib_sim_splash` crown.

- **On the dark set lit tubes need light.** Give the effect `light` layers (a cold one from the water, a warmer key
  from above); `fill` keeps the side away from them from going fully black.
- **The rim takes the colour of `rim_value`.** A teal rim (0.62) on thin tubes turned the whole tendril steel blue; a
  rim in the flesh's own range (0.33) keeps it violet.
- **Coils need room.** Three tendrils with 2.2 turns each between hips and chest made one solid sleeve; two tendrils
  with 1.4 turns over `wrap_low` -0.4 to `wrap_high` 1.3 read as separate coils.
- **`lib_sim_splash` ends in a column.** Play its first 40 frames (`frames: 40`) for a crown splash only, and lift the
  sprite by about 0.3 of its size: the crown sits at the bottom of its cells.

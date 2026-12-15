# Meshes and materials (workstream C, engine part 1)

Effects in high-end games are mostly shaped meshes carrying scrolling, eroding noise materials. Until now the engine had
particles, sprites, ribbons and six fixed shapes, with one texture each. This adds:

- a `mesh` layer: twelve built-in shapes or any `.glb` mesh, posed over its life;
- a material stack on `mesh`, `shape` and `trail` layers: base x mask textures with their own scroll, scale, rotation and
  polar mapping, UV distortion by noise, erosion with a glowing burn edge, fresnel, a gradient map and vertex offset,
  and every value can be keyed over the layer's life.

Everything is off unless a graph uses it: the 115 stylized-mobile effects render pixel-identical (below).

Code: `engine/fx/layers/fx_mesh.gd` (the layer), `engine/fx/fx_meshes.gd` (built-in shapes), `engine/fx/fx_material.gd`
(the stack and its keys), `engine/fx/fx_mat.gdshaderinc` (the shader; `fx_mat_{add,mix}{,_top}.gdshader` pick the
blend), `engine/fx/fx_library.gd` (`.glb` loading). Samples in `effects/samples/mesh/`.

## The `mesh` layer

Row by row: crescent, half_sphere, sphere, cylinder, cone; torus, tornado, spike, wings, beam; disc, quad, and the three
library meshes `lib_mesh_crystal_cluster`, `lib_mesh_rock_shard`, `lib_mesh_swirl_ribbon` (sample
`mesh__shapes__arcane`, each with the same scrolling streak material).

| Field | What |
|---|---|
| `shape` | `crescent` (slash band in the XZ plane, centred on +X, thick in the middle, pointed ends), `half_sphere`, `sphere`, `cylinder`, `cone`, `torus`, `tornado` (a leaning, twisted funnel), `spike` (faceted ground spike), `wings` (a curved pair), `beam` (a tube along +Z from 0 to 1), `disc` (flat, XZ), `quad` (flat, XY). All unit sized. UVs: U runs around (or along the arc or span), V up the height (or across the band); disc and quad have planar UVs, so polar mapping in the material gives angle and radius |
| `glb` | a library mesh (`lib_mesh_...` in `engine/meshes/`) or a project mesh `asset:<id>`; replaces `shape`. All meshes of the file are merged, in the file's own units |
| `segments`, `rings` | mesh resolution around and along |
| `arc_deg`, `inner`, `top`, `twist` | shape options, -1 = the shape's own: arc length (crescent 150, others a full turn); crescent band width, torus tube radius, disc hole; radius at the top (cylinder 1, cone 0, tornado 1, beam end 1); tornado turns |
| `copies`, `copy_radius`, `copy_jitter`, `piece_size` | the mesh repeated on a ring, each piece scaled by `piece_size`, seeded jitter of angle, distance, size and lean (a ring of ground spikes) |
| `offset`, `rotate_deg`, `size` | placement (m), turn in degrees (X tilt, Y yaw, Z roll; applied yaw, tilt, roll), size per axis (m) |
| `grow_from`, `grow_to`, `grow_ease`, `pop` | uniform scale over the life (ease-out, or an overshoot `pop`) |
| `stretch_from`, `stretch_to`, `stretch_ease` | per-axis scale over the life (a spike thrusting up: y 0.05 to 1) |
| `spin` | degrees per second about X, Y, Z |
| `pivot` | a hinge (spec 95a): the turn is about this point (m, from `offset`) instead of the mesh's origin: a lid about its back edge, a door about its side, a lever about its foot |
| `rotate_keys` | the turn keyed over the life, `[[k, [x, y, z]], ...]` in degrees (replaces `rotate_deg` while set); `[k, [x, y, z], "back", 0.4]` swings past and settles. A chest lid: `pivot [0, 0, -0.25]`, `rotate_keys [[0, [0, 0, 0]], [0.3, [0, 0, 0]], [0.45, [-110, 0, 0], "back", 0.4]]` |
| `face` | `camera`: +Z looks at the camera; `upright`: yaw only (a standing portal) |
| `aim` | an anchor: +Z points at it and Z stretches to reach it (a beam from the hand to the target's chest; with `anchor_follow: continuous` both ends follow) |
| `fade_in`, `fade_out` | share of the life spent fading |
| `sweep`, `sweep_in`, `sweep_tail` | a head runs along U, then the tail catches up (the slash of the shape layer, on any mesh) |
| `material` | the material stack below |

Common layer fields (`start`, `life`, `additive`, `ramp_lo`, `ramp_hi`, `intensity`, `opacity`, `cool`, `toon`,
`outline`, `on_top`, `priority`, `anchor`, `start_at`, ...) work as on every layer.

## The material stack

`material` is one object on `mesh`, `sweep`, `shape` and `trail` layers. Groups and fields left out keep their defaults; the
schema (`effects/schema/layers.json`, key `material`) lists them, and the app checks names and types when a graph is
saved.

| Group | Fields | What |
|---|---|---|
| `base` | `tex`, `scale`, `scroll`, `offset`, `rotate`, `polar`, `r_alpha` | the main texture. `scroll` in repeats per second; `rotate` in radians about the UV centre; `polar` maps UV to (angle, radius) around the centre (swirls on a disc); `r_alpha` 1 takes the alpha from red x alpha (noise and grey textures), 0 from alpha only. Its red channel is the value fed to the gradient |
| `mask` | `tex`, `scale`, `scroll`, `offset`, `rotate`, `polar`, `distort`, `power` | multiplies alpha by the mask's red x alpha (to the `power`); `distort` = share of the UV distortion the mask takes (0 keeps a steady outline) |
| `distort` | `tex` (noise_fbm), `amount`, `scale`, `scroll`, `polar` | shifts the base, mask and erosion UVs by the noise's red and green |
| `erode` | `tex` (noise_fbm), `amount`, `soft`, `scale`, `scroll`, `polar`, `by_u`, `by_v`, `edge`, `glow`, `edge_value` | eats the surface where the noise is below `amount` (0 intact, 1 gone). `by_u` / `by_v` blend in a gradient so it sweeps along U or V (negative: from the other end). `edge` = width of a burn rim at the front, coloured at ramp value `edge_value` and `glow` times brighter |
| `fresnel` | `amount`, `power`, `invert`, `glow` | alpha follows the rim term (bubbles); `invert` shows the facing middle and fades the rim (soft beams); `glow` raises the value at the rim |
| `gradient` | `tex`, `shift`, `contrast` | colour comes from the palette ramp between the layer's `ramp_lo` and `ramp_hi`, or from `tex` (a horizontal gradient strip); `shift` moves along it (key it from hot to cooled); `contrast` bends the value first |
| `vertex` | `tex` (noise_fbm), `amount`, `scale`, `scroll` | moves vertices along their normals by the noise (m, before the layer's size): wobbling tubes and rims |
| `edges` | `u0`, `u1`, `v0`, `v1` | soft fades at the UV borders (the open ends of a tube or band) |
| `soft` | `depth` | fades where the surface meets the floor or a figure (m) |
| `tint` | `color`, `amount`, `shade`, `vertex` | the material's own colour instead of the palette (spec 95a): wood, iron, stone on props and procedural meshes. `color` is `[r, g, b]` (0 to 1) or `"#rrggbb"`, mixed in by `amount`; `shade` lets the value (a noise base: grain) darken and lift it; `vertex` 1 takes the mesh's vertex colours instead (`make_mesh` parts with a `color`). A burn edge keeps its glow |
| `view` | `fade` | edge-on fade (spec 95a): the surface fades where the camera sees it edge-on (below `fade`, the cosine between surface and view, 0.2 to 0.4), so a flat card, a ribbon or a quad never stands up as a thin wall. For flat cards only: on a round tube it fades the silhouette |
| `liquid` | `amount`, `streaks`, `streak_scale`, `speed`, `rim`, `rim_value`, `core`, `refract`, `breakup`, `breakup_root`, `drops` | a wet body (spec 96a), for streams and pools: `core` darkens the facing middle (deep liquid), `rim` mixes a fresnel rim at ramp value `rim_value`, thin specular `streaks` (`streak_scale` in U and V) slide along the flow at `speed`, `refract` bends what is behind it, and `breakup` cuts the ends into `drops` droplets (`breakup_root` at the root too). On lit layers the streaks are emissive. `amount` 0 is off |
| `flame` | `amount`, `tongues`, `stretch`, `speed`, `height`, `soft`, `glow`, `down` | flame tongues (spec 96a), for fire columns and walls: fire noise panning up V cuts the surface into `tongues` tongues across U, stretched `stretch` times, licking up to `height` of the body with `soft` edges, hotter (`glow`) at their roots; `down` flips them for a falling body. `amount` 0 is off |
| `keys` | `"group.field": [[k, value], ...]` | animates any field that is not a texture: k = 0 at the layer's start, 1 at the end of its life; `[k, value, ease]` eases into that key (above 1 eases out, below 1 eases in). Numbers, `[x, y]` pairs and true/false |

Example, the shockwave's wall:

    {"type": "mesh", "shape": "cylinder", "top": 1.25, "size": [1, 0.7, 1], "grow_from": 0.5, "grow_to": 3.4,
     "stretch_from": [1, 1.4, 1], "stretch_to": [1, 0.35, 1], "life": 0.45, "ramp_lo": 0.55,
     "material": {"base": {"tex": "lib_noise_streaks", "scale": [3, 1], "rotate": 1.5708, "scroll": [0, -2], "r_alpha": 0},
                  "mask": {"tex": "band_soft", "power": 0.8},
                  "erode": {"tex": "lib_noise_smoke", "scale": [3, 1], "edge": 0.06, "glow": 1.0, "by_v": 0.4},
                  "keys": {"erode.amount": [[0, 0], [0.3, 0.1], [1, 0.95]]}}}

**On `shape` and `trail`.** An empty `material` keeps the layer's own shader, so every existing effect draws as before.
With a stack, `shape` passes its `texture`, `uv_scroll` and `fresnel` as the defaults for `base.tex`, `base.scroll` and
`fresnel.amount`, its `erosion_from` -> `erosion_to` drives `erode.amount` unless the stack sets or keys it, its sweep
still works, and `noise_amount` is not used. `trail` passes `texture`, `tex_repeat` and `scroll` as the base's defaults,
keeps its per-point erosion (vertex colour), and only its core strip takes the stack (the soft pass and the sheet lines
keep the ribbon shader).

## Library and project meshes

`engine/meshes/lib_mesh_*.glb` ship with the engine (made by `tools/make_lib_meshes.gd`, procedural, free; a `.glb` from
Blender or a 3D model can join them). Headless renders read project meshes from `FX_MESH_DIR` (`asset_<id>.glb`); the
web player takes them with `fxPlayer.addMesh(name, glb bytes or base64)`, then the graph is loaded again. The web export
ships `meshes/*.glb` as they are (`export_presets.cfg`, `tools/export_web.sh`). Wiring the studio to push project meshes
the way it pushes project textures is a follow-up; library meshes already work in the studio and on the web.

## Six set-ups

Each rebuilds the core of a current effect with meshes and materials and keeps the rest (impact sprites, sparks, smoke,
ink frame). Top row: the current version; bottom row: the mesh version, same times, hero camera, 1280 x 720. Looping
side-by-side clips are in the project folder `mesh-materials/clips/`.

**Sword slash** (`mesh__sword_slash__gold`, from the stylized light-hit exemplar). The painted slash card and the sheet
trail make way for three crescents swept with the swing: a solid gold band (noise base, band mask hot at the outer edge,
erosion with a burn rim that eats it from the tail), a thin white-hot leading edge, and a wider wispy band behind with UV
distortion. It is now a 3D arc around the fighter that reads from any camera angle, not a card facing the camera.

**Shockwave** (`mesh__shockwave__gold`, from the stylized heavy-slam exemplar). The two flat shock cards make way for a
flared cylinder wall racing out (streak base scrolling up, eroding from the top with a hot rim), a rolling torus at the
floor, and a ring of seven toon ground spikes that thrust up on contact and crumble by erosion from the tip.

**Tornado** (`mesh__tornado__nature`, from the hero tornado). Six rings of puff sprites make way for three nested
tornado funnels spinning at different speeds: a toon body with a scrolling smoke base, vertex wobble and a burn rim
that grows it up from the ground, a bright inner core, a wispy outer shell, and a polar swirl disc on the ground.

**Energy beam** (`mesh__energy_beam__arcane`, from the stylized charge-release exemplar, which fired a projectile; the
engine had no beam before). Three beam tubes from the right hand aimed at the target's chest, opening on release: a
white-hot core (inverted fresnel, fast streaks), a noisy body with vertex wobble and erosion, and a spiral of soft
streaks around it.

**Shield bubble** (`mesh__shield_bubble__team_blue`, from the stylized shield-block exemplar). The two fixed domes make
way for a hex dome that builds up from the floor with a burning edge (erosion keyed in, swept by V), a smoky fresnel
inner shell, and a ring of light running over a sphere on contact; at the end it erodes away from the top.

**Portal** (`mesh__portal__shadow`, from the hero void rift). The pool and swirl flipbooks make way for an upright disc
that pops open: a dark polar-mapped vortex sucking inward, bright swirl arms in a ring mask, a wobbling torus rim, and a
swirling ground disc; it closes by erosion with a burn edge.

### Web frame time

Web build (`tools/export_web.sh`), headless Chromium on llvmpipe (the machine has no GPU; `FX_BROWSER_ARGS="--headless=new
--use-angle=gl --ignore-gpu-blocklist"`), 1280 x 720, `tools/test_web_realistic.cjs` with `FX_SAMPLES` set to the set-ups
and their current versions, no console errors:

| Set-up | Layers | Frame (ms) | Current version | Layers | Frame (ms) |
|---|---|---|---|---|---|
| sword slash | 10 | 151.4 | stylized light hit | 9 | 116.2 |
| shockwave | 14 | 154.5 | stylized heavy slam | 13 | 135.2 |
| tornado | 24 | 143.8 | hero tornado | 26 | 137.1 |
| energy beam | 16 | 162.7 | stylized charge release | 14 | 124.4 |
| shield bubble | 12 | 156.1 | stylized shield block | 11 | 129.3 |
| portal | 25 | 147.7 | hero void rift | 25 | 146.1 |
| all shapes | 15 | 90.8 | | | |

The renderer draws on the CPU here, so the numbers only compare effects with each other: the mesh versions cost 1 to 31 %
more. The cost is fill: large surfaces with several texture reads per pixel (the slash's crescents and the beam's three
tubes cover much of the frame at contact). On a phone, `min_tier` 2 on the secondary surfaces (the wispy slash band, the
beam's spiral, the tornado's outer shell) keeps the low tier at today's cost.

## Checks

- Stylized pixel identity: the 115 stylized-mobile effects at 0.1 s, their impact and 0.6 s (345 stage shots,
  1280 x 720) before and after, 0 differ.
- `tools/check_graph.gd`: 115 effects, 0 differ; stored check 118 files, 0 differ.
- `tools/test_mesh.gd` OK: every shape builds with UVs and normals at unit size, options and copies change the mesh,
  library meshes load and a broken `.glb` is refused, the stack resolves defaults and overrides, keys interpolate, ease
  and hold, a playing mesh layer gets its keyed values and pose, `shape` and `trail` keep their shaders without a
  material and switch with one, the samples round-trip.
- `tools/test_realistic.gd`, `tools/test_stage.gd`, `tools/test_characters.gd`, `tools/test_motion.gd` OK.
- `npm run typecheck`, `npm run lint`, `npm test` pass (the shared tests check the material schema and that every sample
  parses).

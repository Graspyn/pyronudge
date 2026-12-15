# The anime look (spec 92a)

A clean, polished cel-shaded action look: thin crescents of light, star glints, glyph circles drawn on the ground,
petals and leaves, volumes in two or three hard tone steps with a white-hot core that blooms. The `anime` pack is this
look now; the first anime look (ink frames, speed lines, posterized) is kept as the `anime_manga` pack.

Everything new is opt-in. A layer without `cel`, and every graph without the new layers, renders as before: the 345
shots of the 115 stylized-mobile samples (0.1 s, impact and 0.6 s at 1280 x 720) are byte-identical to `main`, and
`check_graph.gd` reports 115 effects, 0 differ; stored 118, 0 differ.

Left two columns: the six first anime exemplars, now `anime_manga__*`, at impact. Right two columns: the rebuilt
`anime__*` of the same kind at their peak, three-quarter view and side view.

The six new ones (two per element group): `area_fire`, `projectile` (lightning), `area_ice`, `shield_block` (water),
`heal_aura` (nature), `spin_strike` (wind).

## Cel shading: the `cel` group

One material group, the same fields on every volume: `material.cel` on `mesh` layers (and every layer that takes the
material stack), and a `cel` field on `blob3d` and `smoke`. `steps` 0 (the default) is off.

| Field | Default | What it does |
| --- | --- | --- |
| `steps` | 0 | hard tone steps from the light (2 or 3), spread over the layer's `ramp_lo` .. `ramp_hi` |
| `light` | [-0.45, 0.8, 0.4] | light direction (world) the steps are cut by |
| `from_value` | 0 | 1 = step the layer's own value (its texture, its heat) instead of the light: fire, energy |
| `soft` | 0.02 | width of the step edge |
| `rim`, `rim_value`, `rim_glow` | 0, 0.92, 0.4 | a bright rim on the lit side: width, ramp value, extra brightness |
| `core`, `core_glow` | 0, 0.8 | the white-hot core: size, extra brightness (it blooms in the anime pack) |
| `outline`, `outline_value` | 0, 0.4 | a line along the silhouette in the palette's deep colour |

The light is a vec3 in the material schema (`app/shared/src/fxgraph.ts` accepts `vec3` fields and keys). Mesh and
material layers: `engine/fx/fx_mat.gdshaderinc`, winding-independent (the built-in shapes are wound inside out), so a
sphere shades as a ball from any side. `blob3d` with `cel` draws with its own shader pair (`fx_toon3d_cel.gdshader`,
`fx_outline3d_cel.gdshader`): the hot core follows broad heat patches and shrinks as the cloud cools into the element
colour, instead of a white dot in the middle of every blob. Blobs without `cel` keep `fx_toon3d.gdshader` unchanged.
`smoke` with `cel` draws its puffs unlit in flat steps with a hard alpha edge, a rim and an ink ring.

The pack puts its `cel` (3 steps, rim 0.3, core 0.25, outline 0.08) on every mesh, blob3d and smoke layer that has none.

`instances` with `material.cel` (spec 97b) draw their own cel tones, rim, core and outline like a mesh, whatever their
`shading`: the stage-lit shader washed the hard steps into one flat tone. Instances without cel are lit as before.
`outline` is a width (0.05 to 0.12); 1 turns the whole surface into outline.

## New layers

### `slash`: crescent slashes

`engine/fx/layers/fx_slash.gd`. One layer is one finished slash: a head races along an arc (`sweep_in` of the life,
fast ease-out), holds (`hold`), then the arc erodes from its tail (noise front, `erode_noise`) while the head runs on a
little. Across the band: a white-hot core on the cutting edge, `steps` flat tone steps of the element colour towards the
inner edge, a deep-colour line framing the cutting edge (`rim`), the inner edge breaking into streaks (`streaks`,
`streak_tex`) and an optional ink line (`ink_line`). Towards the tail the band thins to its cutting edge (`tail_alpha`).

| Field | What it does |
| --- | --- |
| `radius`, `radius_to`, `arc_deg`, `width`, `skew` | the arc (m, degrees), band width (share of the radius), thickest towards the head |
| `curl` | lifts the head above the tail (m): a helix; with `arc_deg` near 360 it wraps round a body |
| `cross` | a second band turned 90 degrees (its alpha), so the slash reads edge-on; 1 for helices |
| `yaw_deg`, `tilt_deg`, `roll_deg`, `offset`, `mirror` | placement (tilt 90 stands the arc up for an overhead cut) |
| `sweep_in`, `hold`, `trail`, `erode_noise` | timing, shares of the life |
| `steps`, `core`, `rim`, `streaks`, `glow`, `ink_line` | the look |
| `count`, `count_yaw`, `count_roll`, `count_delay`, `count_scale` | a flurry |

A slash centred on the fighter (no anchor, `offset` at the fighter's chest) with a radius about the reach passes
through the target; a flat 359 degree slash on `target:ground` with `radius_to` is a stepped shock ring.

### `glint`: star sparkles

`engine/fx/layers/fx_glint.gd`. 4-, 6- or 8-point stars drawn by the shader (crisp at any size): `points`, shorter
in-between rays (`secondary`), `thin`, a round `core`, `pop` in with an overshoot, `spin`, `flicker`. `count` glints
born over `spread` of the life, each living `glint_life`, placed by `emit` (ball, shell, ring, line), with `rise` and
`drift` (negative `drift` converges: a charge). One glint of `size` 1.2 to 2 on top is the hit star.

### `glyph`: glyph circles

`engine/fx/layers/fx_glyph.gd`. A magic circle that draws itself in round its ring with a hot front (`draw_in`),
turns (`spin`), may carry a counter-turning inner ring (`inner_texture`, `inner_scale`, `inner_spin`), pulses when it
closes and erodes away with a burning edge (`fade_out`, `erode_noise`). `backing` lays a dark disc of the element's
deep colour under it so it reads on a bright ground. Flat on the ground by default; `tilt_deg` 90 and `yaw_deg` stand
it up (a seal in front of a hand or a guard), `face` camera or upright turns it to the camera.

### Textures

Made by `pipeline/fxpipe/library.py`, registered in `effects/library/library.json`:

- `lib_anime_petal`, `lib_anime_leaf`, `lib_anime_feather`, `lib_anime_shard`, `lib_anime_spark`,
  `lib_anime_bubble`, `lib_anime_droplet`: 4 x 4 sheets of a tumbling cel-shaded mote (`sparks` with `cells` [4, 4],
  `orient` 1, `cell_rate` about 10).
- `lib_glyph_circle_a` (a twelve-point star with rings, ticks and dots), `_b` (a band of runes), `_c` (petal arcs).

## Palettes and the pack

Seven element palettes in `engine/fx/fx_library.gd`, six stops each from a dark smoke tone to a near-white core:
`anime_fire`, `anime_water`, `anime_ice`, `anime_lightning`, `anime_wind`, `anime_earth`, `anime_nature`.

`effects/style-packs/packs.json`, pack `anime`: palette `anime_fire`, and a `palettes` map so an effect put in the
pack keeps its element (fire, blood, team red to `anime_fire`; frost to `anime_ice`; team blue to `anime_water`;
lightning, arcane, shadow to `anime_lightning`; nature, toxic to `anime_nature`; holy, gold to `anime_earth`). No
stylize pass and no ink outline; the grade is light (saturation 1.12, contrast 1.05). `engine/fx/fx_look.gd` gives the
anime pack a core bloom: glow from a threshold of 1.05, so only the cores, slashes, glints and glyph lines (intensity
1.2 to 1.6) bloom, the bodies stay flat.

`anime_manga` is the old definition with `variant_of: "anime"`: a request that names both ("an anime slash with manga
speed lines") gets the variant.

## Element presets

`effects/style-packs/anime-elements.json` (format `fx-element-presets`): for each of the seven elements its palette,
the words that name it, how it looks and moves, a small vocabulary and ready layer fragments with their job, plus the
rules of the look. `get_effect_catalogue` (MCP and the studio agent) returns them as `elementPresets` when the request,
the style or the effect is in the anime pack, the named element first. Every fragment is checked against the layer
schema (`app/api/src/remix/element-presets.ts`) and against the engine's layer fields (`engine/tools/test_anime.gd`).

## Exemplars

`effects/exemplars/anime/`: twelve, two per element group, each with a card (read, beats, tune, layer budget).

| Exemplar | Element | Layers | What carries it |
| --- | --- | --- | --- |
| `light_hit` | wind | 8 | crescent with a thin echo, one hit star, cel wind swirl, leaves |
| `heavy_slam` | earth | 10 | standing overhead crescent, two ground crescents, crack, cel dust puffs, shards |
| `lightning_strike` | lightning | 10 | seal drawn under the target, bolts, cel electric burst, cel smoke puffs |
| `beam` | water | 10 | cel water ribbons in the hand, beam, cel splash, droplets, bubbles |
| `charge_release` | ice | 10 | seal under the caster, converging glints, cel orb, crystal crown that shatters |
| `dash` | fire | 10 | two streaks, a trail of cel fire bursts along the path, fire pop on the target |
| `area_fire` | fire | 12 | cel fire body and a ring of fire bursts, two curled flame ribbons, petals, sparks, smoke puff |
| `projectile` | lightning | 8 | orb, path bolt, cel electric burst and forks on the chest |
| `area_ice` | ice | 10 | frost mark, ring and centre crystals, cel mist, shards, glints on the ice |
| `shield_block` | water | 9 | a wall of cel water ribbons in front of the guard, ring, cel splash, droplets |
| `heal_aura` | nature | 8 | seal, two helix ribbons round the body, cel leaf swirls, petals, sparkles |
| `spin_strike` | wind | 8 | two wrapping crescents, cel wind swirls round the feet and on the target, leaves |

## Cel flipbooks and variety (spec 93b)

The elements have bodies of their own now, hand-drawn style flipbooks in two or three hard tones with a dark edge
(`pipeline/fxpipe/celfb.py`, `python -m fxpipe celfb --kind ... --preview`; the smoke puff is a `sim3d` sheet in the
`cel` style): `lib_cel_fire_burst`, `lib_cel_fire_loop`, `lib_cel_fire_pop`, `lib_cel_water_ribbon`, `lib_cel_splash`,
`lib_cel_wind_swirl`, `lib_cel_electric_burst`, `lib_cel_petal_swirl`, `lib_cel_leaf_swirl` (6 x 6 frames, 170 px
cells) and `lib_cel_smoke_puff` (8 x 8). On a sprite: `grid` [6, 6], `frames` 36, `fb_rate` 18 to 26. A sprite with a
`lib_cel_` sheet reads its cells without the faint line along the quad's edges that mipmaps drew round flipbook sprites
(`cell_clamp` in `fx_uber.gdshaderinc`, on for every pack but stylized-mobile, whose 115 captures stay identical).

Glyph circles are in three of the twelve (charge_release, lightning_strike, heal_aura: a cast, a summoned strike and a
blessing), glints only where a glint belongs (a hit star, ice, a charge, a sparkle of healing). No two exemplars of a
look share a skeleton, the set of jobs their layers do (`app/api/src/agent/skeleton.ts`, `app/api/test/skeleton.test.ts`:
weighted overlap at most 0.6, accents such as sparks and glows count half); anime's largest overlap is 0.46.

Clips and stills are in `effects/exemplars/clips/` and the timing table is fresh (`npm run exemplar-clips`,
`npm run exemplar-timing`). The six first anime exemplars moved to `effects/exemplars/anime_manga/`
(`anime_manga__*`), unchanged apart from their names and pack.

## Performance

Measured in the web player (`tools/export_web.sh` release build, `tools/test_web_realistic.cjs` with `FX_SAMPLES` set
to each folder, 1280 x 720, 6 s of looping each, headless Chromium on SwiftShader, so software rendering on the CPU:
the absolute numbers are many times a phone GPU's, the ratios are what to read). Mean frame time while the effect
loops:

| Kind | anime (new) | anime_manga (old anime) | stylized |
| --- | --- | --- | --- |
| area_fire | 454 ms (11 layers) | - | 389 ms (13 layers) |
| area_ice | 479 ms (13 layers) | - | 370 ms (13 layers) |
| beam | 416 ms (11 layers) | 450 ms (18 layers) | 320 ms (14 layers) |
| charge_release | 401 ms (13 layers) | 558 ms (18 layers) | 328 ms (14 layers) |
| dash | 432 ms (10 layers) | 473 ms (14 layers) | 317 ms (10 layers) |
| heal_aura | 397 ms (8 layers) | - | 306 ms (10 layers) |
| heavy_slam | 415 ms (13 layers) | 494 ms (18 layers) | 404 ms (14 layers) |
| light_hit | 399 ms (10 layers) | 436 ms (14 layers) | 376 ms (10 layers) |
| lightning_strike | 450 ms (12 layers) | 576 ms (18 layers) | 361 ms (14 layers) |
| projectile | 398 ms (10 layers) | - | 303 ms (14 layers) |
| shield_block | 416 ms (9 layers) | - | 348 ms (12 layers) |
| spin_strike | 398 ms (9 layers) | - | 361 ms (14 layers) |
| mean, all twelve | 421 ms | - | 349 ms |
| mean, the six rebuilt | 419 ms | 498 ms | 351 ms |

The new anime exemplars are 16 % cheaper than the old anime (manga) ones they replace, and about 20 % dearer than the
plain stylized exemplars (measured after the merge with the perf meter, without `hitflash`). That extra is the core bloom,
not the layers: in the run before the merge, light_hit, heal_aura and area_fire played without the pack (no glow pass)
were on par with stylized. The bloom is the glow pass the realistic packs already use, on levels 1 to 4 only. Every
new layer is one draw call (a slash one per copy;
all glints of a layer one mesh, rebuilt each frame; a glyph one quad), and the web console shows no errors (only the
screenshot's ReadPixels stall warning).

### Perf budgets

All twelve are `ok` in the anime family of `measure_perf` (spec 92d budgets): 6 to 18 draw calls (light ones budget
18, medium 24), overdraw 0.1 to 1.8 screens, fill 0.1 to 2.5, under 40 CPU pieces, script 1 to 2.2 ms. None uses
`hitflash` (it redraws every part of the target, about 26 draw calls). `measure_perf.gd` knows the new shaders' cost:
slash 1.3, glint 0.8, glyph 1.8, cel blob 1.6.

## Tests

- `engine/tools/test_anime.gd` (397 checks): the cel group and its uniforms on mesh, blob3d and smoke (and their
  absence without it), slash timing and flurries, glint quads, glyph draw-in, the textures and palettes, the twelve
  exemplars round-trip, every preset fragment builds with fields the engine has.
- `app/api/test/element-presets.test.ts`, `style-packs.test.ts` (the anime pack: element palettes, cel on volumes, no
  screen pass, the manga variant wins), `exemplars.test.ts` (twelve anime exemplars), `app/shared/test/fxgraph.test.ts`
  (vec3 material fields), `app/mcp/test/exemplars.test.ts` (`elementPresets` in the catalogue), e2e gallery counts.

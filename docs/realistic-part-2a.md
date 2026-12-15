# Realistic look, part 2a: sparks, embers, ground marks, effect lights (spec 33, features 1 to 4)

Package 32 (docs/realistic-first-features.md) left the realistic samples far short of the reference video on spark
count and on light: nothing lit the character or the floor. This part adds the first four features of spec 33, all in
`engine/` and the layer schema, usable by every style pack. Features 5 to 8 (swirl surface, wind-up, camera track,
Forward+ capture and `spin_strike_full`) follow in part 2b.

## What is new

| Feature | Where | Graph fields |
|---|---|---|
| `spark_field` | `fx/layers/fx_spark_field.gd`, draw shader `fx/fx_points.gdshader` | 2 000 to 20 000 GPU sparks with ground collision. `emit`: point (around `offset`, or the anchor), ring (`radius`, `axis`, `outward`), path (where `path_anchor`, default weapon_tip, travelled from `path_back` s before the start to the end of the emission; `path` points without characters), volume (`extents`). `emit_time` 0 = a burst. `speed_min`/`speed_max`, `direction`, `spread`, `flatness`, `gravity`, `drag`, `turbulence`, `collide`, `bounce`, `friction` (1 = sparks stop where they land), `life`, `life_jitter`, `size`, `stretch` along the velocity at `stretch_speed`, colour over life `heat_from` -> `heat_to` (`heat_jitter`), `fade_in`, `fade_out`, `intensity` (default 2, bright range). `count` in captures, at most `budget` (default 6 000) in the web player |
| `embers` | `fx/layers/fx_embers.gd` | the spark field with other defaults: born in a box over 0.4 s, slow, drifting up and wandering, camera-facing soft dots that fade where they meet the floor or a character (`depth_fade`, default 0.4 m) |
| `ground_mark` | `fx/layers/fx_ground_mark.gd` | `mark`: scorch, frost, crack, rune (each picks its textures and colours). A mark pass (alpha blended, `texture`) and a glow pass (additive, `glow_texture`) that cools over `cool_time` to `glow_end`, its ramp moving down by `cool_drop`. Flat on the floor below the anchor (`offset` x, z), `size`, `grow`, `spin`, `fade_in`, `fade_out`. Textures follow the forge convention (RGB = ramp value, A = alpha), so painted textures and `asset:<id>` textures drive it |
| `light` (extended) | `fx/layers/fx_light.gd` | `kind` omni or spot (`aim`, `spot_angle`), `color` (hex, empty = the palette ramp), intensity over time (`pop`, `hold`, `decay`, `flicker`, `flicker_rate`), `shadows`. Follows the anchor like every layer. Every default plays the light of format 0.1 exactly |
| Web limits | `fx/fx_instance.gd` | the web player draws at most `budget` sparks per field, at most 4 light layers per effect and no light shadows. Captures and native runs draw everything |

The inspector builds its fields from `effects/schema/layers.json` (17 layer types now). No web code changed.

### How the GPU sparks stay repeatable

The sparks are a `GPUParticles3D` with a fixed seed and `speed_scale` 0: their time only moves when the layer asks for it
(`request_particles_process` from `update()`), so a held frame or a seek gives the same picture every time
(`test_realistic.gd` renders one held frame twice and compares). They live in world space, so with
`anchor_follow: continuous` sparks already born stay where they were born (the format 0.2 rule). A seek simulates the
time in one request, a playing effect frame by frame; the two pictures are close, not identical.

## Effect lights and shadows in the Compatibility renderer

Spec 33 asked why the picture brightens when shadows are turned on in the Compatibility renderer (package 32 measured
226 000 changed pixels). Two findings:

1. **The brightening.** In the Compatibility renderer a light with shadows is not lit with the others in the base pass.
   Each shadowed light gets a pass of its own, which is tonemapped and converted to sRGB on its own and then added
   (`drivers/gles3/shaders/scene.glsl`, "ADDITIVE LIGHTING PASS"). Adding in sRGB instead of in linear light makes the
   sum brighter, most on dark surfaces. In the package 32 bench the sun had no shadows, and there the shadowed light
   counted almost twice (light added 1.95 times, measured in a small test scene). On the realistic stage (dark floor,
   sun with shadows, glow on), a lit floor pixel got 1.083 times the light with shadows on.
   Compensation: a shadowed light's energy is scaled by 0.9 in the Compatibility renderer. After: 1.000 (median per lit
   floor pixel; whole picture 0.982, because the shadows themselves take light away).
2. **A Godot bug that decides it.** With a shadowed omni or spot light in view, Compatibility in Godot 4.7.2 draws the
   transparent effect layers after it with broken textures and parameters: flares, trails and sprites turn into flat
   rectangles (left: the flare alone, right: the same frame with one shadowed light):

   So `shadows: true` draws shadows only where the renderer can: the Forward+ capture of part 2b. The web player and
   the GL captures leave them out, so nothing in a preview breaks. `FX_COMPAT_SHADOWS=1` turns them on in a native
   Compatibility run (with the 0.9 compensation) to look at the bug again after a Godot update.

## Samples (`effects/samples/realistic/`)

Held frames, hero camera, 1280 x 720 shot, Compatibility (what the web player shows), at 0.75 s and 1.4 s (contact at
0.55 s):

- `realistic__spark_field__lightning`: 8 000 sparks bursting from the target's chest and landing on the floor, 2 500
  shed along the last 0.25 s of the swing (`emit: path`), 1 500 in a ring on the ground.

- `realistic__embers__lightning`: a smaller burst, then 900 embers and 400 large faint haze motes hanging in the air.

- `realistic__ground_marks__lightning`: a rune ring under the fighter during the wind-up, then a scorch and glowing
  cracks under the target that cool, and a frost patch.

- `realistic__effect_lights__lightning`: a spot from above during the wind-up, a flickering light on the sword tip
  that follows it (with `shadows` for the Forward+ capture), a warm floor light (`color`), sparks.

## Numbers

Web player (`engine/build/web`, Compatibility, headless Chromium, 1280 x 720, `tools/test_web_realistic.cjs`), the same
software GL setups as package 32, so the rows compare:

| Sample | layers | sparks in the web player | frame ms, llvmpipe | frame ms, SwiftShader |
|---|---|---|---|---|
| spark_field (new) | 4 | 10 000 (12 000 in captures) | 119.3 | 507.5 |
| embers (new) | 4 | 4 300 | 121.1 | 590.6 |
| ground_marks (new) | 5 | 0 | 103.5 | 291.0 |
| effect_lights (new) | 5 | 3 000, 3 lights | 160.0 | 573.0 |
| glow_burst (package 32) | 5 | | 115.6 | 298.4 |
| ground_lightning (package 32) | 5 | | 116.9 | 317.6 |
| spin_strike (package 32) | 10 | | 118.7 | 356.4 |
| sword_trail (package 32) | 4 | | 114.7 | 337.8 |

Both renderers draw on the CPU of a shared machine without a GPU, so the numbers only compare samples with each other.
On llvmpipe thousands of GPU sparks cost about as much as package 32's ribbons; three moving lights cost the most
(+40 ms). SwiftShader is slower with every particle. No load errors, no console errors on llvmpipe; SwiftShader prints
4 "GPU stall due to ReadPixels" performance notes.

## Checks

- `tools/check_graph.gd`: 115 effects, 0 differ; stored check 118 files, 0 differ.
- Stylized pixel identity: game and dark plates of 9 stylized jobs (47 PNGs) before and after, 0 differ.
- `tools/test_stage.gd` OK, `tools/test_characters.gd` OK, `tools/test_realistic.gd` OK, with the new cases: count and
  web budget, sparks on screen, a held spark frame twice the same, path emission along the swing, collision floor,
  embers, ground marks flat below their anchor and cooling, light energy curve of format 0.1 unchanged, spot and
  colour, no shadows in Compatibility or the web player, at most 4 lights in the web player, all 8 samples resolve
  without warnings and play to their end.
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run e2e` (51 passed). One setup test (`scripts/test/setup-check`)
  expects no Godot on the PATH; it passes with Godot taken off the PATH, as on main.

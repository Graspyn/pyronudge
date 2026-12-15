# Realistic look: first features (spec 32, step 2)

Step 1 (docs/realistic-renderer-test.md) settled the renderer: the web preview stays on Compatibility, full-quality
captures can run natively. This step adds the first three features of the realistic look, all usable in Compatibility
and by every style pack, plus the world-space rule for continuous anchors.

## What is new

| Feature | Where | Graph fields |
|---|---|---|
| Bright range | every layer (`fx_layer.gd`) | `intensity` (default 1 = unchanged): multiplies the brightness, so colours above 1 bloom |
| Glow pass | `fx/fx_look.gd`, called by `player.gd` and `forge_capture.gd` | `style_pack: realistic` turns it on (glow over threshold 1, filmic tone curve); every other pack keeps the scene exactly as built |
| `trail` | `fx/layers/fx_trail.gd` | a ribbon behind `anchor` (default `weapon_tip`), a `path`, or an arc around `center`; `span_to` + `span` make a blade sweep (tip to grip); `copies` / `copy_spread` / `copy_lag` give a dense swirl; scrolling texture, erosion, soft outer pass |
| `lightning2` | `fx/layers/fx_lightning2.gd` | `mode` path (between points or two anchors), ring (bolts crawling around a ring), floor (arms crawling over the ground); branches, jag, flicker, taper, halo |
| `flare` | `fx/layers/fx_flare.gd` | a camera-facing flash with an optional wide horizontal `streak` (the light-streak option of the glow) |
| World-space rule | `fx_instance.gd` `birth_frame`, sparks, debris, projectile puffs | with `anchor_follow: continuous` the layer follows the anchor, but pieces already born stay where they were born |

The streak is drawn as geometry (`flare`), not as a screen pass: Godot's screen texture holds only opaque geometry, so a
post-process streak would miss every effect layer. Compatibility gets a stronger glow intensity (1.3 against 0.8),
because the same settings give it a smaller halo than Forward+ (step 1 report, section 3).

The inspector reads the new fields from `effects/schema/layers.json` (14 layer types); no web code changed.

## Samples (`effects/samples/realistic/`)

Each aims at a gap the step 1 report found: light on the floor, a dense swirl trail, softer blue sparks.

- `realistic__glow_burst__lightning`: flare with streak, floor glow and light, soft glow sparks with bounce, embers.
- `realistic__sword_trail__lightning`: blade sweep (weapon_tip to weapon_grip) plus a thin tip trail, flare, sparks.
- `realistic__ground_lightning__lightning`: ring lightning, floor crawl, a long cross bolt, floor light.
- `realistic__spin_strike__lightning`: all of it together on `strike_spin`.

Held frames at 0.75 s, hero camera, 1280 x 720, Compatibility:

Spin strike next to the reference video (top: video at 1.25, 2.25, 2.6, 3.0, 3.75 s; bottom: the sample at 0.35, 0.62,
0.72, 0.95, 1.35 s, impact 0.6):

Still behind the reference: the wind-up frame is empty (the sample starts its lightning at the strike), the spark count
is far lower, and the swirl reads as a few ribbons, not a dense sheet of light.

## Numbers

Web player (`engine/build/web`, Compatibility, headless Chromium, 1280 x 720, `tools/test_web_realistic.cjs`):

| Sample | layers | frame ms, llvmpipe | frame ms, SwiftShader |
|---|---|---|---|
| glow_burst | 5 | 131.7 | 366.9 |
| ground_lightning | 5 | 124.1 | 359.7 |
| spin_strike | 10 | 143.3 | 414.6 |
| sword_trail | 4 | 136.8 | 360.6 |

Both are software renderers on a shared CPU, so these numbers only compare samples with each other; no load errors,
no console errors (4 shader-compile warnings on SwiftShader).

## Checks

- `tools/check_graph.gd`: 115 effects, 0 differ; stored check 118 files, 0 differ.
- Stylized pixel identity: game-view and glow captures of 9 jobs before and after (38 PNGs each), 0 differ.
- `tools/test_stage.gd` OK; `tools/test_realistic.gd` OK (world-space rule, trail head within 1 cm of weapon_tip at
  three times, blade sweep spans tip to grip, every lightning mode and the flare draw, floor bolts lie flat, intensity,
  samples resolve without warnings and play to their end, glow on only for realistic).
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run e2e`.

Run the engine test with `xvfb-run -a godot --rendering-driver opengl3 --path engine -s tools/test_realistic.gd`; the
headless dummy renderer keeps no MultiMesh transforms, so it needs a real renderer.

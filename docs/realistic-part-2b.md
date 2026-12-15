# Realistic look, part 2b: sheet swirl, wind-up, camera track, Forward+ capture (spec 33, features 5 to 8)

Part 2a (docs/realistic-part-2a.md) added sparks, embers, ground marks and effect lights. This part adds the last four
features of spec 33 and puts everything together in `spin_strike_full`, compared frame by frame with the reference
video. The engine changes are in `engine/`, the schema change is the `camera` field of format 0.2, and the web change is
one button.

## What is new

| Feature | Where | What it does |
|---|---|---|
| 5. Sheet swirl | `fx/layers/fx_trail.gd`, `fx/fx_ribbon.gdshaderinc` | `fill: sheet` on a trail with `span_to`: the area the blade swept between `anchor` (weapon_tip) and `span_to` (weapon_grip) is one surface, brightest along the tip's path and falling off towards the grip (`sheet_falloff`, never below `sheet_floor`). `copies` then draw as thin ribbons on top, `copy_spread` m apart from the tip towards the grip. Without characters or `span_to` the layer draws as a ribbon, as before |
| 6. Wind-up | `effects/samples/realistic/realistic__windup__lightning` | Sample only, built from existing layers: sparks drawn in to the blade (`spark_field` with `outward` below 0), a glow on the tip that grows until contact (`flare` with a slow `pop`), small ground bolts around the fighter, `lightning2` bolts running along the blade from grip to tip, and a flickering light on the tip |
| 7. Camera track | `fx/fx_camera.gd`, `player.gd`, `app/shared/src/fxgraph.ts`, `app/web/src/studio/CameraControls.tsx` | The graph's `camera` field plays: keys by time or event, a position or an orbit around an anchor, a look-at point or anchor, fov, ease, cuts, and shakes with strength and decay. Format in docs/fxgraph-0.2.md section 6.2 |
| 8. Forward+ capture | `fx/fx_look.gd`, `tools/capture_forward_plus.sh` | Stills of realistic effects rendered in Forward+: volumetric haze lit by the effect lights, screen space reflections on a glossier floor (roughness 0.25 instead of 0.9), light shadows. The web player stays on Compatibility |

### The effect camera in the web app

The free camera stays the default. A new "Effect camera" button next to Game, Top, Side, Front, Fit and Reset plays
the graph's track; while it plays no view button is marked. Any move of the free camera (drag, wheel, touch, a view
button, Reset, opening another effect) turns it off, and the free camera comes back as it was. The button is greyed
out when the effect has no `camera` track, and when the player build predates this package (the app looks for
`fxPlayer.setEffectCamera`), so the web side keeps working with an older build. A graph without `camera` plays exactly
as before: the player only samples a track when there is one and the viewer turned it on.

In captures, `FX_SHOT_CAM=effect` plays the track (`tools/stage_shots.gd`, and with it `capture_forward_plus.sh`).

### Forward+ captures

`tools/capture_forward_plus.sh <out dir> <time|impact> <file.fx.json>...` runs the same stage shots as
`stage_shots.gd` with `--rendering-method forward_plus --rendering-driver vulkan`. On a machine without a GPU, Mesa's
lavapipe works (`VK_ICD_FILENAMES` pointing at its ICD file): about 6 s per still at 1280 x 720 here. Only
`style_pack: realistic` changes look in Forward+ (haze, reflections, floor roughness); other packs render as anywhere
else.

## spin_strike_full next to the video

Five frames of the reference video (1.25, 2.25, 2.6, 3.0 and 3.75 s) and `realistic__spin_strike_full__lightning` at the
matching moments of the effect (0.5, 0.62, 0.72, 0.95 and 1.35 s; contact at 0.6 s), each played with its own camera
track, 1280 x 720:

Video:

Web look (Compatibility, what the web player shows):

Forward+ capture:

What matches: the order of events (wind-up glow and bolts, the swirl at contact, the spark burst, sparks settling on
the floor, a long bolt across the frame), spark counts in the same range, a lit floor, bolts on the ground.

What is still missing, honestly:

- **The character.** The video has a shaded human figure with strong rim light from the effect; the stage has the
  mannequins. Their materials take the effect lights, but nothing like the video's rim.
- **The swirl.** In the video the swirl is a dense, wide band of many thin lines wrapping the whole body (2.25 s and
  2.6 s). The sheet here covers the blade's sweep only (tip to grip), so it is narrower, and the extra plane trail
  around the fighter does not reach the density of the video.
- **Overexposure at contact.** At 0.62 s and 0.72 s the flare and the burst sparks add up to a white blob in the web
  look. The video keeps detail in the bright core (individual streaks stay visible). A tonemap tuned for the
  realistic pack, or a lower flare, would help; left for later because it changes part 1's samples too.
- **Spark shape.** The video's sparks are longer, thinner and spread over the whole frame; ours bunch around the
  target and fly less far. More speed and stretch made them read as noise in the web look.
- **Floor.** The video has a glowing disc with ripples under the fighter; the sample uses the rune mark, which is a
  different design. Floor reflections show in the Forward+ capture only, and are faint.
- **Lightning thickness.** The video's main bolts are thicker and brighter, with a wide glow.
- **Camera.** The video's camera is lower and closer; the track here stays higher so both characters and the floor
  marks stay in the frame.

## Samples (`effects/samples/realistic/`)

- `realistic__sheet_swirl__lightning`: the sheet alone with a flare at contact. Seen from above (wide camera) at
  0.62 s and 0.72 s, and the Forward+ capture at 0.72 s:

- `realistic__windup__lightning`: the wind-up from the stance to contact, hero camera at 0.45 s:

- `realistic__camera_track__lightning`: a sheet, a flare and a spark burst, with the camera track of spin_strike_full
  (an orbit from the side towards the front at contact, a slow pull back, a shake at contact), at 0.5, 0.62, 0.72, 0.95
  and 1.35 s:

- `realistic__spin_strike_full__lightning`: everything together (17 layers), shown above.

## Numbers

Web player (`engine/build/web`, Compatibility, headless Chromium, 1280 x 720, `tools/test_web_realistic.cjs`), every
realistic sample in the same run (the test now also turns the effect camera on for samples with a track and checks
that the player plays it):

| Sample | layers | frame ms, llvmpipe | frame ms, SwiftShader |
|---|---|---|---|
| sheet_swirl (new) | 2 | 99.4 | 284.6 |
| windup (new) | 7 | 103.8 | 349.5 |
| camera_track (new, effect camera on) | 3 | 128.8 | 412.0 |
| spin_strike_full (new, effect camera on) | 17 | 140.3 | 784.6 |
| spark_field (part 2a) | 4 | 106.8 | 475.5 |
| embers (part 2a) | 4 | 112.0 | 373.0 |
| ground_marks (part 2a) | 5 | 101.8 | 296.1 |
| effect_lights (part 2a) | 5 | 107.6 | 375.9 |
| glow_burst (package 32) | 5 | 102.6 | 315.8 |
| ground_lightning (package 32) | 5 | 107.3 | 302.8 |
| spin_strike (package 32) | 10 | 121.7 | 320.5 |
| sword_trail (package 32) | 4 | 112.2 | 322.5 |

Both renderers draw on the CPU of a shared machine without a GPU, so the numbers only compare samples with each other
within one column (and differ from part 2a's run). spin_strike_full costs about 40 % more than the other samples on
llvmpipe and about twice as much on SwiftShader (13 200 particles drawn in the web player, 19 200 in captures, 5 bolt
layers, 2 lights). No load errors; no console messages on llvmpipe; SwiftShader prints 4 driver performance notes, as
in part 2a.

## Checks

- `tools/check_graph.gd`: 115 effects, 0 differ; stored check 118 files, 0 differ.
- Stylized pixel identity: game and dark plates of 9 stylized jobs (47 PNGs) against main before package 33, 0 differ.
- `tools/test_stage.gd` OK, `tools/test_characters.gd` OK, `tools/test_realistic.gd` OK, with the new cases: the sheet
  spans tip and grip and draws its copies as lines, a sheet without `span_to` draws as a ribbon, a ribbon trail builds
  as before; the camera track blends, eases, cuts, holds before the first and after the last key, orbit keys keep their
  distance, anchors are read at the key's time, `start_at` turns into seconds, the shake is repeatable, bounded and
  dies out, no track plays nothing; all 12 samples resolve without warnings and play to their end.
- Web player: every sample loads and plays; the two samples with a track play it with the effect camera on.
- `npm run typecheck`, `npm run lint`, `npm test` (new: orbit keys and shakes in the shared schema, the effect camera
  in the player and its button), `npm run e2e` (53 passed). The setup test that expects no Godot on the PATH passes
  with Godot taken off the PATH, as in part 2a.

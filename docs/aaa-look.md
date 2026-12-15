# The engine's AAA look (work package 80b)

Package 80b closes the look gap between the renderer and the reference video
(`bench/reference/spin-strike.mp4`, a generated clip that is not in the repository), feature by feature, judged in motion. Each feature is a layer
type or layer fields in `effects/schema/layers.json`, off by default, with a sample under `effects/samples/` and a clip
strip here. The 115 stylized-mobile effects stay pixel-identical.

Reference strip (the video at 1.9, 2.1, 2.3, 2.5, 2.7, 3.0, 3.4 and 3.9 s):

Strips are made with `tools/clip_strip.sh` (8 held stage shots at 1280 x 720, hero camera, Compatibility renderer: what
the web player shows), and `tools/clip_strip.sh --video` for the reference.

## Part 1: distortion and motion streaks

### `distort`: heat and shock distortion

`fx/layers/fx_distort.gd`, `fx/fx_distort.gdshader`. The layer reads the screen behind it and draws it back shifted.

| Field | What |
|---|---|
| `shape` | `ring`: a lens-shaped band that grows from `size_from` to `size` (radius, m) over the layer's life, ease-out `grow`; `thickness` is the band's half width as a share of the radius. `heat`: a soft patch of rising shimmer, radius `size`, stretched upward by `height`, noise rising at `scroll`. `cone`: a cone from the anchor along `direction`, `size` wide and `length` long, that bends the picture at its silhouette (a dash, a blast cone) |
| `facing` | `camera` (a ring around the hit, seen from the front) or `ground` (flat on the floor: a ground shock) |
| `strength` | the shift as a share of the shape's own feature on screen (the ring's band, the heat's noise cell, 15 % of the cone's radius), so a far ring bends as much as a near one relative to its size; 1 moves the picture by about one feature, 0.3 to 0.8 reads as a real bend |
| `pop`, `decay` | strength over time: in over `pop` s, then falling off (`decay` > 1: fast) |
| `noise`, `noise_scale` | share of the shift that is noise, and its size |
| `chroma` | splits the colour channels along the shift (red moves further than blue) |
| `rim`, `color_at` | a faint glow of the palette colour where the band is |
| `blur` | reads a softer picture inside the shape (frosted heat) |
| `depth_fade` | fades where the shape meets the floor or a figure (m) |

It draws before the other layers of the effect (render priority -3): it bends the stage and the characters, not the
effect's own sparks and flashes (those draw over it, sharp). This is also what the renderer allows: the screen copy that
a shader can read holds the opaque scene only.

**A detail of the Compatibility renderer (the web player).** Its screen copy is stored as 8-bit linear colour, so dark
tones come back a few levels darker than the frame drew them (on the dark stage: 33 -> 30). A shape that simply drew
the copy back showed as a dark disc, even with strength 0. The shader therefore only covers pixels where the shifted
copy differs from the unshifted copy: a plain backdrop, or a bend under half a pixel, keeps the frame's own pixels.
Measured: a ring, a ground ring and a heat patch with strength 0 change 2 to 5 pixels of a 1280 x 720 frame against the
same frame without them (run-to-run noise of the stage is 15 pixels).

Sample `effects/samples/realistic/realistic__shock_distortion__fire`: a shock ring at the target's chest on contact
(`chroma` 0.25, faint `rim`), a ground ring under the target, a heat patch rising from the floor, a flare and hot
sparks. Top: no effect; middle: the three distortion layers alone; bottom: the sample.

Close crop at impact, every frame from contact (0.6 s) for 0.17 s: top the stage without the effect, bottom the three
distortion layers alone (ring `strength` 1.2, ground ring 1.0 with a faint `rim`). The heads, the sword and the legs
warp as the front passes, and the shadows on the floor bend with it:

What it does: the shock front visibly bends the fighter's outline, the sword and the target's legs as it passes, with
coloured fringes; the heat wobbles the target's legs for a second after the hit. Honestly: on the dark, empty stage
there is little behind the effect to bend: the web renderer can only bend the opaque scene (figures, floor, shadows),
not the effect's own floor marks and bolts, and the stage floor is one flat colour. So the bend reads on the figures
and their shadows, clearly in a close view and in motion, faintly in a wide still. The ground ring's `rim` is what
makes the wavefront itself visible on a flat floor. A floor with some texture would show the bend everywhere; the
stage grounds are left as they are here.

### Motion streaks on `spark_field` (and `embers`)

`fx/fx_points.gdshader`, `fx/layers/fx_spark_field.gd`. New fields, all 0 by default (the streak of package 33):

| Field | What |
|---|---|
| `core` | 0..1: the middle of each streak turns white-hot while its edge keeps the palette colour; the core is up to twice as bright, so with `intensity` around 1 the core reaches the glow and the edge does not |
| `core_width` | the core's width as a share of the streak's (default 0.35) |
| `tail_fade` | 0..1: the head (the end the spark flies towards) is bright, the tail behind it fades out |

Sample `effects/samples/realistic/realistic__motion_streaks__fire`: 700 sparks from the target's chest, stretched 9x
along their velocity. Top: the same sparks without `core` and `tail_fade`; bottom: with `core` 1, `core_width` 0.3,
`tail_fade` 1.

What it does: each spark reads as a hot white needle with an orange edge and a soft tail instead of a flat orange dash,
which is the look of the sparks in the video (1.9 to 3.0 s). Honestly: in the first frames after contact, when
hundreds of streaks overlap, the burst still adds up to a white blob (as in package 33); the fix there is fewer, faster
sparks and a lower flare, which the sample does at its start.

### Numbers

Web player (`engine/build/web`, Compatibility, headless Chromium, 1280 x 720, llvmpipe, `tools/test_web_realistic.cjs`),
every realistic sample in one run, no load errors, no console errors or warnings:

| Sample | layers | frame ms |
|---|---|---|
| shock_distortion (new) | 5 | 111.7 |
| motion_streaks (new) | 2 | 96.9 |
| glow_burst (package 32, for comparison) | 5 | 104.5 |
| spark_field (package 33) | 4 | 104.7 |
| spin_strike_full (package 33) | 17 | 156.7 |

The renderer draws on the CPU of a shared machine without a GPU, so the numbers only compare samples with each other.
Three distortion layers cost about 7 ms here (one screen copy per frame, three full-screen-sized quads); the streak
fields cost nothing measurable.

### Checks

- `tools/check_graph.gd`: 115 effects, 0 differ; stored check 118 files, 0 differ.
- Stylized pixel identity: all 115 stylized-mobile effects at 0.1 s, at their impact and at 0.6 s (345 stage shots,
  1280 x 720) before and after, 0 differ.
- `tools/test_realistic.gd` OK, with the new cases: the ring grows from `size_from` to `size`, pops in and fades out,
  the ground ring lies flat, the cone opens along its direction, heat keeps its size, distortion draws before the other
  layers and is hidden after its life, `core` and `tail_fade` reach the draw material and are 0 by default; 14 samples.
  `tools/test_stage.gd`, `tools/test_characters.gd`, `tools/test_motion.gd` OK.
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run e2e` pass.

## Part 2: lit smoke, and toon smoke for the stylized pack

### `smoke`

`fx/layers/fx_smoke.gd`, `fx/fx_smoke.gdshader`. `count` flipbook puffs (default `fb_cloud`, 8 x 8) that take light
from the scene: the key light and the effect's own `light` layers. Until now smoke was a sprite flipbook with its
shading baked in, so a flash next to it did not touch it.

| Field | What |
|---|---|
| `emit` | `point` (a ball of `radius` around `offset`), `ring` (a ring on the ground, pushed out by `outward`: a dust ring), `column` (from `offset` up `height`: a plume) |
| `emit_time`, `puff_life`, `life_jitter` | puffs are born over `emit_time` s, each lives `puff_life` s |
| `direction`, `spread`, `speed_min`/`speed_max`, `drag`, `rise` | motion: a cone of directions, exponential drag, a steady rise |
| `size_from`, `size_to`, `grow`, `size_jitter`, `spin` | growth over each puff's life, slow spin |
| `bulge`, `detail`, `wrap`, `back` | lighting: the normal is a sphere bulging towards the camera, bent by the slope of the flipbook's alpha (lumps catch the light); `wrap` softens the terminator, `back` lets light through thin edges |
| `color_at`, `smoke_sat`, `shade` | smoke colour from the palette, its saturation, how much of the flipbook's own detail stays |
| `heat`, `heat_from`, `heat_to`, `heat_decay` | the hot start: glows with the palette and dies out fast (fire turning into smoke) |
| `toon`, `toon_steps`, `toon_outline` | stylized: its own flat shading in `toon_steps` steps from a fixed key light up and to the left (the same on every stage), a hard edge and a dark outline |
| `depth_fade` | soft where it meets the floor or a figure |

Puffs are one mesh, rebuilt each frame and sorted back to front, positioned as a pure function of time (a held frame
is the same picture every time).

Sample `effects/samples/realistic/realistic__lit_smoke__fire`: a hot burst at the target's chest that turns to smoke, a
dust ring on the floor, a flare and a warm light on contact. Top: without the light layer; bottom: the sample. The
undersides and the near side of the puffs take the warm light while it lives, then the smoke goes back to the cool
ambient.

Sample `effects/samples/stylized/stylized__toon_smoke__fire` (`style_pack: stylized-mobile`, meadow stage): the same
burst and dust ring with `toon`: cream tops, grey-blue shadows, hard edges.

Honestly: the flipbook (`fb_cloud`) has only 64 frames over a long life, so the lumps change in visible steps when a
puff lives 2 s; a painted or baked smoke flipbook with more frames (package 80a's library) will look better through
the same layer. The toon outline is thin and only shows against light backgrounds.

## Part 3: impact frame tools and colour grade

### `impact_frame`

`fx/layers/fx_impact_frame.gd`, `fx/fx_impact_frame.gdshader`. A full-screen pass on contact, and hit-stop.

| Field | What |
|---|---|
| `style` | `burst` (the realistic hit): light added over the frame, brightest at the anchor's point on screen and falling off over `falloff` of the frame's height, white or the palette colour (`tint_from_palette`), full on the first frame and lower on the next; then the edges darken by `vignette` for `vignette_time` s, which pulls the eye to the contact. `flash`: the frame washes towards white (or the palette colour at `color_at` with `tint_from_palette`), over everything (for stylized effects; a realistic hit should use `burst`). `invert`: the scene inverted. `ink`: the scene cut into two tones at luminance `threshold` (`flip` swaps them, `ink_from_palette` takes the light tone from the palette): the anime impact frame. `chroma`: the colour channels pulled apart around the anchor's point on screen, fading over the layer's life. `none`: only hit-stop |
| `frames` | how many frames at 30 fps the frame shows on screen (1 to 3 reads as a hit), also while the layer's own hit-stop slows the clock |
| `strength` | how strong |
| `hitstop`, `hitstop_speed` | for `hitstop` s from the layer's start the effect's clock, and with it the characters, runs at `hitstop_speed` (0.05: almost frozen) |

`invert`, `ink` and `chroma` read the opaque scene and draw before the effect's layers, so the sparks and flashes stay
bright on top of the inverted or inked frame; `flash` and `burst` draw last. The full-screen styles (`flash`, `invert`,
`ink`) are for the stylized look; the realistic samples use `burst` and `chroma`.

Hit-stop slows the effect's clock while the effect plays (the web player, and frame-stepped captures; the forge's scoring captures play without it, `Instance.ignore_hitstop`). A seek shows the
effect at the time asked for, so held frames and clip strips are unchanged by it; `test_realistic.gd` checks that the
clock runs at the given speed for the given time and only then. Every layer type got a `time_scale()` that returns 1,
and the instance multiplies its step by the smallest one; with no hit-stop the step is exactly as before.

### `grade`

`fx/layers/fx_grade.gd`. While the layer lives the whole picture is graded: per channel
`out = gain * (in + lift * (1 - in)) ^ (1 / gamma)`, then `saturation` and `contrast`, blending in over `fade_in` s
and out over the last `fade_out` share of its life (`amount` at the peak). It goes through the environment's colour
correction (a 17^3 lookup table, rebuilt only when the blend moves by 0.05) and is put back as it was after the layer's
life and whenever the effect is removed (end of the loop, a restart, a seek), so nothing carries over.

Sample `effects/samples/realistic/realistic__impact_frames__fire`: on contact a two-frame burst of light at the
target's chest in the palette colour with 0.12 s of hit-stop and a dark vignette for 0.3 s after it, a chromatic split fading over 0.35 s and a cold, darker grade
for a second; under it a flare and hot streak sparks. Top: the same effect without the impact frames and the grade.

Honestly: the frames are meant to be seen for a twentieth of a second; in a strip they look much heavier than they
play. The grade in this sample is deliberately mild (cooler, less saturated); a strong grade is a matter of taste per
effect.

## Part 4: spin_strike rebuilt, and a stylized hero

### `realistic__spin_strike_aaa__lightning`

`spin_strike_full` of package 33 with the new tools (24 layers): the contact flare lower (intensity 4.5 -> 2.2), the
burst sparks thinner, faster and spread wider with white-hot cores and soft tails (`core`, `tail_fade`, 8 000 instead
of 12 000, intensity 1.6 -> 0.9), the swing sparks with cores, a shock ring at the target's chest and a ground ring
with a faint rim, a two-frame burst of light at the contact in the palette's light blue (not a full-screen flash) with 0.08 s of
hit-stop and a short dark vignette after it, a chromatic split fading over
0.3 s, a cool grade for 1.4 s (a little more contrast and saturation), a lit dust ring on the floor, a rim light from behind the performer, and a low, close
camera track (2.6 m, near eye height, turning slowly past the performer after contact). Played with that camera at the moments of package 33 (0.5 to 1.35 s; contact at 0.6 s), next to the video (1.25 to 3.75 s).
Top: the video; middle: `spin_strike_full` of package 33; bottom: the rebuild.

What changed against package 33: the white blob at contact is gone, and individual streaks stay readable through the
burst (0.66 and 0.72 s), which was the first gap package 33 listed. The flash frame and the colour split mark the hit
the way the video's overexposed contact frame does, and the ground ring's wavefront crosses the floor after it. What is
still missing: the figure (mannequins, not a costumed hero), the dense swirl band around the body, and thicker main
bolts.

Is it now close to the video? Honestly, no. It is closer than package 33: the camera is low and near, the contact no
longer whites out, the burst reads as light at the hit, and the frames after contact (0.95 to 1.35 s) have the right
ingredients (sparks drifting, bolts along the floor, rings). But side by side the video still wins clearly: its hero
is lit and fills the frame, its swirl band and bolts are thick and bright against a dark set, and our stage stays
grey-blue and evenly lit, with the ground bolts too busy. Closing that needs a darker set and a real character more
than new effect tools.

### `stylized__heavy_slam_aaa__fire`

`effects/samples/warrior_king__heavy_slam__fire` (a stylized-mobile effect, game camera, meadow) with a two-frame ink
frame in the palette's yellow and 0.1 s of hit-stop on the slam, a toon dust ring (3 steps, outline, in the palette's
earthy tone), and a ground shock ring with a rim. Top: the effect as it is; bottom: the
polished one.

Honestly: the ink frame and the hit-stop are the clear win here (the slam lands); the toon burst smoke that rose above the
cloud was removed after review (in frames 6 and 7 it read as flat grey cut-outs next to the shaded brown cloud), and
the dust ring now has an outline and an earthy tone, so it sits under the effect's own flipbook smoke, which still
dominates. Other layers' random picks shift when a layer is taken out (the flame sparks at 1.0 s), as with
any edit of a graph.

## Numbers for parts 2 to 4

Web player, same setup as part 1 (llvmpipe, 1280 x 720, `tools/test_web_realistic.cjs`; `FX_SAMPLES` now points it at
another folder, used for the stylized samples), one run, no load errors, no console errors or warnings:

| Sample | layers | frame ms |
|---|---|---|
| lit_smoke (new) | 4 | 134.7 |
| impact_frames (new) | 6 | 106.5 |
| glow_burst (package 32, for comparison) | 5 | 102.6 |
| spin_strike_aaa (new) | 23 | 178.3 |
| spin_strike_aaa without the grade | 22 | 169.5 |
| spin_strike_full (package 33) | 17 | 129.2 |
| stylized toon_smoke (new) | 2 | 101.1 |
| stylized heavy_slam_aaa (new) | 21 | 126.4 |
| stylized heavy_slam, the original | 18 | 95.2 |

Lit smoke costs about 30 ms here: every puff pixel is lit by each light, and puffs are large and overlap. The grade
costs about 9 ms while it plays (the lookup table is rebuilt in script when the blend moves). The rebuilt spin strike
costs about 40 % more than package 33's. The stylized hero costs about 30 % more than the original. Both run
on the CPU here, so these are comparisons, not frame times on a phone. On a phone, `min_tier` 2 on the smoke and the
grade keeps them to the high tier.

## Checks for parts 2 to 4

- `tools/check_graph.gd`: 115 effects, 0 differ; stored check 118 files, 0 differ.
- Stylized pixel identity after all four parts (the instance's clock now asks every layer for its `time_scale`):
  345 stage shots of the 115 stylized-mobile effects against main, 0 differ.
- `tools/test_realistic.gd` OK with the new cases (smoke birth over `emit_time`, back-to-front order, toon; impact
  frame duration, chroma fade, hit-stop on the clock for its time only; grade on while it plays, back after its life
  and when the effect is removed; the stylized samples load and play), 17 realistic samples. `tools/test_stage.gd`,
  `tools/test_characters.gd`, `tools/test_motion.gd` OK.
- `npm run typecheck`, `npm run lint`, `npm test` pass; `npm run e2e` 59 passed (with `GODOT_PATH` set, see part 1).

## Review follow-ups

- Realistic impact flash: new `burst` style (additive light at the contact point, falling off to the edges, then a
  short dark vignette); `realistic__impact_frames__fire` and `realistic__spin_strike_aaa__lightning` use it instead of
  the full-screen flash and ink. `test_realistic.gd` checks its timing, the vignette and that it adds light.
- `spin_strike_aaa`: low, close camera track and a rim light from behind the performer; contact flare, burst sparks
  and the grade toned down so the contact does not white out (strip above, next to the video).
- `heavy_slam_aaa`: toon burst smoke removed, dust ring outlined.
- Checks: stylized identity 345 of 345 shots identical to main; `check_graph.gd` 115/0, stored 118/0;
  `test_realistic.gd` OK; typecheck, lint, test pass; e2e 59 passed. Web player (llvmpipe, 1280 x 720, no console
  errors): spin_strike_aaa 165.8 ms (24 layers), spin_strike_full 136.4 ms, impact_frames 113.6 ms,
  heavy_slam_aaa 112.6 ms.

## Closing the gaps to the video: dark set, hero bolts, figure

Second round of review follow-ups, aimed at the gaps named above.

- **Dark set** (`fx/fx_look.gd` `DARK_SET`, `player.gd`). The realistic pack now defaults to the `dark` backdrop
  (`Stage.default_backdrop`; a graph's own `stage.backdrop` still wins). On it the floor is near-black and glossy, so the
  effect lights leave soft highlights on it, the backdrop is near-black, the sun and the ambient light drop to 0.3 and
  0.2, and a vignette darkens the frame's edges. The effect's own lights carry the scene. Stylized effects keep the
  meadow and render pixel-identical.
- **Hero bolts** (`lightning2`, off by default): `hot` draws a white-hot line down the core, `glow` a coloured glow
  pass between the core and the halo (`glow_at`, `glow_opacity`), and `branch_width` / `branch_taper` set the side
  bolts. spin_strike_aaa's main bolt is now 0.12 thick with `hot` 0.3 and `glow` 2; the floor bolts are fewer (6) and
  thicker.
- **Colour split**: `impact_frame` `max_px` caps the chroma split in pixels; the realistic samples use 1 px. The
  stylized split stays uncapped. The rainbow ghost on the sword in frame 4 also came from the shock ring's own `chroma`,
  which is now 0 in spin_strike_aaa.
- **Figure** (`fx/fx_mannequin.gd`): with the realistic pack the default fighter and target are built smooth (ellipsoid
  torso and head, tapered limbs, joints in the body's material) in a dark, slightly metallic material with a rim term,
  so the effect lights and the rim light model them. Same skeleton, moves and anchors; the stylized mannequin is unchanged.

Figure: the stylized mannequin (top) and the realistic figure on the dark set (bottom), before the effect and lit by
the effect's light:

Spin strike: the video (top), the version of PR 62 (middle), and this one (bottom):

Is it close to the video now? Closer in mood, still not close. The dark set, the thick white-cored bolts and the
figure lit by the effect give the same kind of picture: bright light against black, with the figures as silhouettes
modelled by the effect. What still separates them: the video's camera sits behind the hero, who fills a third of the
frame; its swirl band wraps the body as one dense, bright form, where ours is separate sparks and rings; the contact
burst (0.66 to 0.72 s) is still a large white blob of streaks; and our figures are smooth mannequins, not a costumed
character. The next steps are the framing (a camera track that follows the hero from behind) and a swirl band layer,
not more engine features.

Checks: stylized identity 345 of 345 stage shots identical to main; `check_graph.gd` 115/0, stored 118/0;
`test_realistic.gd` OK with new cases (dark set default and override, the realistic figure lit with a rim and the
stylized one toon, hero bolt passes drawn only when asked, chroma cap); `test_stage`, `test_characters`, `test_motion`
OK; typecheck, lint, test pass; e2e 59 passed. Web player (llvmpipe, 1280 x 720), all 18 realistic samples load with
no console errors or warnings; spin_strike_aaa 179.5 ms (24 layers), spin_strike_full 147.2 ms, the other samples 108
to 141 ms.

## Hero framing, swirl band, shaped contact burst

Third round, on what the previous section left open.

- **Readable figures on the dark set.** A cool back light (`DARK_SET` `rim`, 1.2, light blue) from behind and above
  the stage, which skips the floor (its cull mask leaves out the ground layer), and a cool ambient. The figures' edges
  read against the black before the effect lights them, and the floor stays black.
- **Hero camera from behind.** spin_strike_aaa's camera track now sits behind and above the performer (yaw -72 to -48,
  pitch 16 to 20, 2.4 to 3.1 m, fov 50) and looks past them at the target, as in the video.
- **Swirl band.** Two arcs around the performer: a soft sheet of light (0.5 wide, low intensity) and 22 fine strands
  over it. New `trail` field `copy_jitter` (0 to 1, off by default) varies each copy's lag, height, radius and width,
  so the strands read as a band of light rather than parallel lines.
- **Shaped contact burst.** The white blob is replaced by: a hot core (the flare, 0.1 s, about 3 frames), 160 fast
  radial streaks that stop within a quarter second, the shock ring brighter and shorter (rim 0.6, 0.3 s), and the
  2 500 drifting sparks starting 0.06 s after contact instead of at it.

Spin strike: the video (top), PR 63's version (middle), this one (bottom):

Figure on the dark set before the effect (bottom row, left) now has cool edges; top row: stylized mannequin.

Honestly: the composition is now the video's (the hero's back in the foreground, the target beyond, the band and the
bolts around them), and the contact reads as a shaped hit rather than a blob. Still missing: the video's band is a
continuous glowing ribbon with a bright leading edge that wraps the body tightly at the waist, ours is thinner and
wider; its ground is lit by the effect across the whole floor where ours shows mostly the magic circle; the figure is
still a mannequin; and after 0.95 s our camera pulls back and the hero gets small, where the video stays close.

Checks: stylized identity 345 of 345 identical; `check_graph.gd` 115/0, stored 118/0; `test_realistic.gd` OK (new
case: `copy_jitter` varies the strands); `test_stage`, `test_characters`, `test_motion` OK; typecheck, lint, test
pass; e2e 59 passed. Web player (llvmpipe, 1280 x 720), all 17 realistic samples with no console errors or warnings:
spin_strike_aaa 165.4 ms (26 layers), spin_strike_full 135.1 ms, the others 100 to 141 ms. (The previous section's
"18 realistic samples" should read 17.)

## Wide swirl, full contact burst, pull-back

Fourth round, sample only (`realistic__spin_strike_aaa__lightning`; no engine change):

- **Swirl** (video frames 2 to 5): the band is now a wide, nearly flat ellipse at hip height around the hero (radius
  1.6 m, centre 0.6 m up, tilt 4 and -3 degrees), a full turn long with less erosion, the strands brighter (2.0) and
  closer together; the camera starts at 3 m so the hero stands inside it.
- **Contact** (video frame 3): 600 radial streaks at 25 to 45 m/s instead of 160, a bigger hot core (flare 2.0 m,
  0.12 s), and the burst bloom stronger and wider (strength 1.3, falloff 0.4). The burst now fills most of the frame.
- **Pull-back**: a camera key 0.3 s after contact, then out to 5.6 m and 30 degrees up by 1.0 s after contact, so the
  aftermath frames show the whole rune ring and the floor bolts.
- **Calmer wind-up**: the floor ring bolts before contact go from 4 + 7 to 2 + 3, thinner and less bright.

Spin strike: the video (top), PR 64's version (middle), this one (bottom):

Honestly: the beats now line up with the video (calm wind-up, a hit that fills the frame, the aftermath seen whole).
Still apart: the video's swirl is a solid, bright ellipse during the wind-up frames; ours only reads as a full ring
from 0.72 s (frames 5 and 6), and before that shows as an arc on one side, because the trail draws the last turn of the
motion and the band starts with the wind-up. Its floor is lit across, ours mostly at the ring and where bolts cross.
And the figures are still mannequins.

Checks: only the sample changed since the previous round's full run. `check_graph.gd` 115/0, stored 118/0;
`test_realistic.gd` OK; stylized identity unchanged (no engine file changed). Web player (llvmpipe, 1280 x 720), no
console errors or warnings: spin_strike_aaa 166.6 ms (26 layers), spin_strike_full 134.0 ms.

## Solid swirl band, mixed sparks, softer floor glint

Fifth round.

- **Swirl band through the wind-up** (video frames 2 to 5). New `trail` field `tail_alpha` (0 to 1, off by default):
  the alpha at the trail's tail, so a trail can stay solid along its whole length. spin_strike_aaa's band now draws one
  full turn (`window` 0.2 s at 5 turns per second, `tail_alpha` 0.7): it sweeps open along the spin from the wind-up and
  is a closed, bright ring from about 0.55 s on, through the contact.
- **After-contact sparks, fewer dots** (review note: realistic leaned on small round dots). The drifting sparks
  are now long streaks that keep their stretch when slow (1 000, `stretch` 12 from 3 m/s, soft tails), the path sparks
  likewise (1 200, `stretch` 8 from 2 m/s), plus 18 big soft glints with white cores, and the embers flicker. New
  `spark_field` / `embers` fields `flicker` and `flicker_rate`: each particle's brightness flickers as it drifts, as a
  pure function of its position, so held frames stay the same. Dots remain only as the far, slow end of the embers.
  The shape library (shards, chunks, wisps) is not in yet; these layers are the place to use it when it lands.
- **Floor glint**: the dark set's floor is less glossy (`DARK_SET` roughness 0.45, specular 0.4) and the contact light
  reaches 5 m instead of 8 and fades faster, so the reflection under the hit is a small soft glow, not a white puddle.

Spin strike: the video (top), PR 66's version (middle), this one (bottom):

Honestly: the wind-up now reads like the video's (a bright ellipse around the hero from frame 2), and the aftermath
is streaks and glints instead of a field of dots. Still apart: the band is brighter and busier than the video's at
contact, where the video lets the hit dominate; the figures are mannequins; and the sparks are still procedural quads,
not painted shapes.

Checks: stylized identity 345 of 345 identical; `check_graph.gd` 115/0, stored 118/0; `test_realistic.gd` OK (new
cases: flicker reaches the spark shader only when asked, `tail_alpha` keeps the tail visible); `test_stage`,
`test_characters`, `test_motion` OK; typecheck, lint, test pass; e2e 59 passed. Web player (llvmpipe, 1280 x 720), all
17 realistic samples with no console errors or warnings. This run's machine was slower across the board
(spin_strike_full 201.6 ms against 134 ms before): spin_strike_aaa 205.6 ms (27 layers), about the same as
spin_strike_full in the same run.

Sixth round.

- **Painted shapes after contact.** The after-contact sparks now come from the shape library through four `sparks`
  layers: 70 `lib_shape_spark` streaks stretched along their motion, 10 camera-facing `lib_shape_flare` glints, 45
  `lib_shape_ember` embers cycling through their cells (`cell_rate` 12) and 8 `lib_shape_arc` arcs crackling where the
  blade lands. The procedural fields stay as the fine fill, cut back (sparks 600 and 700, embers 250), so the shapes
  carry the read.
- **Band colour.** The band is three trails: a soft blue sheet, 22 jittered strands that take the saturated blue edge,
  and a new thin white core (3 copies, `width` 0.03). The centre stays white, the edges and outer strands are blue.
  Measured on the strip below over the band region at frames 2 to 5: about 20 % darker and about 45 % more saturated
  than PR 70's.
- **Exemplar.** The realistic spin strike exemplar is rebuilt from this sample (35 layers, keeping its darken disc,
  dust ring and shock ring, taking the sample's camera), so the gallery and the AI see the same treatment. Its card and
  its gallery clip are updated.

Spin strike: the video (top), PR 70's version (middle), this one (bottom):

The exemplar: the video (top), the previous exemplar (middle), the new one (bottom):

Honestly: the band now has a white core with blue edges, close to the video's, and the aftermath is painted streaks,
flares and embers. Still apart: the contact burst is whiter and wider than the video's; the figures are mannequins;
and the floor is not lit across its whole width.

Checks: no engine change this round. Stylized identity 345 of 345 identical; `check_graph.gd` 115/0, stored 118/0;
`test_realistic`, `test_stage`, `test_characters`, `test_motion` OK; schema unchanged; typecheck, lint, test pass; e2e
61 passed (the gallery test needed the regenerated exemplar clip). Web player (llvmpipe, 1280 x 720), all 17 realistic
samples with no console errors or warnings: spin_strike_aaa 216.8 ms (32 layers) against spin_strike_full 209.9 ms in
the same run.

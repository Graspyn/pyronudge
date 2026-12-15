---
title: Blossom of flame (anime)
kind: area_fire
style: anime
role: area
move: cast
palette: anime_fire
peak: 11
words: area, fire, flame pillar, eruption, blaze, inferno, fire circle
---
# Blossom of flame (anime)

**Read.** Flame tongues lick up round the target, then the ground bursts into a blossom of cel fire: a tall flame body in three hard tones with a dark edge, a ring of fire bursts and two curled ribbons of flame light, petals and sparks thrown up, and a cel smoke puff when it burns out.

**Beats.** 0.35 s before release: a flame flickers in the hand and small tongues lick up from the ground. Release: the fire bursts, the hit frame, 70 ms hitstop. After: the bursts burn down from the edges, the ribbons unwind and the smoke puff rolls up.

**Tune.** The fire is the cel flipbooks `lib_cel_fire_loop` (the body, looping) and `lib_cel_fire_burst` (the bursts) on sprites with grid [6, 6] and frames 36; `fb_rate` steps them like hand-drawn frames. The ribbons are `slash` layers with `curl`. No glyph seal: the fire itself is the shape.

**Layer budget.** 17 layers: 5 sprite, 2 slash, 2 sparks, 1 impact_frame, 1 shake, 1 ground_mark, 1 spark_field, 1 sweep, 1 light, 1 distort, 1 grade. Library textures: lib_cel_fire_loop, lib_cel_fire_burst, lib_anime_petal, lib_anime_spark, lib_cel_smoke_puff, lib_noise_streaks.

**Why it works.** The anime pack (spec 92a, docs/anime-look.md): cel-shaded shapes in two or three hard tone steps, white-hot cores grading into the fire colour (palette `anime_fire`), soft bloom on the cores only, no speed lines or ink. The finish adds a burn mark that glows and chars under the fire, a ring of hot streaks with white cores, three spiral ribbons of flame light winding up, an orange light and a heat shimmer.

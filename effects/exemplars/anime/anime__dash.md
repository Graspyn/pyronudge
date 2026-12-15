---
title: Flame step cut (anime)
kind: dash
style: anime
role: strike
move: strike_light
palette: anime_fire
peak: 10
words: dash, dash strike, step, rush, blink, fire dash, flame
---
# Flame step cut (anime)

**Read.** A fire step-through: two long streaks of flame light cut along the path, a trail of cel fire bursts left on the ground behind the dash and a fire pop on the target.

**Beats.** The dash: the streaks cut through in a few frames and the bursts flare up one after the other along the path. Contact: the fire pop, sparks, the hit frame. After: the bursts burn down.

**Tune.** `slash` layers for the streaks; `lib_cel_fire_burst` sprites on the path, started one after the other, and `lib_cel_fire_pop` on the target (grid [6, 6], frames 36).

**Layer budget.** 15 layers: 5 sprite, 2 slash, 2 spark_field, 1 sparks, 1 impact_frame, 1 shake, 1 light, 1 distort, 1 grade. Library textures: lib_cel_fire_burst, lib_anime_spark, lib_ring_shock.

**Why it works.** The anime pack (spec 92a, docs/anime-look.md): cel-shaded shapes in two or three hard tone steps, white-hot cores grading into the fire colour (palette `anime_fire`), soft bloom on the cores only, no speed lines or ink. The finish adds a burst of speed streaks along the dash, a spray of streaks and a thin shock ring at the target, a bend and a short light.

---
title: Gust slash (anime)
kind: light_hit
style: anime
role: strike
move: strike_light
palette: anime_wind
peak: 10
words: light hit, quick slash, wind slash, gust, leaves
---
# Gust slash (anime)

**Read.** A quick gust slash: a thin crescent of wind light snaps across the target, one hit star and a cel wind swirl where it lands, leaves blown off.

**Beats.** Contact: the crescent, the star, the hit frame. After: the swirl turns and unwinds, the leaves blow away.

**Tune.** The swirl is the cel flipbook `lib_cel_wind_swirl`; the one `glint` is the hit star (where a glint belongs).

**Layer budget.** 10 layers: 2 slash, 1 glint, 1 sprite, 1 sparks, 1 impact_frame, 1 shake, 1 spark_field, 1 light, 1 grade. Library textures: lib_cel_wind_swirl, lib_anime_leaf.

**Why it works.** The anime pack (spec 92a, docs/anime-look.md): cel-shaded shapes in two or three hard tone steps, white-hot cores grading into the wind colour (palette `anime_wind`), soft bloom on the cores only, no speed lines or ink. The finish adds a spray of streaks off the hit and a short light on the target.

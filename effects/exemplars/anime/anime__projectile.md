---
title: Thunder bolt shot (anime)
kind: projectile
style: anime
role: shot
move: shoot
palette: anime_lightning
peak: 10
words: projectile, bolt, shot, thunder ball, lightning orb, zap
---
# Thunder bolt shot (anime)

**Read.** A crackling violet orb flies from the hand with a thin bolt snapping along its path, and bursts on the target into a cel electric burst with forks of lightning, sparks and a crackle of tiny sparks clinging round the hit.

**Beats.** Release: the orb flies. Hit: the burst, the forks, the hit frame. After: the sparks fade, the crackle lingers a moment.

**Tune.** A `projectile` with a `lightning2` along its path; the hit is `lib_cel_electric_burst` (grid [6, 6], frames 36).

**Layer budget.** 13 layers: 2 lightning2, 2 sprite, 2 sparks, 1 projectile, 1 impact_frame, 1 shake, 1 spark_field, 1 light, 1 distort, 1 grade. Library textures: lib_cel_electric_burst, lib_anime_spark, lib_ring_shock.

**Why it works.** The anime pack (spec 92a, docs/anime-look.md): cel-shaded shapes in two or three hard tone steps, white-hot cores grading into the lightning colour (palette `anime_lightning`), soft bloom on the cores only, no speed lines or ink. The finish adds a spray of flickering streaks, a thin shock ring, a flickering light and a camera-facing bend at the hit.

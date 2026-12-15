---
title: Tide ward (anime)
kind: shield_block
style: anime
role: buff
move: block
palette: anime_water
peak: 9
words: shield, block, guard, parry, barrier, ward, water shield
---
# Tide ward (anime)

**Read.** Water snaps up in front of the guard as a wall of turning cel water ribbons; the incoming blow lands on it in a cel splash with droplets and bubbles.

**Beats.** Just before contact: the ribbons whip up into a wall. Contact: the splash, the hit frame. After: the water falls away.

**Tune.** The wall is `lib_cel_water_ribbon` sprites (big enough to cover the body) and a `slash` ring; the splash is `lib_cel_splash`. No seal.

**Layer budget.** 13 layers: 3 sprite, 2 sparks, 1 slash, 1 impact_frame, 1 shake, 1 mesh, 1 spark_field, 1 light, 1 distort, 1 grade. Library textures: lib_cel_water_ribbon, lib_cel_splash, lib_anime_droplet, lib_anime_bubble, lib_hex_shield.

**Why it works.** The anime pack (spec 92a, docs/anime-look.md): cel-shaded shapes in two or three hard tone steps, white-hot cores grading into the water colour (palette `anime_water`), soft bloom on the cores only, no speed lines or ink. The finish adds a hex dome of light round the guard, a spray of streaks, a short light and a camera-facing bend at the hit.

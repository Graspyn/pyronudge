---
title: Tidal beam (anime)
kind: beam
style: anime
role: shot
move: cast
palette: anime_water
peak: 11
words: beam, water beam, ray, stream, hydro, tidal
---
# Tidal beam (anime)

**Read.** Water gathers in the hand as cel ribbons of water, then a clean stream of blue light pours into the target, where a cel splash crowns up with droplets and bubbles and a curl of water light round the feet.

**Beats.** Before release: the water ribbons curl round the hand. Release: the beam, the hit frame. After: the splash crowns and falls, droplets and bubbles scatter.

**Tune.** The beam is a `beam` layer from the hand to the target; the water is the cel flipbooks `lib_cel_water_ribbon` and `lib_cel_splash` (grid [6, 6], frames 36). No seal under the hand.

**Layer budget.** 15 layers: 3 sprite, 2 sparks, 2 spark_field, 1 beam, 1 slash, 1 impact_frame, 1 shake, 1 sweep, 1 light, 1 distort, 1 grade. Library textures: lib_cel_water_ribbon, lib_cel_splash, lib_anime_droplet, lib_anime_bubble, lib_noise_streaks.

**Why it works.** The anime pack (spec 92a, docs/anime-look.md): cel-shaded shapes in two or three hard tone steps, white-hot cores grading into the water colour (palette `anime_water`), soft bloom on the cores only, no speed lines or ink. The finish adds streaks spiralling into the hand before release, two thin ribbons of water light coiling round the beam, a spray of streaks and a bend at the target and a light on the hit.

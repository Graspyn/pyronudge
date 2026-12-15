---
title: Ice area burst (pixel art)
kind: area_ice
style: pixel
role: area
move: cast
palette: frost
peak: 13
words: ice frost freeze area burst nova crystals aoe pixel retro 8-bit
---
# Ice area burst (pixel art)

**What.** A burst of ice under the target: crystals grow out of the ground and shatter. Drawn in the pixel art look.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.5 s of 1.8 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 15 layers: 5 sprite, 4 sparks, 1 crystals, 1 grade, 1 impact_frame, 1 shake, 1 smoke, 1 stylize. Library textures: lib_shape_crystal_toon, lib_shape_ice_toon, lib_spark_star4.

**Why it works.** It is `stylized__area_ice` (its timing, stage and layers) put in the pixel art pack with `use_exemplar` and `stylePack`: pixel art: the picture in blocks of 4 screen pixels, few colour steps with an ordered dither, hard two-step shading. No extra layers: the pixel blocks, five colour steps and the Bayer dither do the work. The pack turns an ink impact frame into a one-frame flash, because a two-tone frame dithered into a flat orange screen. Palette `frost` instead of the pack's `retro`, which suits the kind better.

**Pack.** Grade saturation 1.15, contrast 1.08; stylize pass `pixel` 4, `levels` 5, `dither` 0.6.

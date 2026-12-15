---
title: Torch (pixel art)
kind: torch
style: pixel
role: area
move: 
palette: fire
peak: 10
words: torch brazier sconce flame fire light ambient loop pixel retro 8-bit
---
# Torch (pixel art)

**What.** A standing torch burning in a loop: flame, embers, a light pool and thin smoke. Drawn in the pixel art look.

**Move.** No characters: an effect of the place, made to loop. Impact at 0 s of 2.4 s; layers are timed in seconds from the start.

**Layer budget.** 10 layers: 3 sprite, 2 smoke, 2 sparks, 1 grade, 1 mesh, 1 stylize. Library textures: lib_shape_ember_toon.

**Why it works.** It is `stylized__torch` (its timing, stage and layers) put in the pixel art pack with `use_exemplar` and `stylePack`: pixel art: the picture in blocks of 4 screen pixels, few colour steps with an ordered dither, hard two-step shading. No extra layers: the pixel blocks, five colour steps and the Bayer dither do the work. The pack turns an ink impact frame into a one-frame flash, because a two-tone frame dithered into a flat orange screen. Palette `fire` instead of the pack's `retro`, which suits the kind better.

**Pack.** Grade saturation 1.15, contrast 1.08; stylize pass `pixel` 4, `levels` 5, `dither` 0.6.

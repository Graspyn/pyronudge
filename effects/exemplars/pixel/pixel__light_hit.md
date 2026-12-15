---
title: Light sword hit (pixel art)
kind: light_hit
style: pixel
role: strike
move: strike_light
palette: retro
peak: 10
words: light hit sword slash quick melee strike pixel retro 8-bit
---
# Light sword hit (pixel art)

**What.** A quick one-handed sword hit on the target's chest. Drawn in the pixel art look.

**Move.** The default humanoid's `strike_light` (contact 0.29 s into the move), the target plays `hit_light`. Impact at 0.35 s of 0.9 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 12 layers: 5 sprite, 3 sparks, 1 grade, 1 impact_frame, 1 stylize, 1 trail. Library textures: lib_shape_flare_toon.

**Why it works.** It is `stylized__light_hit` (its timing, stage and layers) put in the pixel art pack with `use_exemplar` and `stylePack`: pixel art: the picture in blocks of 4 screen pixels, few colour steps with an ordered dither, hard two-step shading. No extra layers: the pixel blocks, five colour steps and the Bayer dither do the work. The pack turns an ink impact frame into a one-frame flash, because a two-tone frame dithered into a flat orange screen. Palette `retro` (the pack's own).

**Pack.** Grade saturation 1.15, contrast 1.08; stylize pass `pixel` 4, `levels` 5, `dither` 0.6.

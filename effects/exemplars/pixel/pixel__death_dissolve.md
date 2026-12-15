---
title: Death poof (pixel art)
kind: death_dissolve
style: pixel
role: hit
move: knockdown
palette: shadow
peak: 10
words: death dies dying dissolve vanish despawn poof soul ash pixel retro 8-bit
---
# Death poof (pixel art)

**What.** A defeated unit falls; when it lands it vanishes in a poof of purple smoke, ash drifts up and its soul rises. Drawn in the pixel art look.

**Move.** No performer; the target plays `knockdown` (contact at the start, the body lands 0.5 s later). Impact at 0.3 s of 2.2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 12 layers: 5 sprite, 2 smoke, 2 sparks, 1 grade, 1 shake, 1 stylize. Library textures: lib_rune_ring, lib_shape_ash_toon, lib_shape_wisp_toon.

**Why it works.** It is `stylized__death_dissolve` (its timing, stage and layers) put in the pixel art pack with `use_exemplar` and `stylePack`: pixel art: the picture in blocks of 4 screen pixels, few colour steps with an ordered dither, hard two-step shading. No extra layers: the pixel blocks, five colour steps and the Bayer dither do the work. The pack turns an ink impact frame into a one-frame flash, because a two-tone frame dithered into a flat orange screen. Palette `shadow` instead of the pack's `retro`, which suits the kind better.

**Pack.** Grade saturation 1.15, contrast 1.08; stylize pass `pixel` 4, `levels` 5, `dither` 0.6.

---
title: Coin pickup (pixel art)
kind: pickup
style: pixel
role: buff
move: idle
palette: gold
peak: 7
words: pickup pick up collect loot coin gain reward pixel retro 8-bit
---
# Coin pickup (pixel art)

**What.** A coin bobbing on the ground glints, flies to the character in an arc and pops with a star and coins. Drawn in the pixel art look.

**Move.** The default humanoid's `idle` (no event (loop)), no target. Impact at 0.55 s of 1.6 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 11 layers: 6 sprite, 2 sparks, 1 grade, 1 projectile, 1 stylize.

**Why it works.** It is `stylized__pickup` (its timing, stage and layers) put in the pixel art pack with `use_exemplar` and `stylePack`: pixel art: the picture in blocks of 4 screen pixels, few colour steps with an ordered dither, hard two-step shading. No extra layers: the pixel blocks, five colour steps and the Bayer dither do the work. The pack turns an ink impact frame into a one-frame flash, because a two-tone frame dithered into a flat orange screen. Palette `gold` instead of the pack's `retro`, which suits the kind better.

**Pack.** Grade saturation 1.15, contrast 1.08; stylize pass `pixel` 4, `levels` 5, `dither` 0.6.

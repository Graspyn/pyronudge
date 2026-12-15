---
title: Fire projectile (pixel art)
kind: projectile
style: pixel
role: shot
move: shoot
palette: retro
peak: 9
words: projectile fireball bolt shot missile throw impact pixel retro 8-bit
---
# Fire projectile (pixel art)

**What.** A fire bolt thrown from the hand that bursts on the target. Drawn in the pixel art look.

**Move.** The default humanoid's `shoot` (release 0.45 s into the move), the target plays `hit_light`. Impact at 0.5 s of 1.4 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 16 layers: 7 sprite, 3 sparks, 1 grade, 1 impact_frame, 1 projectile, 1 shake, 1 smoke, 1 stylize. Library textures: lib_pt_flame_tongue, lib_shape_debris_toon, lib_sim_fire_body_toon.

**Why it works.** It is `stylized__projectile` (its timing, stage and layers) put in the pixel art pack with `use_exemplar` and `stylePack`: pixel art: the picture in blocks of 4 screen pixels, few colour steps with an ordered dither, hard two-step shading. No extra layers: the pixel blocks, five colour steps and the Bayer dither do the work. The pack turns an ink impact frame into a one-frame flash, because a two-tone frame dithered into a flat orange screen. Palette `retro` (the pack's own).

**Pack.** Grade saturation 1.15, contrast 1.08; stylize pass `pixel` 4, `levels` 5, `dither` 0.6.

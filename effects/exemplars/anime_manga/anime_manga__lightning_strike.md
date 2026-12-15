---
title: Lightning from above (anime manga)
kind: lightning_strike
style: anime_manga
role: area
move: cast
palette: lightning
peak: 15
words: lightning strike bolt from above sky thunder storm call anime manga
---
# Lightning from above (anime manga)

**What.** A bolt from the sky onto the target, with ground arcs and a scorch. Drawn in the manga panel look (the anime_manga pack, the first anime look).

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.5 s of 1.4 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 18 layers: 9 sprite, 2 lightning2, 2 sparks, 1 grade, 1 impact_frame, 1 shake, 1 smoke, 1 stylize. Library textures: lib_ink_burst, lib_pt_crater_crack, lib_speed_lines.

**Why it works.** It is `stylized__lightning_strike` (its timing, stage and layers) put in the anime_manga pack with `use_exemplar` and `stylePack`: cel-shaded: flat two-step colour with ink outlines, smears on the swing, speed lines and a two-frame ink impact frame on the hit. On the hit it adds procedural speed lines (`lib_speed_lines`, 6.5 to 8 m, on top, 0.28 s) and a black ink burst behind the flash (`lib_ink_burst`, the dark end of the ramp); the swing smear and the two-frame ink impact frame come from the stylized exemplar. Palette `lightning` instead of the pack's `sunburst`, which suits the kind better.

**Pack.** Grade saturation 1.25, contrast 1.12; stylize pass `edges` 0.85, `edge_threshold` 0.16, `levels` 6.

---
title: Heavy ground slam (anime manga)
kind: heavy_slam
style: anime_manga
role: strike
move: strike_heavy
palette: sunburst
peak: 16
words: heavy slam ground smash hammer crater stomp anime manga
---
# Heavy ground slam (anime manga)

**What.** A two-handed overhead blow that hits the ground in front of the target. Drawn in the manga panel look (the anime_manga pack, the first anime look).

**Move.** The default humanoid's `strike_heavy` (contact 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.55 s of 1.6 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 18 layers: 8 sprite, 3 sparks, 2 smoke, 1 grade, 1 impact_frame, 1 shake, 1 stylize, 1 trail. Library textures: lib_ink_burst, lib_pt_crater_crack, lib_pt_rock_chunk, lib_shape_rock_toon, lib_speed_lines.

**Why it works.** It is `stylized__heavy_slam` (its timing, stage and layers) put in the anime_manga pack with `use_exemplar` and `stylePack`: cel-shaded: flat two-step colour with ink outlines, smears on the swing, speed lines and a two-frame ink impact frame on the hit. On the hit it adds procedural speed lines (`lib_speed_lines`, 6.5 to 8 m, on top, 0.28 s) and a black ink burst behind the flash (`lib_ink_burst`, the dark end of the ramp); the swing smear and the two-frame ink impact frame come from the stylized exemplar. Palette `sunburst` (the pack's own).

**Pack.** Grade saturation 1.25, contrast 1.12; stylize pass `edges` 0.85, `edge_threshold` 0.16, `levels` 6.

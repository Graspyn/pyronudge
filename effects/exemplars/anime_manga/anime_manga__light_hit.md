---
title: Light sword hit (anime manga)
kind: light_hit
style: anime_manga
role: strike
move: strike_light
palette: sunburst
peak: 12
words: light hit sword slash quick melee strike anime manga
---
# Light sword hit (anime manga)

**What.** A quick one-handed sword hit on the target's chest. Drawn in the manga panel look (the anime_manga pack, the first anime look).

**Move.** The default humanoid's `strike_light` (contact 0.29 s into the move), the target plays `hit_light`. Impact at 0.35 s of 0.9 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 14 layers: 7 sprite, 3 sparks, 1 grade, 1 impact_frame, 1 stylize, 1 trail. Library textures: lib_ink_burst, lib_shape_flare_toon, lib_speed_lines.

**Why it works.** It is `stylized__light_hit` (its timing, stage and layers) put in the anime_manga pack with `use_exemplar` and `stylePack`: cel-shaded: flat two-step colour with ink outlines, smears on the swing, speed lines and a two-frame ink impact frame on the hit. On the hit it adds procedural speed lines (`lib_speed_lines`, 6.5 to 8 m, on top, 0.28 s) and a black ink burst behind the flash (`lib_ink_burst`, the dark end of the ramp); the swing smear and the two-frame ink impact frame come from the stylized exemplar. Palette `sunburst` (the pack's own).

**Pack.** Grade saturation 1.25, contrast 1.12; stylize pass `edges` 0.85, `edge_threshold` 0.16, `levels` 6.

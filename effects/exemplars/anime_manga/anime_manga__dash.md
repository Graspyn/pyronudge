---
title: Dash strike (anime manga)
kind: dash
style: anime_manga
role: strike
move: strike_light
palette: sunburst
peak: 10
words: dash rush lunge charge dash-strike speed blink anime manga
---
# Dash strike (anime manga)

**What.** A fast rush forward that ends in a strike. Drawn in the manga panel look (the anime_manga pack, the first anime look).

**Move.** The default humanoid's `strike_light` (contact 0.29 s into the move), the target plays `hit_light`. Impact at 0.45 s of 0.9 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 14 layers: 6 sprite, 2 trail, 1 grade, 1 impact_frame, 1 shake, 1 smoke, 1 sparks, 1 stylize. Library textures: lib_ink_burst, lib_speed_lines.

**Why it works.** It is `stylized__dash` (its timing, stage and layers) put in the anime_manga pack with `use_exemplar` and `stylePack`: cel-shaded: flat two-step colour with ink outlines, smears on the swing, speed lines and a two-frame ink impact frame on the hit. On the hit it adds procedural speed lines (`lib_speed_lines`, 6.5 to 8 m, on top, 0.28 s) and a black ink burst behind the flash (`lib_ink_burst`, the dark end of the ramp); the swing smear and the two-frame ink impact frame come from the stylized exemplar. Palette `sunburst` (the pack's own).

**Pack.** Grade saturation 1.25, contrast 1.12; stylize pass `edges` 0.85, `edge_threshold` 0.16, `levels` 6.

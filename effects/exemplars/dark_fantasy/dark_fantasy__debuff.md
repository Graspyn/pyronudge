---
title: Curse debuff (dark fantasy)
kind: debuff
style: dark_fantasy
role: area
move: cast
palette: soulfire
peak: 12
words: debuff curse hex weaken doom shadow drain dark fantasy grim gothic
---
# Curse debuff (dark fantasy)

**What.** A curse on the target: a glowing rune ring descends, dark wisps rise and spiral round the body, floor arcs crawl. Drawn in the dark fantasy look.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_light`. Impact at 0.6 s of 2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 13 layers: 2 sprite, 1 distort, 1 flare, 1 grade, 1 impact_frame, 1 light, 1 lightning2, 1 shake, 1 smoke, 1 spark_field, 1 sparks, 1 stylize. 900 GPU particles. Library textures: lib_glow_soft, lib_rune_ring, lib_shape_wisp, lib_sim_wisp.

**Why it works.** It is `realistic__debuff` (its timing, stage and layers) put in the dark fantasy pack with `use_exemplar` and `stylePack`: grim and heavy on the dark set: crushed shadows, drained colour with one sickly glow, thin black ink on the edges and film grain. A turning rune ring (`lib_rune_ring`, additive) on the ground under the hit; the grade crushes the shadows and drains everything but the one glowing colour. Palette `soulfire` (the pack's own).

**Pack.** Grade saturation 0.72, contrast 1.22; stylize pass `edges` 0.45, `edge_threshold` 0.22, `grain` 0.16, `boil` 12.

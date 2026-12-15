---
title: Heavy ground slam (dark fantasy)
kind: heavy_slam
style: dark_fantasy
role: strike
move: strike_heavy
palette: shadow
peak: 16
words: heavy slam ground smash hammer crater stomp dark fantasy grim gothic
---
# Heavy ground slam (dark fantasy)

**What.** A two-handed overhead blow that hits the ground in front of the target. Drawn in the dark fantasy look.

**Move.** The default humanoid's `strike_heavy` (contact 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.55 s of 2.1 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 18 layers: 5 sprite, 3 sparks, 1 debris, 1 flare, 1 grade, 1 ground_mark, 1 hitflash, 1 light, 1 shake, 1 spark_field, 1 stylize, 1 trail. 700 GPU particles. Library textures: lib_ring_shock, lib_rune_ring, lib_scorch_ring, lib_shape_debris, lib_shape_rock, lib_shape_wisp, lib_sim_smoke_puff, lib_trail_wispy.

**Why it works.** It is `realistic__heavy_slam` (its timing, stage and layers) put in the dark fantasy pack with `use_exemplar` and `stylePack`: grim and heavy on the dark set: crushed shadows, drained colour with one sickly glow, thin black ink on the edges and film grain. A turning rune ring (`lib_rune_ring`, additive) on the ground under the hit; the grade crushes the shadows and drains everything but the one glowing colour. Palette `shadow` instead of the pack's `soulfire`, which suits the kind better.

**Pack.** Grade saturation 0.72, contrast 1.22; stylize pass `edges` 0.45, `edge_threshold` 0.22, `grain` 0.16, `boil` 12.

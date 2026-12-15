---
title: Fire weapon enchant (dark fantasy)
kind: weapon_enchant
style: dark_fantasy
role: strike
move: strike_light
palette: soulfire
peak: 13
words: enchant imbue infuse weapon blade sword fire flaming dark fantasy grim gothic
---
# Fire weapon enchant (dark fantasy)

**What.** Fire runs along the blade with embers and a flickering light, then the burning swing hits. Drawn in the dark fantasy look.

**Move.** The default humanoid's `strike_light` (contact 0.29 s into the move), the target plays `hit_light`. Impact at 1 s of 1.9 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 17 layers: 4 sprite, 2 light, 1 distort, 1 flare, 1 grade, 1 impact_frame, 1 mesh, 1 shake, 1 smoke, 1 spark_field, 1 sparks, 1 stylize, 1 trail. 1,400 GPU particles. Library textures: lib_glow_soft, lib_noise_streaks, lib_pt_impact_flash, lib_rune_ring, lib_shape_ember, lib_sim_explosion, lib_sim_smoke_puff, lib_trail_wispy.

**Why it works.** It is `realistic__weapon_enchant` (its timing, stage and layers) put in the dark fantasy pack with `use_exemplar` and `stylePack`: grim and heavy on the dark set: crushed shadows, drained colour with one sickly glow, thin black ink on the edges and film grain. A turning rune ring (`lib_rune_ring`, additive) on the ground under the hit; the grade crushes the shadows and drains everything but the one glowing colour. Palette `soulfire` (the pack's own).

**Pack.** Grade saturation 0.72, contrast 1.22; stylize pass `edges` 0.45, `edge_threshold` 0.22, `grain` 0.16, `boil` 12.

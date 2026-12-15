---
title: Death dissolve (dark fantasy)
kind: death_dissolve
style: dark_fantasy
role: hit
move: knockdown
palette: soulfire
peak: 10
words: death dies dying dissolve disintegrate vanish ash soul dark fantasy grim gothic
---
# Death dissolve (dark fantasy)

**What.** A fallen body burns away into glowing ash that drifts up, with a rising soul wisp and a scorch. Drawn in the dark fantasy look.

**Move.** No performer; the target plays `knockdown` (contact at the start, the body lands 0.5 s later). Impact at 0.3 s of 2.2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 11 layers: 3 sprite, 1 distort, 1 grade, 1 ground_mark, 1 light, 1 smoke, 1 spark_field, 1 sparks, 1 stylize. 2,400 GPU particles. Library textures: lib_pt_impact_flash, lib_rune_ring, lib_shape_ash, lib_sim_wisp, lib_wisp.

**Why it works.** It is `realistic__death_dissolve` (its timing, stage and layers) put in the dark fantasy pack with `use_exemplar` and `stylePack`: grim and heavy on the dark set: crushed shadows, drained colour with one sickly glow, thin black ink on the edges and film grain. A turning rune ring (`lib_rune_ring`, additive) on the ground under the hit; the grade crushes the shadows and drains everything but the one glowing colour. Palette `soulfire` (the pack's own).

**Pack.** Grade saturation 0.72, contrast 1.22; stylize pass `edges` 0.45, `edge_threshold` 0.22, `grain` 0.16, `boil` 12.

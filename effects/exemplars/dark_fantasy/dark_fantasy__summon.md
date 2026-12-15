---
title: Summoning circle (dark fantasy)
kind: summon
style: dark_fantasy
role: cast
move: cast
palette: soulfire
peak: 16
words: summon conjure call circle pillar minion holy dark fantasy grim gothic
---
# Summoning circle (dark fantasy)

**What.** A summoning: a glowing rune circle grows on the ground, then a column of light bursts up out of it. Drawn in the dark fantasy look.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), no target. Impact at 0.95 s of 2.2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 17 layers: 4 sprite, 2 light, 2 spark_field, 1 beam, 1 distort, 1 flare, 1 grade, 1 ground_mark, 1 impact_frame, 1 shake, 1 smoke, 1 stylize. 2,700 GPU particles. Library textures: lib_fb_fire_column, lib_glow_soft, lib_pt_magic_circle, lib_rune_ring, lib_sim_smoke_puff.

**Why it works.** It is `realistic__summon` (its timing, stage and layers) put in the dark fantasy pack with `use_exemplar` and `stylePack`: grim and heavy on the dark set: crushed shadows, drained colour with one sickly glow, thin black ink on the edges and film grain. A turning rune ring (`lib_rune_ring`, additive) on the ground under the hit; the grade crushes the shadows and drains everything but the one glowing colour. Palette `soulfire` (the pack's own).

**Pack.** Grade saturation 0.72, contrast 1.22; stylize pass `edges` 0.45, `edge_threshold` 0.22, `grain` 0.16, `boil` 12.

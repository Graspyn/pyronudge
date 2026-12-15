---
title: Poison cloud (dark fantasy)
kind: poison_cloud
style: dark_fantasy
role: area
move: cast
palette: toxic
peak: 14
words: poison toxic gas cloud acid plague venom miasma dark fantasy grim gothic
---
# Poison cloud (dark fantasy)

**What.** A poison cloud that lingers on the target's ground. Drawn in the dark fantasy look.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_light`. Impact at 0.95 s of 2.8 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 14 layers: 6 sprite, 4 sparks, 1 embers, 1 grade, 1 light, 1 stylize. 300 GPU particles. Library textures: lib_glow_soft, lib_pt_bubble, lib_rune_ring, lib_shape_droplet, lib_shape_splat, lib_shape_wisp, lib_sim_smoke_puff.

**Why it works.** It is `realistic__poison_cloud` (its timing, stage and layers) put in the dark fantasy pack with `use_exemplar` and `stylePack`: grim and heavy on the dark set: crushed shadows, drained colour with one sickly glow, thin black ink on the edges and film grain. A turning rune ring (`lib_rune_ring`, additive) on the ground under the hit; the grade crushes the shadows and drains everything but the one glowing colour. Palette `toxic` instead of the pack's `soulfire`, which suits the kind better.

**Pack.** Grade saturation 0.72, contrast 1.22; stylize pass `edges` 0.45, `edge_threshold` 0.22, `grain` 0.16, `boil` 12.

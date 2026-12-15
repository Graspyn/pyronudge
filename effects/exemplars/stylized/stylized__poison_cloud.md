---
title: Poison cloud (stylized)
kind: poison_cloud
style: stylized
role: area
move: cast
palette: toxic
peak: 7
words: poison toxic gas cloud acid plague venom miasma
---
# Poison cloud (stylized)

**What.** A poison cloud that lingers on the target's ground.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_light`. Impact at 0.5 s of 2.2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 10 layers: 3 sprite, 3 sparks, 1 spark_field, 1 ground_mark, 1 smoke, 1 light. Library textures: lib_sim_smoke_puff_toon, lib_shape_droplet_toon, lib_shape_splat_toon.

**Why it works.** A sick green cloud that sits: a poison pool spreads on the ground, slow toon gas billows over it, bubbles rise and burst, toxic drops and splats fly out, a ground shock marks the hit, and a green light holds under it.

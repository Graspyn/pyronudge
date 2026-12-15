---
title: Spin lightning strike (stylized)
kind: spin_strike
style: stylized
role: strike
move: strike_spin
palette: lightning
peak: 14
words: spin spinning whirlwind strike sweep lightning blade
---
# Spin lightning strike (stylized)

**What.** A full spin with the blade that ends in a strike, charged with lightning.

**Move.** The default humanoid's `strike_spin` (contact 0.29 s into the move), the target plays `hit_heavy`. Impact at 0.45 s of 1.5 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 14 layers: 4 sprite, 2 shape, 2 lightning2, 1 trail, 1 smoke, 1 spark_field, 1 impact_frame, 1 shake, 1 light. Library textures: lib_pt_slash_energy, lib_sim_smoke_puff_toon, lib_ring_shock.

**Why it works.** A full turn: the weapon's paint trail, an energy slash round the body, a ground shock and a rough ring, a ring of toon dust, lightning arcs round the ring, and at the target a thin shock ring, flickering streaks and a flickering light.

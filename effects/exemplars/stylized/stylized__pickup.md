---
title: Coin pickup (stylized)
kind: pickup
style: stylized
role: buff
move: idle
palette: gold
peak: 6
words: pickup pick up collect loot coin gain reward
---
# Coin pickup (stylized)

**What.** A coin bobbing on the ground glints, flies to the character in an arc and pops with a star and coins.

**Move.** The default humanoid's `idle` (no event (loop)), no target. Impact at 0.55 s of 1.6 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 11 layers: 6 sprite, 1 projectile, 1 debris, 1 sweep, 1 spark_field, 1 light. Library textures: lib_ring_shock, lib_noise_streaks.

**Why it works.** A coin hops into the body: on pickup a flash, a thin shock ring, toon coins thrown out, ribbons of gold light spiralling up, rising streaks, a ground ring and a short light.

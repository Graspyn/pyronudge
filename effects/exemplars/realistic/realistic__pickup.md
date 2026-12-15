---
title: Gem pickup (realistic)
kind: pickup
style: realistic
role: buff
move: idle
palette: gold
peak: 5
words: pickup pick up collect loot gem gain reward
---
# Gem pickup (realistic)

**What.** A glowing gem floats on the ground, then streaks into the character and bursts into sparkles.

**Move.** The default humanoid's `idle` (no event (loop)), no target. Impact at 0.55 s of 1.6 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 10 layers: 2 sprite, 2 flare, 2 light, 2 spark_field, 1 mesh, 1 projectile. 1,400 GPU particles. Library textures: lib_glow_soft, lib_pt_energy_trail, lib_ring_shock.

**Why it works.** A faceted turning mesh gem with a fresnel glow, a flare and a light on the floor; a glowing projectile with an energy trail into the chest, a flare, a puff of white-cored sparkles, motes rising from a ring around the feet and a shock ring.

**Semi-real look.** Only the shared rules: lit sheets, lit decals and chunks.

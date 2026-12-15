---
title: Charge-up and release (stylized)
kind: charge_release
style: stylized
role: shot
move: cast
palette: arcane
peak: 14
words: charge charge-up channel release blast beam power
---
# Charge-up and release (stylized)

**What.** A charge in the hand over a magic circle, then a fast orb at the target and a star where it hits.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 1 s of 1.6 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 15 layers: 5 sprite, 2 spark_field, 1 glyph, 1 projectile, 1 smoke, 1 impact_frame, 1 shake, 1 debris, 1 light, 1 distort. Library textures: lib_glyph_circle_a, lib_glyph_circle_c, lib_ring_shock, lib_sim_smoke_puff_toon.

**Why it works.** Contrast in time: a slow gathering (a rune circle draws in under the caster while streaks spiral into the hand round two growing glows) and then a fast flight and a sharp hit: a flash, a thin shock ring, a spray of streaks, a camera-facing bend, a light on the target and light toon smoke.

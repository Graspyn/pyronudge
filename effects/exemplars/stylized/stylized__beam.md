---
title: Arcane beam (stylized)
kind: beam
style: stylized
role: shot
move: cast
palette: arcane
peak: 9
words: beam laser ray channel stream arcane magic
---
# Arcane beam (stylized)

**What.** A steady beam of arcane light from the hand into the target, with a glow and a spray of sparks where it hits.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.62 s of 1.8 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 14 layers: 3 sprite, 2 spark_field, 2 mesh, 1 sparks, 1 smoke, 1 impact_frame, 1 shake, 1 sweep, 1 light, 1 distort. Library textures: lib_noise_streaks, lib_sim_smoke_puff_toon.

**Why it works.** The beam carries it: streaks spiral into the hand, then two mesh beams (a white core and a glowing sheath) with two energy ribbons coiling round them. Where it hits: a glow, a spray of hot streaks, a camera-facing shock bend and a purple light on the target, then light toon smoke.

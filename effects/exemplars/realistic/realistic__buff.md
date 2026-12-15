---
title: Power-up buff (realistic)
kind: buff
style: realistic
role: buff
move: idle
palette: fire
peak: 10
words: buff power-up empower rage haste strength aura fire
---
# Power-up buff (realistic)

**What.** A fiery power-up on the caster: streaks drawn in, a flare, then heat, embers and a fire column around the body.

**Move.** The default humanoid's `idle` (no event (loop)), no target. Impact at 0.35 s of 1.9 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 13 layers: 3 sprite, 2 distort, 1 spark_field, 1 flare, 1 embers, 1 ground_mark, 1 light, 1 impact_frame, 1 shake, 1 smoke. 1,700 GPU particles. Library textures: lib_fb_fire_column, lib_glow_soft, lib_lit_fire_loop, lib_ring_shock.

**Why it works.** Contrast in time again: 0.35 s of inward streaks, then a flare with a long streak, a `distort` ring and a 4 m shock ring, and for 1.2 s a heat `distort` column, a faint additive fire column (`opacity` 0.4: at 0.6 it hid the figure), embers rising from a ring, a scorch and a flickering light that lights the figure from inside the effect.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_fire_loop`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet; the ground marks are lit decals (burn) that take the lights, cool and are eaten away at the end. A ring of small looping lit flames at the feet while the buff charges.

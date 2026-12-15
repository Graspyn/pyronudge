---
title: Healing aura (stylized)
kind: heal_aura
style: stylized
role: buff
move: idle
palette: nature
peak: 10
words: heal healing aura regen restore buff glow plus
---
# Healing aura (stylized)

**What.** A heal on the caster: a ground circle, rings and rising plus signs.

**Move.** The default humanoid's `idle` (no event (loop)), no target. Impact at 0.2 s of 1.6 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 11 layers: 4 sprite, 3 sparks, 1 glyph, 1 sweep, 1 spark_field, 1 light. Library textures: lib_glyph_circle_a, lib_glyph_circle_c, lib_noise_streaks, lib_shape_leaf_toon, lib_shape_petal_toon.

**Why it works.** Healing rising from the ground: a nature rune circle with a turning inner ring draws in under the feet, a shock ring rolls out, four ribbons of green light spiral up round the body, streaks rise from a ring, plus shapes, leaves and petals float up, and a soft green light holds on the figure.

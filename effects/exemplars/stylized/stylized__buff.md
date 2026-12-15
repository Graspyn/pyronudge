---
title: Power-up buff (stylized)
kind: buff
style: stylized
role: buff
move: idle
palette: fire
peak: 10
words: buff power-up empower rage haste strength boost aura
---
# Power-up buff (stylized)

**What.** A power-up on the hero: a rising spiral of toon stars with trails round the body and an aura that pulses with power.

**Move.** The default humanoid's `idle` (no event (loop)), no target. Impact at 0.35 s of 1.9 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 13 layers: 4 sprite, 2 spark_field, 1 mesh, 1 sparks, 1 shake, 1 glyph, 1 sweep, 1 light, 1 embers. Library textures: lib_noise_streaks, lib_glow_soft, lib_glyph_circle_a.

**Why it works.** Power gathering round the body: streaks are pulled in to the chest, then a fire rune circle draws in under the feet, energy ribbons spiral up round the body, streaks rise from a ring round the feet, a ground shock rolls out, and a glow shell, a few flame tongues and embers hang on under a warm light.

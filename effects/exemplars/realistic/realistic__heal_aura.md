---
title: Healing aura (realistic)
kind: heal_aura
style: realistic
role: buff
move: idle
palette: nature
peak: 7
words: heal healing aura regen restore buff glow plus
---
# Healing aura (realistic)

**What.** A heal on the caster: a ground circle, rings and rising plus signs.

**Move.** The default humanoid's `idle` (no event (loop)), no target. Impact at 0.3 s of 1.6 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 10 layers: 3 sprite, 3 sparks, 1 embers, 1 shape, 1 light, 1 smoke. 350 GPU particles. Library textures: lib_caustic, lib_glow_soft, lib_lit_magic_swirl, lib_noise_streaks, lib_plus_soft, lib_ring_shock_thick, lib_shape_leaf, lib_shape_petal.

**Why it works.** Soft and slow: everything fades in over 0.3 s and lasts 1.5 s. A caustic ground pattern that turns slowly, a scrolling column at 35 %, rising plus-shaped motes and a soft light. No flash, no shake: a heal must not read as a hit.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_magic_swirl`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet. A lit magic swirl rising round the performer's feet.

**Shapes that read.** Larger petals and drifting leaves spiral up through the motes.

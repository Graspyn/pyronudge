---
title: Healing aura (painterly)
kind: heal_aura
style: painterly
role: buff
move: idle
palette: nature
peak: 13
words: heal healing aura regen restore buff glow plus painterly painted watercolour
---
# Healing aura (painterly)

**What.** A heal on the caster: a ground circle, rings and rising plus signs. Drawn in the painterly look.

**Move.** The default humanoid's `idle` (no event (loop)), no target. Impact at 0.2 s of 1.6 s; layers are timed in seconds from the start.

**Layer budget.** 13 layers: 7 sprite, 4 sparks, 1 grade, 1 stylize. Library textures: lib_brush_dab, lib_shape_leaf_toon, lib_shape_petal_toon.

**Why it works.** It is `stylized__heal_aura` (its timing, stage and layers) put in the painterly pack with `use_exemplar` and `stylePack`: painted: soft shapes broken into flat brush strokes (a Kuwahara filter), warm paper grain that boils slowly, muted colour. Brush dabs (`lib_brush_dab`, 8, thrown out and up) on the hit give the paint filter strokes to keep; the pack turns an ink impact frame into a one-frame flash (the two tones painted over into a flat screen). Palette `nature` instead of the pack's `dusk`, which suits the kind better.

**Pack.** Grade saturation 0.9, contrast 0.95; stylize pass `paint` 4, `grain` 0.12, `boil` 3.

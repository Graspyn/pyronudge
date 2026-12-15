---
title: Summoning circle (painterly)
kind: summon
style: painterly
role: cast
move: cast
palette: holy
peak: 14
words: summon conjure call circle pillar minion holy painterly painted watercolour
---
# Summoning circle (painterly)

**What.** A summoning: a rune circle draws itself on the ground in front of the caster, a pillar of light, then a poof. Drawn in the painterly look.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), no target. Impact at 0.95 s of 2.2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 15 layers: 8 sprite, 2 sparks, 1 grade, 1 impact_frame, 1 shake, 1 smoke, 1 stylize. Library textures: lib_brush_dab, lib_rune_ring.

**Why it works.** It is `stylized__summon` (its timing, stage and layers) put in the painterly pack with `use_exemplar` and `stylePack`: painted: soft shapes broken into flat brush strokes (a Kuwahara filter), warm paper grain that boils slowly, muted colour. Brush dabs (`lib_brush_dab`, 8, thrown out and up) on the hit give the paint filter strokes to keep; the pack turns an ink impact frame into a one-frame flash (the two tones painted over into a flat screen). Palette `holy` instead of the pack's `dusk`, which suits the kind better.

**Pack.** Grade saturation 0.9, contrast 0.95; stylize pass `paint` 4, `grain` 0.12, `boil` 3.

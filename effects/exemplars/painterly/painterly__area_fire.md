---
title: Fire area burst (painterly)
kind: area_fire
style: painterly
role: area
move: cast
palette: fire
peak: 11
words: fire area burst explosion blast nova aoe flames painterly painted watercolour
---
# Fire area burst (painterly)

**What.** A fire burst under the target: one big fireball, a ring of flames, smoke. Drawn in the painterly look.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.5 s of 1.8 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 16 layers: 7 sprite, 4 sparks, 1 grade, 1 impact_frame, 1 shake, 1 smoke, 1 stylize. Library textures: lib_brush_dab, lib_shape_ash_toon, lib_shape_ember_toon, lib_sim_explosion_toon, lib_sim_fire_body_toon.

**Why it works.** It is `stylized__area_fire` (its timing, stage and layers) put in the painterly pack with `use_exemplar` and `stylePack`: painted: soft shapes broken into flat brush strokes (a Kuwahara filter), warm paper grain that boils slowly, muted colour. Brush dabs (`lib_brush_dab`, 8, thrown out and up) on the hit give the paint filter strokes to keep; the pack turns an ink impact frame into a one-frame flash (the two tones painted over into a flat screen). Palette `fire` instead of the pack's `dusk`, which suits the kind better.

**Pack.** Grade saturation 0.9, contrast 0.95; stylize pass `paint` 4, `grain` 0.12, `boil` 3.

---
title: Fire projectile (painterly)
kind: projectile
style: painterly
role: shot
move: shoot
palette: dusk
peak: 10
words: projectile fireball bolt shot missile throw impact painterly painted watercolour
---
# Fire projectile (painterly)

**What.** A fire bolt thrown from the hand that bursts on the target. Drawn in the painterly look.

**Move.** The default humanoid's `shoot` (release 0.45 s into the move), the target plays `hit_light`. Impact at 0.5 s of 1.4 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 17 layers: 8 sprite, 3 sparks, 1 grade, 1 impact_frame, 1 projectile, 1 shake, 1 smoke, 1 stylize. Library textures: lib_brush_dab, lib_pt_flame_tongue, lib_shape_debris_toon, lib_sim_fire_body_toon.

**Why it works.** It is `stylized__projectile` (its timing, stage and layers) put in the painterly pack with `use_exemplar` and `stylePack`: painted: soft shapes broken into flat brush strokes (a Kuwahara filter), warm paper grain that boils slowly, muted colour. Brush dabs (`lib_brush_dab`, 8, thrown out and up) on the hit give the paint filter strokes to keep; the pack turns an ink impact frame into a one-frame flash (the two tones painted over into a flat screen). Palette `dusk` (the pack's own).

**Pack.** Grade saturation 0.9, contrast 0.95; stylize pass `paint` 4, `grain` 0.12, `boil` 3.

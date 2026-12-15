---
title: Campfire (painterly)
kind: campfire
style: painterly
role: area
move: 
palette: fire
peak: 13
words: campfire bonfire camp fire fireplace hearth flame loop painterly painted watercolour
---
# Campfire (painterly)

**What.** A campfire in a loop: crossed logs, a ring of stones, flames, embers and smoke. Drawn in the painterly look.

**Move.** No characters: an effect of the place, made to loop. Impact at 0 s of 2.4 s; layers are timed in seconds from the start.

**Layer budget.** 13 layers: 3 mesh, 3 sparks, 3 sprite, 2 smoke, 1 grade, 1 stylize. Library textures: lib_brush_dab, lib_shape_ember_toon, lib_shape_rock_toon.

**Why it works.** It is `stylized__campfire` (its timing, stage and layers) put in the painterly pack with `use_exemplar` and `stylePack`: painted: soft shapes broken into flat brush strokes (a Kuwahara filter), warm paper grain that boils slowly, muted colour. Brush dabs (`lib_brush_dab`) drift up for the whole loop, so the flat strokes of the paint filter have shapes to hold. Palette `fire` instead of the pack's `dusk`, which suits the kind better.

**Pack.** Grade saturation 0.9, contrast 0.95; stylize pass `paint` 4, `grain` 0.12, `boil` 3.

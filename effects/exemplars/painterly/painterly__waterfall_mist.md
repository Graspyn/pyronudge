---
title: Waterfall mist (painterly)
kind: waterfall_mist
style: painterly
role: area
move: 
palette: frost
peak: 8
words: waterfall cascade spray mist splash water loop painterly painted watercolour
---
# Waterfall mist (painterly)

**What.** The foot of a waterfall in a loop: a falling water sheet, splashes, mist rolling out and droplets. Drawn in the painterly look.

**Move.** No characters: an effect of the place, made to loop. Impact at 0 s of 2.4 s; layers are timed in seconds from the start.

**Layer budget.** 8 layers: 3 sprite, 2 sparks, 1 grade, 1 mesh, 1 stylize. Library textures: lib_brush_dab, lib_glow_soft, lib_noise_streaks, lib_shape_droplet_toon, lib_sim_splash_toon.

**Why it works.** It is `stylized__waterfall_mist` (its timing, stage and layers) put in the painterly pack with `use_exemplar` and `stylePack`: painted: soft shapes broken into flat brush strokes (a Kuwahara filter), warm paper grain that boils slowly, muted colour. Brush dabs (`lib_brush_dab`) drift up for the whole loop, so the flat strokes of the paint filter have shapes to hold. Palette `frost` instead of the pack's `dusk`, which suits the kind better.

**Pack.** Grade saturation 0.9, contrast 0.95; stylize pass `paint` 4, `grain` 0.12, `boil` 3.

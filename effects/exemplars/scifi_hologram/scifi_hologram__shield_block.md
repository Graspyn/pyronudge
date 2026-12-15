---
title: Shield block (sci-fi hologram)
kind: shield_block
style: scifi_hologram
role: buff
move: block
palette: holo
peak: 14
words: shield block parry barrier ward guard deflect hologram holo sci-fi
---
# Shield block (sci-fi hologram)

**What.** A shield that flares where a blow lands on it. Drawn in the sci-fi hologram look.

**Move.** The default humanoid's `block` (contact 0.19 s into the move), the target plays `strike_light`. Impact at 0.35 s of 1.5 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 15 layers: 3 sprite, 1 distort, 1 embers, 1 flare, 1 grade, 1 impact_frame, 1 light, 1 lightning2, 1 shake, 1 shape, 1 spark_field, 1 sparks, 1 stylize. 1,750 GPU particles. Library textures: lib_hex_shield, lib_holo_grid, lib_pt_impact_flash, lib_pt_shield_ripple, lib_shape_flare.

**Why it works.** It is `realistic__shield_block` (its timing, stage and layers) put in the sci-fi hologram pack with `use_exemplar` and `stylePack`: holograms on the dark set: cyan light, a projected grid, scan lines that crawl over the bright parts and a flicker. A projected grid (`lib_holo_grid`, additive, half opacity) under the effect sells the projector; scan lines crawl only over the bright parts (`scan_mask` 0.3), so the dark set stays clean. Palette `holo` (the pack's own).

**Pack.** Grade saturation 0.85, contrast 1.05; stylize pass `scanlines` 0.75, `scan_px` 3, `scan_speed` 18, `scan_mask` 0.3, `flicker` 0.35, `tint` [0.9, 1.04, 1.1].

---
title: Arcane beam (sci-fi hologram)
kind: beam
style: scifi_hologram
role: shot
move: cast
palette: holo
peak: 14
words: beam laser ray channel stream arcane energy hologram holo sci-fi
---
# Arcane beam (sci-fi hologram)

**What.** A crackling energy beam from the hand to the target, with a sharp hit, sparks and smoke where it lands. Drawn in the sci-fi hologram look.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.62 s of 1.8 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 19 layers: 3 spark_field, 3 sprite, 2 light, 1 beam, 1 distort, 1 flare, 1 grade, 1 ground_mark, 1 hitflash, 1 impact_frame, 1 lightning2, 1 shake, 1 smoke, 1 stylize. 3,700 GPU particles. Library textures: lib_glow_soft, lib_holo_grid, lib_pt_impact_flash, lib_sim_smoke_puff.

**Why it works.** It is `realistic__beam` (its timing, stage and layers) put in the sci-fi hologram pack with `use_exemplar` and `stylePack`: holograms on the dark set: cyan light, a projected grid, scan lines that crawl over the bright parts and a flicker. A projected grid (`lib_holo_grid`, additive, half opacity) under the effect sells the projector; scan lines crawl only over the bright parts (`scan_mask` 0.3), so the dark set stays clean. Palette `holo` (the pack's own).

**Pack.** Grade saturation 0.85, contrast 1.05; stylize pass `scanlines` 0.75, `scan_px` 3, `scan_speed` 18, `scan_mask` 0.3, `flicker` 0.35, `tint` [0.9, 1.04, 1.1].

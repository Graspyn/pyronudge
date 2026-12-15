---
title: Charge-up and release (realistic)
kind: charge_release
style: realistic
role: shot
move: cast
palette: arcane
peak: 14
words: charge charge-up channel release blast beam power
---
# Charge-up and release (realistic)

**What.** A charge in the hand that builds, then fires a fast bolt at the target.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 1 s of 2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 16 layers: 3 sprite, 2 spark_field, 2 light, 2 smoke, 1 lightning2, 1 sparks, 1 projectile, 1 flare, 1 shape, 1 hitflash, 1 shake. Library textures: lib_glow_soft, lib_lit_dust_burst, lib_lit_plasma, lib_pt_impact_flash, lib_shape_arc, lib_spark_star4.

**Why it works.** Contrast in time: 0.75 s of slow gathering (inward streaks, a growing glow and star, crawling arcs and a plasma flipbook in the hand) and then 0.12 s of flight and a sharp hit. The release flare is small (0.9) so the hit stays the peak. No magic circle: the charge is in the hand.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_dust_burst`, `lib_lit_plasma`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet. A looping plasma flipbook crackles in the hand while it charges, and lit dust where it lands.

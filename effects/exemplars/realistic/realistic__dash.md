---
title: Dash strike (realistic)
kind: dash
style: realistic
role: strike
move: strike_light
palette: team_blue
peak: 13
words: dash rush lunge charge dash-strike speed blink
---
# Dash strike (realistic)

**What.** A fast rush forward that ends in a strike.

**Move.** The default humanoid's `strike_light` (contact 0.29 s into the move), the target plays `hit_light`. Impact at 0.45 s of 1.4 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 15 layers: 2 trail, 2 distort, 2 sprite, 2 smoke, 1 flare, 1 spark_field, 1 embers, 1 sparks, 1 light, 1 impact_frame, 1 shake. 2,000 GPU particles. Library textures: lib_lit_dust_burst, lib_noise_streaks, lib_pt_impact_flash, lib_shape_debris, lib_streak_soft, lib_trail_wispy.

**Why it works.** The rush is a real move: the performer is dragged 2.6 m along the attack line, a four-copy streaked sheet trail from head to foot leaves faint afterimages, a distortion cone bends the stage along the path, four soft streaks follow the body and lit dust is kicked back from the foot. The hit is short and cool, never white: a painted flash, a flare with a short streak (2.75 m), a distortion ring, white-cored streak sparks, embers, a 3-energy light of 3.5 m and a soft one-frame flash (strength 0.4) with 0.07 s of hit-stop. The old stack of additive flashes on the dark set burnt the frame to white.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_dust_burst`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet. Lit dust kicked up from the ground where the dash leaves.

**Shapes that read.** The pebbles kicked from the foot are larger and lifted up the ramp, so they show against the dark.

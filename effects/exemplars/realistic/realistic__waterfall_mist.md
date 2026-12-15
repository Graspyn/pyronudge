---
title: Waterfall mist (realistic)
kind: waterfall_mist
style: realistic
role: area
move: 
palette: frost
peak: 6
words: waterfall cascade spray mist splash water loop
---
# Waterfall mist (realistic)

**What.** The foot of a waterfall in a loop: a round column of falling water, a dark pool, lit mist and spray.

**Move.** No characters: an effect of the place, made to loop. Impact at 0 s of 2.4 s; layers are timed in seconds from the start.

**Layer budget.** 8 layers: 3 smoke, 2 sweep, 1 water, 1 spark_field, 1 light. 1,500 GPU particles. Library textures: lib_lit_ice_mist, lib_lit_smoke_puff, lib_noise_streaks.

**Why it works.** The fall is two swept tubes (a lit glassy outer one and a brighter core) that stay round from every view, landing in a dark, clear swirling `water` pool with little foam. Lit smoke puffs boil out of the foot on a ring, a few large lit ice-mist sheets roll out low, a thinner plume rises along the fall, 1,500 spray droplets jump and bounce on the floor, and a cool light of 1.2 energy shows the mist's volume without lighting up the dark ground.

**Semi-real look.** On the high isometric camera first: the mist plays the lit simulated set (`lib_lit_ice_mist`, `lib_lit_smoke_puff`) with motion-vector blending, lit from six directions by the key light and the effect's lights, on the grit ground.

**Loop.** Everything emits for the whole 2.4 s; play it on loop.

# Exemplar variety and "too close to its exemplar" (spec 93b)

## Skeletons

The skeleton of an effect is the set of jobs its layers do, read from each layer's type and textures
(`app/api/src/agent/skeleton.ts`, `layerRole`): a fire body, a ring, a starburst, a slash, a bolt, a circle, a
ground mark, smoke, dust, a puff ring, debris, crystals and so on. Utility layers (shake, hit-stop, grade, lights,
hit flash, sound) do no visible job and are left out. Accents almost every effect has (sparks, sparkles, embers,
glows, the dark anchor disc, droplets, flares) count half.

Two skeletons overlap by the weight of the jobs both have over the weight of the jobs either has (a weighted Jaccard
index). `app/api/test/skeleton.test.ts` fails when two exemplars of one look (anime 12, realistic 24, stylized 24)
overlap by more than 0.6. Before this package the stylized set was the same idea again and again (an orange ring, a
yellow starburst and a ring of cream puffs): buff and summon overlapped 0.81, dash and light hit 0.77.

What changed so that each is its own:

- stylized: buff is a rising spiral of stars with trails and a pulsing aura; summon is a portal that tears open and a
  horned creature silhouette rising out of it (`lib_creature_silhouette`); weapon enchant is flames licking along the
  whole blade (flame tongues born from grip to tip in the weapon's frame, `anchor_orient` full); area fire is a field of
  cel fire tongues; heavy slam is a crater, a low dust ring and bouncing rocks; lightning strike is the bolt and a cel
  electric burst; area ice keeps the crystals and a cold mist; landing is a flat pancake of dust; debuff is a dripping
  curse cloud over the head; the shock rings, impact stars and rune circles left the effects that did not need them.
- realistic: the rune circle is the summon's alone (debuff, charge release and spin strike lost theirs); lightning
  strike leaves the shock ring and dust to the spin strike.
- anime: elemental cel flipbooks carry the bodies; glyph circles in three effects (see docs/anime-look.md).

## Too close to its exemplar

`graphLikeness` matches an effect's visible layers one to one with an exemplar's (same type, the most alike first) and
counts the share of fields each pair holds alike (numbers within 5 %). From 0.8 an effect is nearly the exemplar's
layers unchanged: a new palette or timing alone does not change that. Then:

- `check_bar` answers `tooCloseToExemplar` (the exemplar, the likeness, the skeleton overlap and the advice) and says
  to make it its own first;
- the effect agent's `finish` and the MCP server's `finish_effect` hold the save back once with the advice: give the
  request its own idea (a body, a motion or a shape the exemplar does not have), fit sizes, timing and placement to the
  request and remove what it does not ask for. The next finish (or `force`) saves.

## Held to the bar

Variety was not bought with quality. Every reworked exemplar was scored with the bar of its look (spec 92e) against
its version on main, and the ones that dropped were lifted where the drop was real: the anime slam has a white-hot
core again (one hard flash on the contact frame, not a hit star) and fine grit at the edges, the anime shield ribbons
erode slower, the spin strike leaves tiny leaf bits turning in the air, the anime projectile a
crackle of small sparks round the hit, the stylized summon a burst of lavender toon puffs and arcane crystals where the
creature breaks through, area fire a few toon rocks thrown up by the eruption, death dissolve puffs that pop out with
a squash, and every tail ends inside its effect so nothing pops off on the last frame. The bar reads the cel
flipbooks (`lib_cel_*`) as anime vocabulary, as it reads cel-shaded volumes. Mean bar score per look, main (after 93a, measured on the calm and grit stages) against
this package: anime 8.63 to 8.56, realistic 8.28 to 8.29, stylized 8.65 to 8.59. The small dips in anime and stylized
are the price of variety: main's top scorers leaned on the same glyph circle, hit star and glint shell, which the bar
rewards as vocabulary and which this package keeps to the effects where they belong. Every exemplar stays within its perf
budget, except realistic lightning strike and spin strike, which were over on main already (lightning strike less so
now).

## Strips

Six beats round the impact, two views each (anime: three quarter and side; realistic: iso and side; stylized: game
and three quarter):

- anime, part 1: area fire, area ice, beam, charge release, dash, heal aura
- anime, part 2: heavy slam, light hit, lightning strike, projectile, shield block, spin strike
- stylized, part 1: buff, summon, weapon enchant, area fire, heavy slam
- stylized, part 2: lightning strike, area ice, landing, debuff, death dissolve
- stylized, part 3: beam, charge release, light hit, portal, torch
- realistic: debuff, charge release, lightning strike, spin strike, torch

The motion is in `effects/exemplars/clips/<name>.webm`, regenerated for every changed exemplar.

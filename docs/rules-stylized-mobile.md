# FX rules: how to build an effect that reads well in a mobile game

Written after the full audit on 2026-11-11 (107 effects rendered, scored and viewed in forge view and game view).
Read this before building or changing any effect. The audit behind it is in `reports/audit_2026-11-11.md`.

The one-line version: **few chunky shapes, one clear read, judged at phone size in the game's camera on the arena's ground.**

---

## 1. Judge in the game view, never in the showcase view alone

The old forge view flattered effects (low camera, bloom, tan plaza). Since v19 the forge renders the **game view by default**:
the fight camera's pitch and distance (64 degrees down, 40 m away), no bloom, meadow ground. Every job also writes two
small extra sheets of the same frames on the stone and on the gold arena (`<name>__stone.png`, `<name>__gold.png`).

    GODOT=<godot> engine/tools/run_forge.sh 900 cap_vNN jobs.json   # game view, three grounds
    FX_CAM=beauty engine/tools/run_forge.sh ...                    # old showcase view, only for pretty pictures
    FX_GROUND=<hex> FX_PLAZA=<hex>                      # try another arena colour

A forge tile is about 4.3 m wide, which is about 80 px on a phone. Shrink the tile to 80 px and look at it. If you cannot
tell what happened at 80 px, the effect is not done. The scorer runs this test too (`phone`) and takes the worst of the
three grounds (`grounds`).

Consequences of the game camera:

- Vertical things (beams, pillars, bolts, rising flames) lose about a third of their height. Ground things (rings, pools, decals, cracks) gain about half. Put the main read on the ground plane or in a fat camera-facing burst, not in a tall thin column.
- A column needs to be at least 0.8 m wide and needs a ground disc under it to read at all.
- Several bolts on top of each other turn into a tangle. Use one fat main bolt with at most two short branches (the rules pass enforces this).
- The unit hides whatever sits at chest height behind it. Hit flashes, impact stars and sparks of small hits are drawn on top of units (`on_top`, an "above units" layer).
- Nothing may rely on bloom. If it only looks hot because of glow, repaint it: white core, saturated rim, dark anchor behind.

## 2. Anatomy: every effect is the same five beats

| Beat | When | What | Rule |
|---|---|---|---|
| Anticipation | before impact, 100 to 400 ms | gather, telegraph, charge | only for abilities and heavy hits; telegraph shape = hitbox shape |
| Flash | 0 to 100 ms (max 150) | white-hot core, biggest value jump | at full size on frame 1, never grows in |
| Body | 50 to 300 ms | the element shape: burst, slash, splash | peak size by 300 ms at the latest |
| Secondary | 100 to 800 ms | debris, sparks, shards flying out | 5 to 12 pieces, fast start, hard deceleration |
| Residue | 300 ms to 2 s (ground up to 4 s) | smoke, scorch, puddle | fades by shrinking, never by going transparent grey |

Keep timings on a 50 ms grid. Impact must build in 3 frames or fewer (43 of 107 effects are slower than that today). Frequent hits end in under 500 ms total.

## 3. Layer budget per effect class

Good mobile game effects use 4 to 10 single-purpose emitters. Ours use a median of 20 and heroes up to 79. More layers made things muddier, not better.

| Class | Examples | Max layers drawing at once | Shake | Life |
|---|---|---|---|---|
| Tick | melee hit, arrow hit, jab | 5 | none (heavy characters: small) | 0.3 to 0.5 s |
| Light | projectile hit, death poof, coin burst, stun | 8 | none | 0.5 to 1.2 s |
| Medium | aoe blast, heal pulse, level up, buff, in-game events | 12 | small | 0.8 to 1.6 s |
| Hero | ultimates, storyboard effects | 20 | large, once | 2 to 4 s |

Since v20 the budget counts the layers that draw at the same moment (the busiest moment of the effect), because that is what costs frame time; a long hero effect may use more layers in total as long as they take turns. If a recipe is over budget, `_trim()` removes the least important layers alive at that moment: late glints, glow spots, smoke shadows, coals, inner stars, small lingering flames. It never removes a body, a ring or the flash, so if the trim is not enough, cut by hand.

Drawn layers do not count lights, shakes and the hit flash on the unit. The composer tags every recipe with its class
(`class_tick` ...) and the scorer checks the budget (`budget`). Dynamic lights are dropped for everything below Hero.

Each layer gets one job. If you cannot name the job in two words (core flash, ground ring, chunk debris), delete the layer.
Overdraw at peak stays under 1.5 for Tick to Medium and under 2.5 for Hero.

A Tick effect is built like this and nothing more: one flash (white core + colour pop), one body shape, one impact star, about 6 fat sparks. See `_melee_hit` in `fx_composer.gd`.

### What the composer now does by itself

`_rules()` in `fx_composer.gd` runs over every finished recipe, generator and heroes alike. You do not have to remember these, but you must not fight them:

- `ring`, `shock`, `ring_broken` become the chunky two-tone `ring_ck`, `shock_ck`, `ring_ck_rough`.
- `glint` and `sparkle` become the fat `glint_ck`, capped per class (tick 0, light 2, medium 3, hero 6).
- Streak sparks become fat wedges (`spark_ck`), about half as many.
- `puff0..3` smoke becomes the shaded `puffc0..3`, at most 6 per layer, and dies by shrinking (`shrink_at`), never by erosion.
- Big soft `glow` ground discs become the crisp `disc_ck`.
- `rays` become the fat fan `rays_ck`. Coins use the outlined `coin_ck`.
- Bolts: one strand, at most two branches. Lights: hero only.
- Small hits (tick, light): billboards and sparks are drawn on top of units. The flash is at least 1.25 m, the impact star at least 1.9 m (tick) or 1.7 m (light).
- v20 dark anchor: every non-tick effect with a ground part gets a `darken` disc under it (a darken gradient). This is what keeps gold and holy readable on the gold arena. Do not add a second one.
- v20 cast circles (`magic_circle`, `circle_holy`, `gold_glyph` and their painted variants): drawn as light lines, alpha blended, on their own dark disc. Never additive thin lines.
- v20 budget trim, see the budget section above.

`FX_RULES=0` turns the pass off to compare.

## 4. What to use when

| You need | Use | Not |
|---|---|---|
| The hit moment | `flash` + `hit_flash` on the target | glints, rays |
| Fire or explosion body | Blender or AI flipbook, alpha blended, toon ramp | stacks of soft glow sprites |
| Slash or swing | one sweep mesh, thick, 2 tone | several thin arcs |
| Shockwave | `ring` with stroke of 0.12 m or more, expanding fast then stopping | 1 to 2 px ring lines |
| Flying bits | `debris` or `sparks`, 5 to 12 pieces, each 0.08 m or thicker | 40 hairline sparks |
| Grounding | `aftermath` dark anchor first, then the effect on top | `pool` / `glow` haze discs |
| Lasting mark | `decal` or `crack`, one of them | both plus a pool plus a residue |
| Smoke | 3 to 6 chunky puffs with a shaded underside, shrink to zero | flat single-tone puffs, noise erosion |
| Projectile travel | head sprite + `puff_rate` trail (README, Proj trail) | long ribbon only |
| Persistent area | ground ring that is the hitbox + slow inner motion | tall dome of additive haze |
| Reward (coins, level up) | real coin or star shapes with a dark outline, arc and bounce | soft yellow dots |
| Shake | Heavy and Hero only, once, 0.15 s | shake on every hit |
| Dynamic light | Hero only | lights on Tick effects |

Texture source:

- **Procedural (forge code):** rings, discs, simple bursts, sparks, ramps. Free, always crisp.
- **Blender flipbook:** anything volumetric that must look 3D and consistent: explosions, smoke, flames. Best quality. Needs Blender as a module (`npm run setup -- --with-3d`); without it `make_flipbook` with `render3d` answers that hint, so offer the simulated flipbook instead and tell the user how to add Blender.
- **AI flipbook (`tools/imagegen/ai_flipbook.py`):** stylised hand-drawn bursts, splashes, magic puffs when Blender is not available. Check the sheet by eye before using.
- **Painted single sprite (fx-texture-gen):** icons and motifs: coins, stars, shards, leaves, runes.

Flipbooks: 1024 px sheets at most (the old 2048 px sheets were downsized in v19), played stepped (`fb_rate`, default 18 per second, 0 = smooth blending). New ones: 4x4 or 6x6 frames are enough.

## 5. Colour and value

- Three values per effect: white-hot core (small), saturated mid (most of the area), dark rim or anchor. An effect without a dark value will vanish on a bright arena.
- Mid tones must be saturated. Median saturation today is 0.40, which is why 70 effects score "washed out". Aim for 0.6 or more in the body.
- White is for the first 100 ms and for tiny highlights only. Never let more than about 15 % of the effect area be white after the flash.
- The effect must differ from the ground under it. Gold and holy on the gold arena and on light stone need a dark brown or deep orange rim and a dark anchor disc first. Check all three grounds.
- Team colours: red must stay red (today it drifts to pink through the haze disc). Keep team colour on ground-layer elements so the fight stays readable.
- Smoke is warm brown or grey-brown for fire and physical hits, never neutral grey. Toxic smoke is green, never purple (purple reads as shadow).

## 6. Blend modes

- **Alpha blend is the default for every body:** fire, smoke, slashes, splashes, debris, rings.
- **Additive only for small highlights:** core flash, sparks, glints, thin energy rims. Never for anything bigger than about 0.5 m.
- Additive on bright ground shifts the hue (fire turns yellow-green, the holy column turns green). If an effect looks different on meadow and stone, something large is additive.
- Since v19 `additive` defaults to **false**. `L()` in the composer turns it on by itself only for a hot texture (`glow_hard`, `glint`, `sparkle`, `spark`, `*_glow`) that is small (1.5 m or less) or nearly white (`ramp_lo` 0.7 or more). Write `"additive": true` yourself only for a real highlight.
- In alpha blending `brightness` below 1 means darker and muddy, not fainter. Use `opacity` to make something fainter.

## 7. Shape

- Chunky beats fine. Minimum sizes in world units (1 m is about 70 px on a phone):
  - line or ring stroke: 0.08 m, better 0.12 m
  - spark or debris piece: 0.08 m thick, 0.15 to 0.4 m long
  - smallest sprite that matters: 0.25 m
  - a Tick effect at peak: 1.0 to 1.4 m across, about the size of the unit it hits
- One dominant silhouette per effect. Squint test: the peak frame should read as one shape, not a cloud of small things.
- No thin-line magic circles, hairline rays, 1 px rings, or bolt hair. They disappear at phone size and look cheap at gallery size.
- Glints are a spice. At most 3 per effect, and none on Tick effects (they are in 93 of 107 effects today).
- Hard edges with a toon rim. Soft gradients are for the anchor and nothing else.
- Sprites must fade to zero alpha before the quad edge. A visible rectangle around an effect means the texture touches its border or a glow is larger than its quad.

## 8. Motion

- Start fast, stop hard: expo or quart ease-out on scale and position. Linear motion looks like a tech demo.
- Flash appears at full size. Body overshoots about 10 % and settles. Residue only shrinks.
- Things die by shrinking and eroding from the outside in, not by a long alpha fade. No "tail too abrupt" either: the last 20 % of life is the shrink.
- Debris follows gravity and bounces once at most.
- Stagger layers by 50 ms steps so the eye gets flash, then body, then debris, then smoke.

## 9. Taste (from the gallery votes)

Liked: inferno nova, tornado, frost prison, meteor shower, lava fissure, treasure fountain, chain lightning, auras, domes, heals, coin bursts, level ups, summons, fire and frost aoe.

Disliked: stun stars, blast3d fire and toxic, arcane death poof and arcane melee ("stars and swirls"), toxic aoe ("little flame"), skulls on the ground.

The scorer knows this list since v20 (`taste` check, table `TASTE` in `fx_score.py`): five-point stars, the dizzy swirl, swirl flipbooks used as particles, small flames on non-fire effects and 3D blob volumes cost points and get a note. When the gallery votes something down for a new reason, add a line to that table.

Auras, heals and domes carry one `inner_light()` (a soft additive pool of the hot colour on the darkened ground) and an additive pillar or hex shell. That is the one place where a big additive layer is right: it is literally light, and the dark anchor under it stops the wash-out.

So: strong elemental bodies with clear ground presence win. Generic stars, swirls, skull decals and small lonely flames lose. "Better is not always more."

## 10. Checklist before an effect counts as done

1. Class chosen (Tick to Hero) and layer and particle budget respected.
2. Every layer has a named job. Bodies are alpha blended.
3. Flash at frame 1, peak by 300 ms, total life within the class range.
4. Dark anchor present, three values visible at the peak frame.
5. No stroke under 0.08 m, at most 3 glints, no haze disc.
6. Rendered in the default game view. Looked at the meadow sheet and at `__stone` and `__gold`. Reads on all three.
7. Readable at 80 px.
8. No visible quad rectangle, nothing cut by the frame.
9. Scorer run. A or S is required but is not proof (see the audit: the scorer is too generous).
10. Compared side by side with the nearest effect that was liked in the gallery.

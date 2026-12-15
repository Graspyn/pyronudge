# Composing effects: the playbook

How a good effect is built in this app, written from the MCP tuning runs of spec 70 (ten bench briefs, five rounds,
every effect made only through the MCP tools). It is for anyone who makes effects with the tools: an outside agent over
MCP, the in-app effect agent (its prompt carries a short version), or a person in the studio. Numbers are the ones
that worked in those runs.

## The loop

1. Read the request: `get_effect_references` (description, pictures, videos with their notes).
2. Pick the closest base: `get_effect_catalogue` with `request` (the user's words). Start from the nearest
   exemplar of the effect's style (realistic or stylized) with `use_exemplar`. Use `compose_effect` with `effectId`
   (into the user's effect, as its next version) only when no exemplar has the kind asked for, or for a small mobile
   tick that the catalogue fits. The answer says what the stage shows; the role follows the effect type (`melee_hit` and
   `heavy_slam`: strike, `projectile`: shot, area types: area, auras: buff).
3. Look: `render_frames`. Three rows: the effect on a dark plate, on a bright stone plate, and on the stage of the
   preview player with the performer and the target. The two plates have no characters, so anything on an anchor
   (`hand_r`, `weapon_tip`, `target:chest`) sits at the centre of the floor there; judge anchored layers in the stage
   row only.
4. Judge the motion: `render_clip`. Twelve large frames from a three-quarter camera, and the timing measured on
   every frame (the impact frame, frames to the peak, anticipation, hold, fade shape, coverage over time), checked
   against the impact, the move and the nearest exemplar's measured timing. Fix every `fail`, and each `warn` the
   request does not explain (see [the motion critic](motion-critic.md)).
5. Change one thing per idea with `update_effect_layers` (layer edits and `graph` fields), `apply_recipe`,
   `set_stage`. Render again. Stop after six rounds, or earlier when the scorer's notes are about things the request
   wants (a slow billow, a long cloud).
6. Score: `score_render` gives the judge's quality and match when the server has a trained judge, and the rule
   scorer's total and notes always (also without a judge). Compare rounds with the same scorer.

## What the base gets wrong, and the fix

The catalogue base is close in a third of the cases. In the others the same problems came back:

| Seen in the base | Fix |
|---|---|
| Two crossed slash sprites on a light hit | Remove one; add the `weapon_trail` recipe so the slash follows the blade |
| Coins, glints and a gold sheen on a slam (gold palette) | Remove the coin sparks and glints; dust in the brown low end of the ramp (`ramp_lo` 0.08, `ramp_hi` 0.35) |
| A shrinking ring before the impact on slams and area bursts | Remove it unless the request asks for a telegraph: the scorer reads it as flicker |
| An incoming bolt or projectile on an area burst | Remove the `projectile` layer when nothing is thrown |
| Three impacts, shakes and a light on a poison cloud | Remove them: a cloud has no hit |
| Purple smoke on a toxic cloud | The toxic ramp is purple at the low end: clouds at `ramp_lo` 0.45, `ramp_hi` 0.9 |
| Two strikes on a single lightning bolt | Remove the second bolt and its flashes |
| A late break with 19 shards on a shield | Remove it; put an `impact_flash` on the shield's front instead |
| A melee hit used for a spin | `melee_hit` is a tick (5 layers at most): use `aoe_blast` as the base and stage the spin |
| Shock rings of 4.5 m | They leave the frame: stop rings at about 3.4 m (`size_to`), or `graph.scale` 0.8 to 0.9 |

## Timing

- Use the events, not seconds: `start_at: "impact"` (or `contact`, `release`, `windup`, `target:contact`) with a small
  offset. Recipes do this, so they land right whatever the base's impact is.
- The flash is full size on the first frame and gone by 0.13 s; the star by 0.2 s; sparks by 0.45 s.
- A charge-up needs room before the release: `graph.shift` 0.8 moves the whole effect later, then `charge_up` on
  `hand_r` from `release` with `delay` -0.2 gathers for 0.8 s.
- A light effect (projectile, hit) ends within 2 s; a 2.7 s tail costs the duration score. Trim `length` and the
  lives of ground stains (0.7 s).
- A spin: performer at the centre (`set_stage` role `buff`, performer `strike_spin`, target none), ring and swirl from
  `windup`, the weapon trail from `windup` plus 0.2 s.
- The rule scorer wants the impact to build in 1 to 3 frames. For a cloud that billows, set `graph.impact` to the
  moment it stands at full size (0.95 s in the poison brief) rather than adding a fake hit.

## Layering

Anticipation (only when asked or heavy), impact, body, aftermath. Budgets of layers drawing at the same moment:
tick 5, light 8, medium 12, hero 20; the scorer counts the busiest moment. What a brief needed:

| Brief kind | Layers that carried it |
|---|---|
| Light weapon hit | one slash, weapon trail, impact star, colour pop, 6 sparks, hit flash (5 to 6) |
| Slam | dark disc, shock ring, rough ring, crack decal, brown dust, 8 debris, flash pair, shake |
| Area burst | dark disc, shock ring, the element's body (crystals, burst), shards, mist |
| Strike from above | one bolt, flash pair, shock ring, scorch, rising sparks |
| Aura | ground ring, glow disc, 6 rising motes |
| Cloud | 3 cloud sprites, puddle, bubbles, a small shock ring as a dark anchor |
| Projectile | head with puff trail (`puff_rate` 45, `puff_texture` flame), arrival flash, sparks |

## Colour and brightness

- The palette (`graph.palette`, an element of the catalogue) colours every layer through its ramp. `ramp_lo` and
  `ramp_hi` pick the part of the ramp: 0.3 to 0.5 is the saturated middle, above 0.8 is near white, below 0.15 is the
  dark end (brown for gold and fire, purple for toxic).
- Keep white for the first 100 ms: one additive core at most. Every extra additive layer near the impact showed up
  as "burns out to white" (6 to 12 % of the effect).
- Every effect needs a dark value under it on light ground: the `darken` disc, at least the size of the body.
  Pale domes and green on the meadow were the weakest on the "grounds" check.
- Saturation of the body 0.6 or more; the runs mostly stayed at 0.3 to 0.45, which the scorer calls washed out.

## Textures

- Procedural textures of the composer and the recipes first: they cost nothing and passed every brief here.
- `find_assets` before any paid texture; `view_asset` to check a candidate.
- Rendered flipbooks (`make_flipbook` with `render3d`, free) for volumes that must look solid: smoke, dust, explosions.
- Simulated flipbooks from the library first (`lib_sim_*`: explosion, fire body, smoke puff, dust, wisp, splash; `_toon`
  for stylized). They carry a motion sheet: `motion` 1 on the sprite or smoke layer plays them smooth at any speed, and
  `normal_map` 1 on realistic smoke lights them by their baked normals.
- Particle shapes (`lib_shape_*` on a `sparks` layer with `cells` [4, 4]; `cell_rate` 10 to 30 for tumbling rocks,
  flickering embers, crackling arcs). **Realistic effects mix at least two particle shapes and use at most one field of
  round dots** (an `embers` layer or an unstretched `spark_field`).
- Painted textures or flipbooks (paid) only when the reference asks for a shape the procedural set has not got.

## What the scorers punish

Rule scorer (`engine/tools/fx_score.py`), in the order it cost points in the runs: weak on one ground (no dark anchor
or rim), washed out, too many hue families (4 or more), overdraw above 1.5 screens, slow impact build, cut by the
frame edge, too many layers at once, tails longer than 0.8 s to fade, white burn-out. It does not know what was asked:
a purple cloud scored 92.8 and the green one the brief wanted 83.6. Use it to compare rounds of the same idea, not to
choose between ideas; the judge's `match` (when there is a judge) and a look at the stage row decide that.

## Lessons from the hero exemplars (spec 80a)

The first 24 exemplars in `effects/exemplars/` were made only over MCP and judged as clips (`render_clip`) next to a
reference; each card says what carries it. What it took, with the numbers:

- **A shot's timing is the projectile layer's own `start`.** The stage lines the caster's release up with the earliest
  projectile layer's `start` (its launch time), not with `start_at`. A projectile with `start_at: "release"` and no
  `start` made the caster let go at 0 s while the target reacted at `impact`. Give the projectile `start` = impact
  minus flight time (0.13 to 0.32 s) and key everything else on `release` with the flight time as offset.
- **Brightness on a dark stage.** The first realistic rounds burned out to white. What held: flare `size` 0.7 to 1.8
  and `intensity` 2.4 to 3.5, `light` `energy` 3 to 7, `hitflash` 0.4 to 0.7, one additive core. A release flare in the
  hand of 1.6 / 4.0 outshone the hit; 0.9 / 2.8 did not.
- **Fire.** The baked soft fireball at 2.0 to 2.8 m with `ramp_hi` 0.85 keeps an orange core; at 1.0 it is a white
  ball. Smoke from the dark end (`ramp_hi` 0.2 to 0.3) starts at 0.3 to 0.45 s, past the fire's peak.
- **Clouds** are mostly transparent: realistic gas at `opacity` 0.6 to 0.65 in the middle of the toxic ramp (0.3 to
  0.72); at 0.85 and `ramp_hi` 0.9 it was a solid lime blob. A tiling noise texture on a ground sprite shows its square
  edge; use a radial one (`lib_glow_soft`).
- **Mist over ice** at `opacity` 0.3 in the light end (0.75 to 0.97); more hides the crystals, which carry the read.
- **Dust** stays in the dark end of a warm ramp (`ramp_hi` 0.17 to 0.3); dust from a cold ramp (lightning) turns into
  dark navy blobs, so use its light end (0.55 to 0.85) or leave dust out.
- **Bright ground (stylized meadow).** Additive layers vanish there: a shield dome read only as an additive hex shell
  over an alpha-blended `band_soft` shell (`opacity` 0.9, `ramp_lo` 0.6); a heal column did not read at all. Use toon
  sprites with an outline (`toon`, `outline` 0.22) and stepped flipbooks (`fb_rate` 18) for the body.
- **`shape` arcs** default to 180 degrees: a pillar, dome or wave on an anchor showed one half until `arc_deg` 360.
- **Layer budgets that held:** realistic 7 to 15 layers (hero spin 17), up to 6,000 GPU sparks; stylized 9 to 14.
- **Stylized needs size and a hold.** Round-1 stylized exemplars at catalogue size (bursts to about 1.5 m) read as
  small on the meadow. What reads: bursts 1.0 to 3.4 m with an outline, rings to 4.6 m, a glow swelling from
  `windup` with sparkles drawn in, then a hit-stop (`impact_frame` style `none`, `hitstop` 0.1) under the effect's own
  flash, and toon smoke after. No inked or inverted full-screen frame in the stylized look (spec 93d): it floods a phone
  screen, and the bar scores it 0; those styles belong to the manga look. The rule scorer marks the rest down
  (coverage, build, tail); judge it by eye.
- **Ink frame and hit-stop.** `frames` counts frames on screen, also under the layer's own `hitstop` (fixed in round 3:
  before, two frames of effect time under a 0.05-speed hold kept the ink up for 1.3 s). The forge's scoring captures play
  without hit-stop, so a held clock no longer fills the capture with one frozen inked frame (that is what made every
  round-2 stylized exemplar score "covers 100% of the screen").
- **Realistic on the dark set.** Leave `stage.backdrop` out so the pack's dark set applies. The figures are lit by the
  effect, so a light is needed near the action; the glossy floor mirrors each light as a streak, so keep `energy` 2 to 5.
  Hero bolts: `hot` 0.3, `glow` 2, thickness about 0.1 for a main bolt; keep floor bolts thin (0.04 to 0.07) and few.
- **Toon fire flipbooks cool to brown.** A toon fire flipbook that lives past its body (0.8 to 0.9 s) walks into the
  dark end of the fire ramp and reads as brown lumps over the target. Keep `ramp_lo` 0.45 and `life` 0.45 to 0.55 s.
- **Toon smoke colour.** Toon smoke takes `color_at` on the palette ramp and `smoke_sat`. The dark end of a fire ramp
  (0.12 to 0.15) gave black slabs that towered over the target; 0.45 to 0.5 with `smoke_sat` 0.4 is warm brown. On cold
  ramps use the light end (0.7 to 0.85, `smoke_sat` 0.1 to 0.3); a quick light hit reads better without smoke.
- **Realistic hits need a hit.** A light hit, block or dash with only sparks reads weak. Add a painted flash, a
  `distort` ring (about 2 m, strength 1, chroma 0.25), white-cored streaks (`core` 1, `tail_fade` 0.8 to 1), a one-frame
  tinted `flash` impact frame with 0.06 to 0.07 s hit-stop, and smoke or embers that linger past 0.5 s.
- **Words to colours.** "spark" is not lightning and "fires" (the verb) is not fire; green is nature on a heal and
  poison on a cloud, blue is team blue on a shield. Retrieval reads them that way now.

Bench (ten briefs, stand-in agent over MCP, rule scorer): retrieval picked the right kind and colour 10 of 10. The rule
scorer rated the catalogue base higher on 9 of 10 in round 1 (mean 91.0 against 80.8); round 2 fell to 62.8, mostly through the hit-stop bug above, and round 3 is 81.4 (light hit 100, heal 99.2, shield 86.2 beat the catalogue). **The rule
scorer is not the arbiter for hero effects.** It was fitted to the catalogue's short mobile ticks and punished exactly the
size, anticipation, held impact and aftermath that make a stylized hit read ("covers 100% of the screen", "impact builds
over 6 frames", "tail too long"); it scored the catalogue's purple poison cloud 92.8 against the green one the brief
wanted, and spec 70 showed it cannot judge ideas. Judge by `render_clip` next to the reference until the trained judge
(spec 60) exists. So both styles start from the nearest exemplar. The scorer's coverage and tail limits now follow the
style pack (see `score_render`); `docs/aaa-80a.md` has the clips side by side.

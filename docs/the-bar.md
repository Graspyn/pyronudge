# The bar of each look (spec 92e)

Every effect is judged against the bar of its look: the craft of the best shipping games of that kind, described as a
look and never by any other work's name. The look follows the style pack, the same three families as the perf budgets:

| look | style packs | main camera | second view | the bar in one line |
|---|---|---|---|---|
| anime | anime, anime_manga | close three-quarter | side | clean flowing shapes, a white-hot core grading into one saturated element colour; a crisp hit, then a slower, graceful dissipation |
| semi-real | realistic, dark_fantasy | high isometric (`iso`) | side | dense, gritty and lit: lit smoke and fire, lit debris, motion-blurred sparks, glowing cracks, embers, heat shimmer, dust; dark grounds with saturated accents |
| stylized | stylized-mobile, painterly, pixel, hologram | high game camera | three-quarter | chunky 3D shapes (toon puffs, rocks, coins, stars) in bright colour; bouncy, playful timing; few, large pieces |

The full text per look and criterion is in `app/api/src/agent/bar.ts` (`LOOK_TEXT`) and in the playbook section "The
bar of each look" (`.claude/skills/pyronudge/SKILL.md`).

## The rubric

Six criteria per look, each made of a few measured parts. Every part is 0 to 1 and carries one sentence on what to
change when it falls short.

| criterion | what is measured |
|---|---|
| shape language | the graph: the look's vocabulary (anime: slashes, glints, glyphs, cel volumes, petals; semi-real: layers of grit; stylized: puffs, toon debris, outlines), and what does not belong (manga markers in anime, toon parts in semi-real, flat bursts alone in stylized) |
| palette | the main camera, against the bare stage: saturation, white core or burnt-out white, dark mass, the accent's saturation, the hue spread (one element family), dark or muddy pixels; both views: pale, washed-out colour (spec 95b) |
| timing | the critic's timing probe: frames from the hit to the peak, the hold, the length and shape of the fade, anticipation, what is left at the last frame; stylized also counts bouncy layers |
| density | layer count and pieces at the peak (from `measure_perf`), detail layers, GPU particles for dense layers, how long the tail stays |
| readability | the main camera: size on screen at the peak, contrast with the stage, flood and flash frames, size next to the north stars; both views: how much of the frame's border the effect covers (spec 95b); colour flood, the share of the frame the peak frame floods with saturated colour (spec 96a); each named body (stream, column, pillar, chest, bomb...) rendered alone, big enough on screen at the main camera for its look (spec 96a) |
| perf | `measure_perf` against the look's budget for the effect's class |

A criterion is the mean of its parts pulled 40 % towards the weakest part, on a 0 to 10 scale. The bar score is the
weighted geometric mean of the criteria, so one weak criterion is not bought back by the others. **At the bar** is 7.5
or more with no criterion under 5; near the bar is 6 or more; a criterion under 4 puts it below the bar whatever the
others score (spec 95b, so a stream or a column without its body, which caps shape at 3, is below). The shipped weights per look are in `DEFAULT_BAR_WEIGHTS`.

**Materials that read (spec 96a).** A named body has to read as its material, not only be there: a stream as liquid
(the `liquid` material, lit, a dark palette end), a fire column as flame (the `flame` material or fire sheets), burning
ground as fire (`fire_loop` puffs with `fire`, a molten mark), and a prop has to do its action on screen (a chest lid
clear and open before the spill, a bomb seen rolling). A body that does not read, or a prop that does not act, caps
shape language at 4.9. The anime saturation part is judged against the palette's own ramp, so a sakura or holy
palette is not marked down for being pale by design.

The rubric does not judge whether the effect is what the brief asked for (an ice lance that is really a lightning bolt
scores well on its own terms). That is what the side-by-side sheet is for: the AI looks at its effect next to the north
stars, beat by beat, and the bench below found most of its fixes that way.

Calibrated against the eye (spec 95b): the 18 prove fixtures carry their by-eye verdict and their measurements,
and `npm run bar-fixtures -- --scores` scores them; the rubric agrees on 17 of 18 (spec 96a; on the 95c run's fixtures, 14 of 18) and never calls one the eye put
below "at the bar" (semi-real-95).

Calibrated on the 72 exemplars of the three looks (`npm run exemplar-bar`): the anime exemplars score 7.4 to 9.5 and
their manga variants 5.2 to 7.0 (the manga markers are not the anime look); semi-real 4.9 to 9.3, with the cheapest
realistic exemplars and the dark-fantasy ones lowest (perf over budget, small or flooding from the high camera);
stylized 6.5 to 10.

## The north stars

Three effects per look that every new effect of that look is shown next to (`effects/exemplars/north-star.json`, with
why each was chosen). They are exemplars, chosen by bar score and by eye, and every one scores 7.5 or more (a unit
test holds that; scores as measured for spec 95b):

| look | north stars (bar score) |
|---|---|
| anime | `anime__spin_strike` (9.4), `anime__area_fire` (8.7), `anime__charge_release` (8.0) |
| semi-real | `realistic__area_ice` (9.1), `realistic__heavy_slam` (9.2), `realistic__projectile` (9.1) |
| stylized | `stylized__projectile` (9.9), `stylized__heavy_slam` (9.4), `stylized__area_fire` (8.5) |

Their measurements are stored with the exemplars (`effects/exemplars/clips/bar.json`, stamped with each graph's hash),
so a check renders only the new effect; their frames for the sheet are cached per graph and camera.

## In the AI path

- **`check_bar`** (studio agent and MCP): renders the effect from its look's main camera, scores the rubric, and
  returns the scores per criterion, the parts that fall short with what to change, the gap to the north stars per
  criterion, and a sheet: the effect and the three north stars, one row each, at the same six beats (before the hit,
  the hit, the body, the turn, the fade, the end) from the main camera. It counts as a render.
- **The playbook** (step 10 of the order of work): once it stands and the timing passes, check the bar, compare row by
  row, close the biggest gaps, check again; say in the note which criterion stays low and why.
- **`look_check`** (spec 96b): at finish, after the bar, the effect is shown from the main camera and a second view
  with fixed questions: does each body read as its material, is each named body big enough, does each prop do its
  action. The AI answers yes or no with a reason; a no sends the effect back to fix, at most two rounds, then it
  finishes with the no in its note. The answers are stored with the effect (`look-checks/<effect>.jsonl` in the data
  folder) with the version they judged.
- **`finish`** checks the bar too, after the timing and perf checks, and holds an effect once when it is below the bar
  or has a criterion under 4, with the fixes; a second finish goes through. The stand-in renderer (tests, no engine)
  skips it.

## The maintainer's picks calibrate it

The rating page (`/judge`) has a **Pairs** switch: all pairs as before, or bar pairs of one look, two exemplars of
that look side by side. Every pick between two exemplars of the same look counts, from either mode.

- **The north stars follow the picks**: Bradley-Terry strengths over the exemplars of a look; once a look has 20 picks,
  its three strongest exemplars with 3 or more comparisons each become its north stars (the curated ones until then).
- **The weights follow the picks**: once a look has 15 picks between exemplars whose rubric was measured, its six
  weights are refitted so that the weighted rubric difference predicts which one was picked, pulled towards the shipped
  weights so a few picks cannot swing it. The status says how often the rubric agreed with the picks before and after.

**Calibrate the bar** on the rating page (or `npm run judge -- calibrate`) writes `DATA_DIR/judge/bar.json`, which
`check_bar` and `finish` read from then on. `npm run judge -- status` and the page show the picks per look and what
they changed.

## The bench: before and after

The stress set of spec 91 and six briefs per look, each built by the AI path twice: **before** with the critic as it
was (timing, two views, perf), **after** with `check_bar` and the north-star sheet. Graphs, briefs and what changed
are in `bench/bar/`; the strips, sheets and the full report are in the-bar/README.md
(`npm run bar-bench`, needs Godot).

| group | briefs | bar score before → after | at the bar before → after |
|---|---|---|---|
| anime | 6 | 8.5 → 9.1 | 4 → 6 |
| semi-real | 6 | 8.0 → 9.0 | 2 → 5 |
| stylized | 6 | 8.9 → 9.6 | 5 → 6 |
| stress set (semi-real) | 12 | 6.6 → 9.3 | 2 → 12 |
| all | 30 | 7.7 → 9.3 | 13 → 29 |

What the bar caught that the old critic did not:

- **The wrong effect.** Seven first builds were their nearest exemplar recoloured, and missed what the brief named: a
  frost-tinted lightning bolt for an ice lance, a weapon slam with no meteor for a meteor, a ground slam with rocks and
  a fire burst for a blade hit, no cannonball, no boulder, no bubble, coins for a star power-up. The rubric alone scored
  several of these fine; the side-by-side sheet made them obvious, and the after builds fix them. This is the main
  reason the sheet is part of `check_bar`, not only the score.
- **The look's grit and density.** The stress set had its hard shapes (tentacles, chains, a hand of shards) but almost
  none of the semi-real look: 4 to 7 layers, few or no small pieces, no dust, sparks or embers. Shape language went
  from 5.9 to 10 and density from 4.3 to 10 on average, inside the perf budget.
- **Tails that stop at the cut.** Layers whose lives ran past the end of the effect (a poison pool, a scorch, a puddle)
  were still 46 to 85 % on screen at the last frame; they fade out inside the effect now.
- **Perf.** Four first builds were over budget (draw calls from a copied blade trail and duplicate layers, 420
  script-posed shards); none are over after, all four keep a warning (their worst metric at 108 to 151 % of its budget, inside the warning band).

What it did not fix: `semi_real/05-chaos-lightning` stays near the bar (8.0; its strike still drops off at the end), and
four builds that were already at the bar moved by 0.1 to 0.4 either way (`anime/02`, `anime/04`, `anime/06`,
`semi_real/06`); the perf warnings that came and went there are script time per frame, which varies from run to run on
this machine. The per-brief notes say what changed and why.

### Web frame time

In the browser player (`engine/tools/measure_web.cjs`, the release web build, 1280 x 720, 6 s of looping each, every
graph measured twice in a row and the second run kept so shader compiles are left out). This machine has no GPU:
headless Chromium renders on SwiftShader, in software on the CPU, so the absolute numbers are many times a phone's and
the ratios are what to read. The bare stage alone takes 250 ms a frame here. Mean of the median frame time per
group, and the effect's own share (frame time minus the bare stage):

| group | frame time before → after | the effect's own before → after |
|---|---|---|
| anime | 400 → 411 ms | 150 → 161 ms |
| semi-real | 631 → 606 ms | 381 → 356 ms |
| stylized | 289 → 281 ms | 39 → 31 ms |
| stress set | 486 → 590 ms | 236 → 340 ms |

Per effect in the-bar/web.json. The anime and stylized after builds cost the same as before. The
semi-real briefs got cheaper (the copied blade trails and duplicate layers went). The stress set got dearer: its grit
(lit smoke and dust, GPU sparks and embers) adds about 100 ms of software fill per frame here, most in the vortex
(500 → 767 ms), the goo ball (650 → 867 ms) and the tentacles (500 → 650 ms); on the desktop renderer `measure_perf`
keeps the vortex and the goo ball inside the hero budget and the tentacles at a warning, as before. One trap the web run caught that `measure_perf` did not: with five large lit
smoke puffs in its tail the meteor ran at about 3 s a frame in the browser; three smaller ones brought it to 517 ms,
below the first build.

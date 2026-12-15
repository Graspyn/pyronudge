// The planning step for briefs with several things in them ("tentacles from the ground, water rising in the middle,
// pulling the enemy in"): the brief split into parts, and each part mapped to the layers or engine features that build
// it, with how well they can (direct, approximate, none) and which views show whether it worked. It reads words only;
// the agent still decides. Its job is that no part of a brief silently disappears behind the nearest exemplar.

import { catalogueText } from './catalogue';
import { recipeFragments, recipeNames, type RecipeFragment } from './shape-recipes';
import type { ViewName } from './render';

/** How well the engine builds a part: with its own layer (direct), with a stand-in that reads close (approximate), or not at all. */
export type PartFit = 'direct' | 'approximate' | 'none';

export type Capability = {
  /** The part's short name, as the plan lists it. */
  part: string;
  /** Words (English and German) that name it in a brief. Whole words or word starts. */
  words: RegExp;
  fit: PartFit;
  /** The layers and features that build it, with the parameters that carry the look. */
  how: string;
  /** The views that show whether it works (two that differ in direction). */
  check: ViewName[];
  /** For approximate and none: what the stand-in lacks, for the plan and the note to the user. For direct: a caveat on how to use it. */
  limit?: string;
  /** The catalogue blocks it is built from (catalogue.ts: layer:sweep, curve:helix, mod:wrap, deform:bend, motion:lift). */
  blocks?: string[];
  /** A playbook recipe (shape-recipes.ts) that builds it, as a starting fragment. */
  recipe?: string;
};

/**
 * What the engine can build, by the words a brief uses. Order matters only for reading: every capability whose words
 * match a part is listed for it. Keep `how` to real layer types and parameters (effects/schema/layers.json).
 */
export const CAPABILITIES: Capability[] = [
  {
    part: 'tentacles or tendrils',
    words: /\b(tentacle|tendril|vines?\b|roots?\b|arms?\b|limb|feeler|whip|tentakel|ranke|wurzel|fangarm)/i,
    fit: 'direct',
    how: 'a sweep layer along strand curves (count, place ring or line, place_center target:ground, length, lean, curl, wiggle) with mods grow (style push: out of the ground, stagger), seek or wrap and retract; width with tip for the taper. Flesh: material base lib_tentacle_skin (scale [1, 5], r_alpha 0) with gradient palette:flesh (dark wine to crimson to wet pink, whatever the effect palette) and ramp 0.02 to 0.45; the tendril layer has that skin by default. Roots in a line: place line with place_from and place_to, thick and knotted (width 0.2, width_keys [[0, 1.5], [0.12, 1]], pulse 0.12, mod noise), bark (base noise_fbm with r_alpha 0, gradient palette:anime_earth, ramp 0 to 0.3). A dark ground_mark and dust where they break the ground',
    check: ['side', 'top'],
    blocks: ['layer:sweep', 'curve:strand', 'mod:grow', 'mod:wrap', 'mod:seek', 'layer:tendril'],
    recipe: 'tentacles_grab',
  },
  {
    part: 'wrapping around a character',
    // "around the target" alone is a place (meteors fall around it), not a wrap: only the verbs name this part
    words: /\b(wrap|coil|entangl|bind|grab|squeez|constrict|umschling|umwickel|fessel)/i,
    fit: 'direct',
    how: 'a sweep or instances layer along a helix curve from target:hips (or target:ground) to target:chest (radius 0.3 to 0.45, turns 2 to 3) grown in with mod grow, or a strand curve with mod wrap; it follows the target\'s anchors, also when a stage motion moves it. Chain links: instances shape torus, orient tangent, roll 90, rotate_deg [90, 0, 0]',
    check: ['three_quarter', 'side'],
    blocks: ['layer:sweep', 'layer:instances', 'curve:helix', 'mod:wrap', 'mod:grow'],
    recipe: 'chain_binding',
    limit: 'the coil is a helix round the line between two anchors, not the body surface: keep wrap_radius wide enough that arms do not poke through',
  },
  {
    part: 'water',
    // a fountain of coins, gems or sparks is not water: only a bare fountain (or one of water) is
    words: /\b(water|splash|wave|geyser|fountain(?! of (coins?|gems?|gold|treasure|jewels?|sparks?|stars?|confetti|petals?|light|fire))|spray|liquid|flood|droplet|wasser|welle|spritz|fontaene|fontäne|tropfen|flut)/i,
    fit: 'direct',
    how: 'a water layer for a lit pool on the floor (radius, swell for water welling up, whirl and swirl for a whirlpool, ripple, foam, keys to animate them, splashes with hit events), blobs with clarity 0.5 for a liquid body that bulges and merges, a sweep with low opacity for a stream, spark_field droplet bursts (70 to 110, collide on) plus a few faint mist smoke puffs for spray, a distort layer for refraction, a ground_mark for the wet ring',
    check: ['side', 'three_quarter'],
    blocks: ['layer:water', 'layer:blobs', 'layer:sweep'],
  },
  {
    part: 'pull or suction',
    words: /\b(pull|suck|draw[sn]? in|drag|vacuum|implod|attract|vortex|whirlpool|maelstrom|swirl|saug|zieh|sog|strudel|wirbel)/i,
    fit: 'direct',
    how: 'move the target: set_stage target pull {to, start, end, ease, lift, spin, tilt} or motions drag (along a curve) or sink; particles that stream in (spark_field or embers with attract_point or vortex_center), a spiral curve with instances or a water layer with whirl for the swirl, a distort layer that pulls inward',
    check: ['top', 'side'],
    blocks: ['motion:drag', 'motion:sink', 'curve:spiral', 'layer:water', 'layer:instances'],
    recipe: 'vortex_lift',
  },
  {
    part: 'emerging from the ground',
    words: /\b(from (the )?ground|out of the (ground|earth|floor)|erupt|emerg|burst(s|ing)? (up|out)|rising|rises|sprout|aus dem boden|aus der erde|bricht|steigt)/i,
    fit: 'direct',
    how: 'start the rising layers at the impact (start_at) with stretch or size from 0, a crack ground_mark under them, debris with cone_deg about 30 upward and dust smoke at the base',
    check: ['side', 'three_quarter'],
  },
  {
    part: 'fire',
    words: /\b(fire|flame|burn|blaze|inferno|lava|magma|ember|feuer|flamme|brenn|glut)/i,
    fit: 'direct',
    how: 'smoke layers with lib_sim_fire_body or lib_sim_explosion (motion 1; realistic: lib_lit_fire_burst, lib_lit_fire_loop or lib_lit_explosion with six_way 1 and sheet_glow), embers with heat_from and heat_to, a light with flicker. Fire that lands or burns on the ground in the semi-real look reads as fire only as lib_lit_fire_loop flames that keep burning: smoke fire 1, sheet_glow 3 to 3.5, glow_lo about 0.42, emit disc round the landing, upright, depth_fade 0.05, born over about a second, under a low orange light (energy 1.2 to 1.6, color_at 0.55); fire bursts alone read as dust from the high camera',
    check: ['side', 'three_quarter'],
    blocks: ['layer:smoke', 'layer:ground_mark', 'layer:embers', 'layer:light'],
    recipe: 'fiery_landing',
  },
  {
    part: 'lava or a burning fissure',
    words: /\b(lava|magma|molten|fissures?|crack(s|ed|ing)? open|lavastrom|spalte)/i,
    fit: 'direct',
    how: 'a thin glowing crack (sweep profile ribbon, face up, along a line curve, grown in), molten ground_marks along it, lib_lit_fire_loop flames along the line (smoke emit line from offset to offset + line, fire 1, sheet_glow 3.2, born over 0.45 s so the fire runs to the target, depth_fade 0.05), a spark_field spewing up along the same line (emit path, emit_curve), glowing droplet gobs (sparks lib_shape_droplet, heat 0.75 to 0.95, additive) that fall back, dark smoke along the line, a fire burst at the far end and a flickering orange light',
    check: ['iso', 'side'],
    blocks: ['layer:sweep', 'curve:line', 'mod:grow', 'layer:ground_mark', 'layer:smoke', 'layer:spark_field', 'layer:sparks'],
    recipe: 'lava_fissure',
  },
  {
    part: 'smoke or dust',
    words: /\b(smoke|dust|fog|mist|cloud|haze|steam|rauch|staub|nebel|wolke|dampf)/i,
    fit: 'direct',
    how: 'smoke layers with lib_sim_smoke_puff or lib_sim_dust (motion 1; realistic: the lit lib_lit_smoke_puff, smoke_column, dust_burst, poison_gas or ice_mist with six_way 1); in the stylized look a puff layer of round toon smoke balls (light, mid, shadow tones, ring for dust rings, puff_life and stagger for a stream, dissolve or shrink to go)',
    check: ['side', 'top'],
  },
  {
    part: 'ice or crystals',
    words: /\b(ice\b|icy|frost|freez|crystal|shard|glacier|eis|frost|kristall|splitter)/i,
    fit: 'direct',
    how: 'a crystals layer (count, radius, height, grow, shatter_at; its colour is ramp_lo_c and ramp_hi_c, not ramp_lo and ramp_hi: 0.3 to 0.8 for a coloured body instead of white), sparks with lib_shape_ice or lib_shape_glass, a frost ground_mark',
    check: ['side', 'top'],
  },
  {
    part: 'lightning',
    words: /\b(lightning|thunder|electric|bolt|spark arc|zap|blitz|donner|strom)/i,
    fit: 'direct',
    how: 'lightning2 (mode, branches, jag, crawl) or lightning from a point to an anchor, a light pop, a scorch ground_mark; a bolt that moves with a shape (a whip, a coil, a rope of electricity) is lightning2 with curves: its bolts ride those curves every frame',
    check: ['side', 'front'],
  },
  {
    part: 'beam or ray',
    words: /\b(beam|ray|laser|strahl)/i,
    fit: 'direct',
    how: 'a beam layer from its anchor to anchor_to (core, rings, source glow, hit splash)',
    check: ['side', 'front'],
  },
  {
    part: 'projectile',
    words: /\b(projectile|fireball|orbs?\b|bullet|arrow|missile|throw|shoot|geschoss|kugel|pfeil|wurf|schuss)/i,
    fit: 'direct',
    how: 'a projectile layer (head, trail, puffs, arc_height) with an arrival impact on spawn_from hit',
    check: ['side', 'top'],
  },
  {
    part: 'slash or swing',
    words: /\b(slash|swing|cut|sword|blade|cleave|schlag|hieb|schwert|klinge)/i,
    fit: 'direct',
    how: 'a slash sprite in the plane of the arc (spin_deg, polar, polar_span) and the weapon_trail recipe on weapon_tip',
    check: ['three_quarter', 'top'],
  },
  {
    part: 'shock ring or wave',
    words: /\b(shockwave|shock wave|ring|ripple|pulse|nova|druckwelle|schockwelle)/i,
    fit: 'direct',
    how: 'a ground sprite ring or a shape Wave (radius_from, radius_to, radius_ease), or the shock_ring recipe',
    check: ['top', 'side'],
  },
  {
    part: 'explosion',
    words: /\b(explo|blast|detonat|boom|kaboom|burst|bang|explosion|knall)/i,
    fit: 'direct',
    how: 'blob3d or smoke with lib_sim_explosion, a flash pair, debris, a shock ring and a shake',
    check: ['side', 'top'],
  },
  {
    part: 'rocks and debris',
    words: /\b(rock|stone|rubble|debris|boulder|chunk|gravel|fels|stein|geroell|geröll|brocken)/i,
    fit: 'direct',
    how: 'a debris layer (shape, count, cone_deg, gravity, bounce) with spawn_on floor dust; in the stylized look toon true for chunky outlined rocks, wood, stars or coins (shape 0, 3, 4, 2) with tint, spawn_pop and land_squash',
    check: ['side', 'top'],
  },
  {
    part: 'aura or glow',
    words: /\b(aura|glow|halo|radiance|shine|leucht|schein|glanz)/i,
    fit: 'direct',
    how: 'a ground sprite ring, a glow disc, rising motes (the rising_motes recipe), a light',
    check: ['three_quarter', 'top'],
  },
  {
    part: 'portal or magic circle',
    words: /\b(portal|rune|sigil|magic circle|summoning circle|glyph|portal|rune|zauberkreis|siegel)/i,
    fit: 'direct',
    how: 'a ground_mark or ground sprite with a rune texture and spin, a shape Spiral, embers with vortex',
    check: ['top', 'three_quarter'],
  },
  {
    part: 'pillar or column',
    words: /\b(pillar|column|tower|geyser|pillar|säule|saeule|turm)/i,
    fit: 'direct',
    how: 'a solid body, never a stack of puffs or a glow: two nested mesh cylinders on target:ground (outer size about [0.8, 2.9, 0.8] with top 0.6 and ramp 0.42 to 0.9, inner [0.42, 2.6, 0.42] with ramp 0.75 to 1), additive, erupting with stretch_from [0.6, 0.08, 0.6] to [1, 1, 1] (stretch_ease 4), fire noise panning up through them (material base lib_noise_streaks rotate 1.5708 with scroll [0, -1.3], distort noise_fbm with scroll, erode keyed to 0.95 at the end), flame tongues licking up their surface (material flame {amount 1, tongues 8 outside and 5 inside, height 0.9, speed 1.6 to 2.2}) and soft edges (fresnel invert 0.75, edges v0 0.12 and v1 0.4) so no box edge shows; a few flame flipbooks (smoke lib_sim_fire_body, emit column, count about 12), a burning ring and a burn mark at the base, dark smoke rolling off the top and a heat distort; from the high iso camera the open cylinders read as a ring, so it also needs what reads from above: a white-hot core disc on the ground under it (sprite mode 1, glow, ramp 0.75 to 1, about 1.3 m, additive) and thick streaks rising inside it (spark_field emit volume, extents [0.35, 0.05, 0.35], size 0.03, stretch 14, speed 5 to 10). Holy fire in the semi-real look keeps palette holy: the look draws it gold',
    check: ['side', 'iso'],
    blocks: ['layer:mesh', 'layer:smoke', 'layer:spark_field'],
    recipe: 'fire_column',
  },
  {
    part: 'tornado or whirlwind',
    words: /\b(tornado|whirlwind|cyclone|twister|wirbelsturm)/i,
    fit: 'direct',
    how: 'a mesh tornado with spin and twist, sparks with vortex, dust smoke at the base',
    check: ['side', 'top'],
    recipe: 'vortex_lift',
  },
  {
    part: 'shield or dome',
    words: /\b(shield|barrier|dome|bubble|ward|schild|kuppel|blase)/i,
    fit: 'direct',
    how: 'a shape Dome or mesh half_sphere with fresnel, a hit ripple on it, crystals for a break',
    check: ['side', 'top'],
  },
  {
    part: 'wings',
    words: /\b(wing|flügel|fluegel)/i,
    fit: 'direct',
    how: 'a mesh wings layer on the performer (anchor_follow continuous)',
    check: ['front', 'top'],
  },
  {
    part: 'darkness or shadow',
    words: /\b(shadow|dark|void|abyss|ink|corrupt|schatten|dunkel|finster)/i,
    fit: 'direct',
    how: 'smoke with a low ramp (ramp_hi under 0.3, additive 0), a darken disc, a grade layer that lowers lift',
    check: ['side', 'top'],
  },
  {
    part: 'moving or lifting the character',
    words: /\b(knock(s|ed|ing)? (\w+ ){0,2}back|launch|lift(s|ed|ing)? (it|them|him|her|the \w+|an \w+)|lifts? (\w+ )?(up|into the air)|into the air|throw(s|n)? (the |an )?(enemy|target)|fling|levitat|float(s|ing)?|hurl|push(es|ed)? (\w+ ){0,2}back|slam(s|med)? (the |an )?(enemy|target)|spin(s|ning)? (the |an )?(enemy|target)|drag(s|ged)? (the |an )?(enemy|target)|stretch(es|ed)? (the |an )?(enemy|target)|shrink|slow(s|ed|ing)? (it|them|him|her|the \w+)( down)?|frozen in place|hochheben|wegschleudern|schweb|verlangsam)/i,
    fit: 'direct',
    how: 'set_stage motions on the target (or performer), in order: knockback (distance, height, tumble), lift (height, bob, tilt; back is the seconds it takes to come down after end, give it so the target lands before the effect ends), spin (deg, axis up, forward or side), slam (height), freeze (rate 0 stops it, rate 0.3 slows it: the read of a slow), scale (to, a number or [x, y, z] to stretch), sink (depth), drag (along a curve), shake; each from start to end in effect seconds, back to return. Or target.pull {to, start, end, ease, lift, spin, tilt} for one path. Layers on its anchors with anchor_follow continuous follow it; layers that start later (a pop, a burst) sample where it is then',
    check: ['side', 'front'],
    blocks: ['motion:knockback', 'motion:lift', 'motion:spin', 'motion:slam', 'motion:freeze', 'motion:scale', 'motion:sink', 'motion:drag', 'motion:shake'],
  },
  {
    part: 'swallowing or teleporting the character',
    words: /\b(swallow|devour|engulf|verschlingen|verschluck)/i,
    fit: 'approximate',
    how: 'blobs or a ground sprite closing over the target while motions sink it (depth 1.9) or scale it to 0.05 inside a flash, and back for a teleport (back seconds, or a second scale at the new place via drag)',
    check: ['side', 'front'],
    limit: 'the character itself cannot dissolve or open up: it vanishes by sinking or shrinking behind something',
    blocks: ['motion:sink', 'motion:scale', 'layer:blobs'],
  },
  {
    part: 'changing the character',
    words: /\b(transform|morph|petrif|turn(s|ed)? (in)?to stone|dissolv(e|es) the (enemy|target)|melt(s)? the (enemy|target)|encase|frozen solid|verwandel|versteiner)/i,
    fit: 'approximate',
    how: 'freeze (motions freeze) and a shell round it: a mesh sphere grown in with deform noise and shatter (ice, stone), blobs (goo), instances shards; scale stretches or squashes the body; a hitflash with tint_at tints it',
    check: ['side', 'front'],
    limit: 'the character\'s own surface does not change: stone or ice reads from a shell and a tint around it, not from its skin',
    blocks: ['motion:freeze', 'motion:scale', 'deform:shatter', 'deform:noise', 'layer:mesh', 'layer:blobs'],
    recipe: 'ice_shell_shatter',
  },
  {
    part: 'physical simulation',
    words: /\b(cloth|fabric|hair|rope physics|soft ?body|ragdoll|fluid sim|simulat|stoff|haar|seil)/i,
    fit: 'approximate',
    how: 'ropes, chains and whips: a chain curve (simulated with gravity and drag, kicks) under a sweep or instances; soft bodies: blobs or deform inflate, wave and squash; else baked flipbooks (make_flipbook source render3d, or the lib_sim_* flipbooks)',
    check: ['side', 'three_quarter'],
    limit: 'only chains and ropes simulate at run time; cloth, hair and fluids are baked or shaped by parameters, so they do not react to the characters',
    blocks: ['curve:chain', 'layer:blobs', 'deform:inflate'],
  },
  {
    part: 'growing up a body or along a path',
    words: /\b(grow(s|ing)? (up|along|over|round|around)|climb|creep|spread(s|ing)? (up|over)|bloom|blossom|flower|leaves|leaf|ivy|vine|wächst|waechst|blüh|bluh|blatt)/i,
    fit: 'direct',
    how: 'a sweep along a helix curve from target:ground to target:head (count 2 or 3, place same, vary 0.5) with mod noise (amount 0.14: no clean spring) and grow (in 0.5, stagger), side shoots as short wander curves from the body, leaves as bigger instances shape crescent (about 0.24 m) along the same curve, blossoms as flat sphere petals round a few points at the head (gradient palette:sunburst for pink and gold)',
    check: ['three_quarter', 'side'],
    blocks: ['layer:sweep', 'layer:instances', 'curve:helix', 'mod:grow'],
    recipe: 'vines_grow_up',
  },
  {
    part: 'chain or rope',
    words: /\b(chains?\b|rope|shackle|fetter|tether|leash|kette|fessel|seil)/i,
    fit: 'direct',
    how: 'instances shape torus along a curve (orient tangent, roll 90, rotate_deg [90, 0, 0] so each link lies along the curve, size about [0.2, 0.26, 0.36], 7 to 9 per curve: fewer, bigger links read at game distance) assembling from a scatter (assemble, assemble_stagger), or a sweep along a chain curve that hangs and swings; to pull the target down, its motions freeze and drag',
    check: ['three_quarter', 'side'],
    blocks: ['layer:instances', 'curve:helix', 'curve:path', 'curve:chain', 'motion:drag'],
    recipe: 'chain_binding',
  },
  {
    part: 'serpent or dragon body',
    words: /\b(serpent|snake|dragon|wyrm|eel|worm|schlange|drache|wurm)/i,
    fit: 'direct',
    how: 'a sweep along an orbit, helix or path curve with mod travel (body 0.3 to 0.5: only a body length shows, sliding along it), width_keys thick at the head end, mod wiggle for the slither; a lunge is a second sweep on a path to target:chest with travel; the head is the sweep\'s head (kind serpent or dragon with horns, jaw degrees open, glowing eyes), riding the tip; fins or scales as instances along it',
    check: ['top', 'side'],
    blocks: ['layer:sweep', 'curve:orbit', 'curve:path', 'mod:travel', 'mod:wiggle'],
    recipe: 'fire_serpent',
  },
  {
    part: 'swarm forming a shape',
    words: /\b(swarm|flock|form(s|ing)? (a|an|into)|assembl|gather(s|ing)? into|coalesc|giant (hand|fist|face|skull|sword)|schwarm|formt)/i,
    fit: 'direct',
    how: 'instances (shards, spikes, discs) along curves that draw the shape: points curves for each stroke (a hand is a palm outline and five finger curves), assemble from a scatter (scatter_radius, scatter_from, assemble_stagger), disperse_at to burst apart; the shape can move with frames on its points or a move mod',
    check: ['game', 'side'],
    limit: 'the shape is drawn as strokes of pieces, not a solid sculpted surface',
    blocks: ['layer:instances', 'curve:points', 'mod:move'],
    recipe: 'swarm_hand',
  },
  {
    part: 'goo, slime or liquid body',
    words: /\b(goo|slime|ooze|blob|jelly|lava|magma|tar\b|acid|mercury|liquid (ball|mass|body)|schleim|glibber|klumpen)/i,
    fit: 'direct',
    how: 'a blobs layer: erupt (speed, cone_deg, gravity: squashed on the floor) with gather keys to draw it back into a ball, cluster or orbit round an anchor (center_from), merge for how much they melt together, clarity for jelly and water',
    check: ['side', 'three_quarter'],
    blocks: ['layer:blobs'],
    recipe: 'goo_eruption',
  },
  {
    part: 'bending, melting or morphing shapes',
    words: /\b(bend|twist|melt|morph|warp|wobbl|squash|stretch|bulg|pulsat|inflat|ripple|wav(e|y) (pillar|blade|mesh|body)|verbieg|schmilz|verdreh)/i,
    fit: 'direct',
    how: 'deform on a mesh, sweep or instances layer: bend, twist, taper, wave, noise, squash, inflate (bulges running along it with freq), melt (to a puddle), follow a curve; each animated with keys over the layer\'s life',
    check: ['side', 'three_quarter'],
    blocks: ['deform:bend', 'deform:twist', 'deform:wave', 'deform:melt', 'deform:inflate', 'deform:curve'],
  },
  {
    part: 'shattering or breaking apart',
    words: /\b(shatter|break(s|ing)? apart|crumble|splinter|fractur|explod(es|ing) into pieces|zerspring|zerbrech|zersplitter)/i,
    fit: 'direct',
    how: 'deform shatter on a mesh (sphere for a shell, cylinder for a pillar, a .glb): at a share of the life it breaks into cells that fly from origin, fall, tumble and shrink away; debris and a ring for the burst',
    check: ['side', 'three_quarter'],
    blocks: ['deform:shatter', 'layer:mesh', 'layer:debris'],
    recipe: 'ice_shell_shatter',
  },
  {
    part: 'whip or lash',
    words: /\b(whip|lash|crack(s|ing)? (a|the) whip|flog|peitsch)/i,
    fit: 'direct',
    how: 'a sweep (or lightning riding the curve: lightning2 with curves, branches and jag, so it reads as electricity and not a rope) along a chain curve from hand_r with kicks at the crack times, or a path curve with mod lash (times, amount, decay); a flash and sparks spawned at each crack',
    check: ['side', 'top'],
    blocks: ['layer:sweep', 'curve:chain', 'mod:lash', 'layer:lightning2'],
  },
  {
    part: 'funnel or lathe shape',
    words: /\b(funnel|cone of|vortex column|cyclone|vase|horn|trichter)/i,
    fit: 'direct',
    how: 'a sweep along a straight line with width_keys for the profile up its height (a lathe), twist and twist_speed, a scrolling noise material; instances on a rising spiral for debris; lift and spin on the target to carry it',
    check: ['side', 'top'],
    blocks: ['layer:sweep', 'curve:line', 'curve:spiral', 'motion:lift', 'motion:spin'],
    recipe: 'vortex_lift',
  },
  // 93d: parts briefs kept asking for that no capability named (blinks, rain, traps, lines along the ground, drains,
  // treasure, bombs, punches, puddles, rockets). Each says what builds it from real layers, curves and motions.
  {
    part: 'vanishing, blinking or teleporting',
    words: /\b(teleport|blink|vanish|disappear|reappear|warp(s|ing)? (to|behind)|dash(es)? behind|step(s)? through|verschwind|teleportier)/i,
    fit: 'approximate',
    how: 'the character goes with set_stage motions scale (to 0.02, start and end 0.06 s apart) inside a burst that hides it (petals, puffs, a flash), and comes back with back (seconds) at the same place, or with a second burst where a drag motion (curve path with from and to, relative) has carried it while it was gone and a second scale motion (to 50: motions multiply) restores it; layers on its anchors (chest, ground) with anchor_follow continuous follow it there; the burst plays twice: at the vanish and at the return, each 0.3 to 0.5 s, the second one bigger. Petals: sparks with lib_shape_petal_toon (anime: lib_anime_petal with cells [4, 4]) swirling (vortex) out and away, palette anime_sakura in the anime look',
    check: ['side', 'three_quarter'],
    limit: 'the body does not dissolve: it shrinks away inside the burst; keep the burst bigger than the body when it goes',
    blocks: ['motion:scale', 'motion:drag', 'layer:sparks', 'layer:puff'],
  },
  {
    part: 'rain or a shower from above',
    words: /\b(rain(s|ing)?\b|raindrop|shower|downpour|hail|drizzle|volley|meteor|comet|falling (from|out of) the sky|from the sky|from above|fall(s|ing)? (down )?(on|onto|around)|regen|hagel|meteor)/i,
    fit: 'direct',
    how: 'many small falls, not one: sparks (or a projectile per big piece) from origin about 2.5 m up with origin_radius over the area, direction [0, -1, 0], speed 6 to 10, stretch 3 to 5 for streaks (raindrops: lib_streak_soft; arrows and meteors: a projectile layer per piece from points up and behind to points round the target, with delay_jitter or staggered starts), and the landing as its own layers: spawn_from the falling layer with spawn_on hit (splash sprite, dust puff, a stuck arrow or a ground_mark) so every piece lands with a hit; start the fall inside the frame (2 to 3 m up: the main camera frames the target, so a fall from 6 m is not seen) and slant it a little toward the camera',
    check: ['three_quarter', 'side'],
    limit: 'a shower has no single hit frame: put impact on the first landing and let the rest stagger after it',
    blocks: ['layer:sparks', 'layer:projectile', 'layer:sprite', 'layer:puff'],
  },
  {
    part: 'trapped, frozen or held in place',
    words: /\b(trap(s|ped)?\b|lock(s|ed)? (it |them |the \w+ )?in( place)?|imprison|prison|cage|encase|stuck|immobili[sz]|hold(s)? (it|the \w+) (in place|still)|pin(s|ned)? (it|the \w+) down|root(s|ed)? (it |the \w+ )?in place|freez(e|es) (it|the \w+)|gefangen|festhalt|einfrier)/i,
    fit: 'direct',
    how: 'set_stage motions freeze on the target (rate 0) from the moment the shell closes to its break, shake (amount 0.02) while held; the shell: a crystals ring (count, radius 0.5, height 1.6, shatter_at) or a mesh sphere or a bubble with fresnel round target:chest grown in with pop_in, a ground_mark under it; the break: deform shatter or crystals shatter_at, debris and a ring at the break time, freeze ends there',
    check: ['side', 'three_quarter'],
    blocks: ['motion:freeze', 'motion:shake', 'layer:crystals', 'layer:mesh', 'deform:shatter'],
    recipe: 'ice_shell_shatter',
  },
  {
    part: 'a line from the caster to the target',
    words: /\b(in a line|a line of|line of|row of|along the ground|across the ground|toward(s)? the (target|enemy)|from (the )?(hero|caster|player|hand|feet) to|path to the|trail(s)? (along|across)|fissure|crack(s|ing)? open|reihe|linie)/i,
    fit: 'direct',
    how: 'the pieces placed on a line curve from the performer root (about [0.6, 0, 0]) to target:ground and revealed one after another: instances along it with appear (pieces pop in along the curve over appear seconds) or several layers with starts 0.05 to 0.08 s apart from the near end to the far end; a ground_mark or sweep (profile ribbon, flat) along the same curve grown with mod grow for the crack; the far end gets the big hit. The main camera frames the target, so make the far half the strongest',
    check: ['top', 'side'],
    blocks: ['curve:line', 'curve:path', 'layer:instances', 'layer:sweep', 'mod:grow'],
  },
  {
    part: 'drain or siphon toward the caster',
    words: /\b(drain(s|ing)?|siphon|leech|absorb(s|ing)?|drawn (in)?to|drawn (out|in|away)|draw(s|ing)? (\w+ ){0,3}(out of|from)|pull(s|ed|ing)? (\w+ ){0,3}out of|steal(s)? (life|blood|soul)|life ?steal|saug(t)? aus|entzieh)/i,
    fit: 'direct',
    how: 'streams from target:chest to hand_r. A liquid (blood, water, acid, lava) needs a body: a thick lit sweep (shading lit, profile circle, width 0.08 to 0.1, tip 0.06, roughness 0.08, specular 0.9, rim 0.7, pulse 0.45 with pulse_speed 3 so bulges run into the hand, ramp in the dark end of the liquid colour: about 0.36 to 0.52, material base noise_fbm scale [1, 3] scroll [0, -2.4] r_alpha 0 for the flow, and material liquid {amount 1, core 0.7, rim 0.8, rim_value 0.55, streaks 1, speed 2.4, breakup 0.22} so it reads wet, not as a ribbon) along a path curve (arc, side, s_curve) with mods grow (in 0.28) and retract (to tip: the tail pours into the hand), two thin side strands a beat later; droplets breaking off along it (spark_field emit path on the same curve, gravity), drops spattering at its end and a splash in the hand (sparks lib_shape_droplet), the wound bursting at the source, a wet decal (ground_mark blood_pool, lib_shape_splat sparks). Light, souls or energy: a flat unshaded sweep with mod travel (body 0.4) or sparks with attract_point at the hand; a pulse on the caster as it arrives and a hitflash on the target as it leaves',
    check: ['side', 'three_quarter'],
    blocks: ['layer:sweep', 'curve:path', 'mod:grow', 'mod:retract', 'mod:travel', 'layer:sparks', 'layer:spark_field'],
    recipe: 'liquid_stream',
  },
  {
    part: 'coins, gems or treasure',
    words: /\b(coins?\b|gems?\b|jewel|treasure|loot|gold(en)? (coins|bars)|diamond|münze|muenze|schatz|edelstein)/i,
    fit: 'direct',
    how: 'debris layers, one per kind: coins shape 2 (tint gold, shine 0.9), gems shape 1 (crystal; tint blue, red or green: one debris layer has one tint, so three layers for three colours), toon true, cone_deg 25 to 40 upward for a fountain, speed 3 to 5, gravity 10, bounce, spawn_pop and land_squash; glints (glint or sprite glint_ck) on top and a pop puff at the source',
    check: ['three_quarter', 'side'],
    blocks: ['layer:debris', 'layer:puff'],
  },
  {
    part: 'a box, chest or prop that opens',
    words: /\b(chest|crate|box\b|barrel|lid\b|treasure box|pops? open|opens? up|truhe|kiste|deckel)/i,
    fit: 'direct',
    how: 'make_mesh (free, procedural) for the body and a second one for the lid, each a mesh layer with glb "asset:<id>"; give the parts their own colours (make_mesh part color "#8a5a2e" for wood, "#c9a040" for the bands) and show them with material tint {vertex: 1, amount: 1}, or one colour for the whole mesh with tint {color: "#8a5a2e", amount: 0.9} (a noise base keeps a grain); the lid swings about its hinge: pivot at its back edge (e.g. [0, 0, -0.25] for a lid 0.5 deep, the side away from the camera, so the opening faces it) and rotate_keys [[0, [0, 0, 0]], [0.3, [0, 0, 0]], [0.45, [-110, 0, 0], "back", 0.4]]; the prop acts before what follows it: the lid is fully open (the "back" key\'s time) 0.1 s or more before the spill starts, and the spill rises from inside the box (origin at the opening, cone up and a little toward the camera), clear of the lid; a door or a lever the same with the pivot at its side or foot; size it to read from the main camera (a chest about 0.9 m wide in the stylized look); toon and outline in the stylized look; a puff and a glow out of the opening',
    check: ['three_quarter', 'side'],
    blocks: ['layer:mesh', 'layer:puff'],
  },
  {
    part: 'a bomb or rolling object',
    words: /\b(bomb|grenade|rolls?\b|rolling|bowling|cannon ?ball|fuse|bombe|rollt|lunte)/i,
    fit: 'direct',
    how: 'a body that is seen rolling: it travels along the ground inside the main camera\'s frame for at least half a second and spins about its axle as it goes (instances along a path curve or with scatter_center and assemble, spin [0, 0, -600], or a projectile), about 0.6 m across in the stylized look, in its own colours (make_mesh part color with tint vertex 1: a black body with a grey highlight, not white); or a projectile layer with an id: body_size 0.5 to 0.6, body_count 1, body_ramp [0.02, 0.12] for a dark toon ball, arc_height 0.1 to 0.3 low along the ground, sparkle_size and a small head_texture (lib_shape_ember_toon) for the fuse, puff_rate for a smoke trail; the blast layers spawn_from that id (spawn_on hit) so they start when it arrives; impact goes on the arrival (performer release plus the projectile life)',
    check: ['side', 'game'],
    blocks: ['layer:projectile', 'layer:puff', 'layer:debris'],
  },
  {
    part: 'a punch or fist',
    words: /\b(punch(es)?|fist|glove|uppercut|jab|haymaker|boxing|faust|boxhandschuh|schlag(t)? zu)/i,
    fit: 'direct',
    how: 'the fist: a mesh sphere (size about [0.6, 0.55, 0.55]: it must read at the main camera, so never smaller, toon, outline, ramp for its colour) at the target side of target:chest popping in at contact and held a few frames in front of the burst, not hidden in it; a spring arm: a sweep (profile circle, width 0.03) along a helix curve from hand_r to target:chest (radius 0.08, turns 6 to 8) grown in with mod grow over 0.08 s and drawn back with retract; a star impact sprite and a knockback motion on the target',
    check: ['side', 'three_quarter'],
    blocks: ['layer:mesh', 'layer:sweep', 'curve:helix', 'mod:grow', 'mod:retract', 'motion:knockback'],
  },
  {
    part: 'a puddle or sticky pool',
    words: /\b(puddle|pool|slick|honey|syrup|tar\b|glue|sticky|sludge|mud|pfütze|pfuetze|honig|klebrig|schlamm)/i,
    fit: 'direct',
    how: 'a water layer under the target (radius 1 to 1.4, swell 0.1, ripple low, roughness 0.05, specular 1, ramp for the colour: honey is a warm palette ramp 0.35 to 0.85, toon in the stylized look) that lasts the whole effect, a blobs or debris splat when it lands, a ground_mark rim; for sticky and slow: motions freeze rate 0.3 on the target while it stands in it, and a few drips (sparks with gravity, slow) on its legs',
    check: ['three_quarter', 'side'],
    blocks: ['layer:water', 'layer:blobs', 'layer:ground_mark', 'motion:freeze'],
  },
  {
    part: 'a rocket or firework',
    words: /\b(rocket|firework|flare gun|whoosh(es)? up|shoots? up|launch(es)? up|skyrocket|feuerwerk|rakete)/i,
    fit: 'direct',
    how: 'a rocket body about 0.9 m long and 0.25 m thick (smaller does not read at the game camera) as a projectile from the ground straight up (arc_height 0, from about [x, 0.1, z] to [x, 2, z]: higher is out of the main camera), trail and puff_rate for the smoke trail, sparkle_size for the sparks; the burst at its end with spawn_from its id: two or three debris layers of shape 4 (stars), each its own tint (one debris layer has one tint), cone_deg 180, low gravity, sparks with drag, a star sprite pop and a glow',
    check: ['side', 'game'],
    blocks: ['layer:projectile', 'layer:debris', 'layer:sparks'],
  },
  {
    part: 'petals or flowers',
    words: /\b(petal|blossom|cherry|sakura|rose|flower|bloom|blüte|bluete|blume)/i,
    fit: 'direct',
    how: 'sparks or spark_field with lib_shape_petal_toon (anime: lib_anime_petal, a 4 x 4 sheet: cells [4, 4]; a swirl: the flipbook lib_cel_petal_swirl, grid [6, 6]) that flutter (turbulence, spin_speed, low gravity) and swirl (vortex); the colour comes from the palette, so a pink palette: anime_sakura in the anime look, sakura elsewhere',
    check: ['three_quarter', 'side'],
    blocks: ['layer:sparks', 'layer:spark_field'],
  },
  {
    part: 'text or numbers',
    words: /\b(text\b|numbers?\b|damage number|letters|words?\b|schrift|zahl)/i,
    fit: 'none',
    how: 'a texture made with make_texture can carry a shape that reads as a glyph',
    check: ['game', 'three_quarter'],
    limit: 'the engine draws no text',
  },
];

export type PlannedPart = {
  /** The words of the brief this part comes from. */
  text: string;
  /** What builds it; empty when no capability names it (then plan it from the layer schema yourself). */
  matches: { part: string; fit: PartFit; how: string; check: ViewName[]; limit?: string; blocks?: string[]; recipe?: string }[];
};

export type PartsPlan = {
  /** True when the brief names more than one thing or anything the engine builds only approximately or not at all. */
  complex: boolean;
  parts: PlannedPart[];
  /** Parts no capability names: plan them by hand from get_layer_schema, or say they are not done. */
  unknown: string[];
  /** Parts the engine cannot build, with why: they go in the note to the user. */
  cannot: { part: string; why: string }[];
  /** The views that cover every matched part's check, at least two. */
  views: ViewName[];
  /** What to do with this plan, in one paragraph. */
  next: string;
  /** With unknown parts: every building block the engine has, to compose them from before saying it cannot. */
  catalogue?: string;
  /** The fragments of the shape recipes the parts name, and of the ones asked for by name. */
  recipes?: Record<string, RecipeFragment>;
  /** Recipe names asked for that do not exist, with the names that do. */
  unknownRecipes?: { asked: string[]; known: string[] };
};

/** Splits a brief into the phrases that each name one thing. Joining words (and, with, while, then, ...) split it. */
export function splitBrief(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/[,;.!?\n]|\s(?:and|with|while|then|plus|which|that|as|und|mit|während|waehrend|dann|die|der|das)\s/i)
    .map((s) => s.trim())
    .filter((s) => s.split(' ').filter(Boolean).length >= 1 && /[a-zäöüß]{3}/i.test(s));
}

/** The planning step: the brief in parts, each with what builds it, what is approximate or impossible and which views check it. */
export function planParts(text: string, opts: { recipes?: readonly string[] } = {}): PartsPlan {
  const fragments = splitBrief(text);
  const parts: PlannedPart[] = [];
  const unknown: string[] = [];
  for (const f of fragments) {
    const matches = CAPABILITIES.filter((c) => c.words.test(f)).map((c) => ({
      part: c.part,
      fit: c.fit,
      how: c.how,
      check: c.check,
      ...(c.limit ? { limit: c.limit } : {}),
      ...(c.blocks ? { blocks: c.blocks } : {}),
      ...(c.recipe ? { recipe: c.recipe } : {}),
    }));
    if (matches.length) parts.push({ text: f, matches });
    else if (f.split(' ').length >= 2) unknown.push(f);
  }
  const named = new Map<string, PlannedPart['matches'][number]>();
  for (const p of parts) for (const m of p.matches) if (!named.has(m.part)) named.set(m.part, m);
  const cannot = [...named.values()].filter((m) => m.fit === 'none').map((m) => ({ part: m.part, why: m.limit ?? 'the engine has no feature for it' }));
  const approx = [...named.values()].filter((m) => m.fit === 'approximate');
  const views: ViewName[] = [];
  for (const m of named.values()) for (const v of m.check) if (!views.includes(v)) views.push(v);
  for (const v of ['three_quarter', 'side', 'top'] as const) if (views.length < 2 && !views.includes(v)) views.push(v);
  const complex = named.size > 1 || approx.length > 0 || cannot.length > 0 || unknown.length > 0;
  const next = complex
    ? 'Write the plan part by part before you build: for each part its layers (from how), its beat and its size. Build every part; the nearest exemplar is a base for the parts it carries, never a reason to drop the others. ' +
      (approx.length ? `Approximate parts (${approx.map((m) => m.part).join(', ')}): build the stand-in and say in the note what it lacks (limit). ` : '') +
      (cannot.length ? `Parts the engine cannot build (${cannot.map((c) => c.part).join(', ')}): do not fake them with something else; say so in the note and in your answer. ` : '') +
      (named.size && [...named.values()].some((m) => m.recipe) ? `Recipes that build parts of it (the playbook's shape recipes, their layers and stage under recipes): ${[...new Set([...named.values()].map((m) => m.recipe).filter(Boolean))].join(', ')}. ` : '') +
      (unknown.length ? 'Unknown parts: compose them from the building blocks in catalogue (curves with mods under a sweep or instances layer, deformers, blobs, stage motions) before you call one not done; name it as not done only when no composition reads as it. ' : '') +
      `Check the result from at least two views (${views.slice(0, 3).join(', ')}): a part that only reads from one camera is not done.`
    : 'One part: start from the nearest exemplar and change what the brief asks. Check it from at least two views before you finish.';
  const asked = [...new Set((opts.recipes ?? []).map((r) => r.trim()).filter(Boolean))];
  const recipes = recipeFragments([...[...named.values()].flatMap((m) => (m.recipe ? [m.recipe] : [])), ...asked]);
  const missing = asked.filter((r) => !recipes[r]);
  return {
    complex,
    parts,
    unknown,
    cannot,
    views,
    next,
    ...(unknown.length ? { catalogue: catalogueText() } : {}),
    ...(Object.keys(recipes).length ? { recipes } : {}),
    ...(missing.length ? { unknownRecipes: { asked: missing, known: recipeNames() } } : {}),
  };
}

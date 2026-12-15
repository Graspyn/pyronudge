# Effect file format 0.2 (`fxgraph` 0.2)

Status: accepted (work package 30). Section 11 records the decisions taken in the review.

Version 0.2 is the one format change for three packages: characters and the stage (O1, package 30), sound (O2) and
the camera track with the realistic pack (O3). Everything those packages need in the file is defined here, so the
format changes once. Fields for O2 and O3 are defined and validated now, and ignored by the engine until their
package builds them.

Words used below:

- **Effect space**: the coordinate frame every 0.1 file is written in. Metres, Y up, origin on the ground. Today it
  is "the ground under the target (or under the caster for a cast), the attack travels along +X" (see
  `engine/fx/fx_game.gd`). 0.2 keeps this frame unchanged and puts the characters into it.
- **Effect time**: seconds from the start of the effect, as `start`, `life`, `impact` and `length` use it today.
- **Slot**: one of the two characters on the stage, `performer` (who does the move) or `target` (who is hit).

## 1. Compatibility

**Rule: 0.2 is 0.1 plus optional fields. Every field 0.2 adds has a default that reproduces 0.1 behaviour of the
effect layers exactly.** A 0.1 file is a valid 0.2 file except for its `version` string.

- **Loading.** The engine (`fx_graph.gd`), `app/shared/src/fxgraph.ts`, the exporters and the MCP tools accept
  `"version": "0.1"` and `"0.2"`. A 0.1 file is read as 0.2 with every new field at its default. Any other version
  is refused with a message naming the versions understood.
- **No visual change.** With the defaults, every layer is placed and timed exactly as in 0.1: `anchor` is `none`
  (positions in effect space), `start_at` is empty (start in plain seconds). The stage around the effect (which
  characters stand where) is chosen from `role`, which is not a property of the layers; the capture path used for
  scoring keeps today's box figure (`FX_STAGE=legacy`) until package O4 re-baselines scores, so scores do not move.
- **`check_graph.gd`.** It keeps composing the 115 jobs, writing them (now as 0.2), reading them back and comparing.
  It must stay at 0 differ. The build adds a second pass: every file in `effects/` as stored (0.1 text) is loaded,
  turned into a recipe, and compared with the same file with only `version` changed to `0.2`; the two recipes must be
  identical.
- **Writing.** The engine and the app always write 0.2. As today, only values that differ from the default are
  written, so an upgraded file differs from its 0.1 original only in the `version` line until the user sets a stage
  or an anchor. The app upgrades on save (a new effect version); it never rewrites stored versions in place.
- **Repository files.** `effects/stylized-mobile/` is regenerated as 0.2 in the build pull request (one-line
  change per file). `effects/samples/` stays at 0.1 on purpose, as load fixtures for the compatibility tests.
- **New layer types and parameters** do not need a new format version. They are added through
  `effects/schema/layers.json`, which the engine writes from its layer scripts. An unknown layer type or parameter is
  an error only against the schema of the build that reads the file: a newer file can fail in an older build, and no
  version bump is needed for that.
- **Old readers.** A 0.1-only reader refuses a 0.2 file (strict top level). Nothing outside this repository reads the
  format yet, so no down-conversion is provided; the export step (section 7) writes a flattened file that only uses
  0.1 layer timing.

## 2. Top level

New top-level fields, all optional. Order as written by the engine and by `orderGraph()`:

```
format, version, id, name, style_pack, target, class, role, palette, seed, scale, tier, length, impact, focus, tags,
stage, phases, sounds, camera, layers, extras
```

| Field | Type | Default | Package |
| --- | --- | --- | --- |
| `role` | `strike` \| `cast` \| `shot` \| `hit` \| `area` \| `buff` | inferred (section 2.1) | O1 |
| `stage` | object (section 3) | built from `role` | O1 |
| `phases` | list (section 6.3) | none | reserved, O2/O3 |
| `sounds` | list (section 6.1) | automatic cues as today | reserved, O2 |
| `camera` | object (section 6.2) | today's game view | O3, played since package 33 |
| `style_pack` | existing string, gains the value `realistic` | `stylized-mobile` | reserved value, O3 |

`role` is top level and not inside `stage` because it describes the effect, not the preview: it also drives the
agent's choices, timing alignment and, later, the sound and camera defaults.

### 2.1 Role inference

When `role` is missing it is inferred, at load time and never written back, from the first entry of `tags` (the
archetype the composer writes there):

| Archetype tag | Role | | Archetype tag | Role |
| --- | --- | --- | --- | --- |
| `melee_hit`, `heavy_slam` | `strike` | | `buff_aura`, `shield_dome`, `heal_pulse`, `level_up` | `buff` |
| `projectile` | `shot` | | `summon` | `cast` |
| `aoe_blast`, `lightning_strike`, `coin_burst` | `area` | | `death_poof`, `stun_stars` | `hit` |
| `ev_jab`, `ev_club`, `ev_piggy_ram` | `strike` | | `ev_*_hit` | `hit` |

`hero_*` archetypes are listed one by one in `effects/schema/stage.json` (`roles_by_tag`), written by the build from
the composer, so a new hero gets its role in one place. Anything not listed falls back to: has a `projectile` layer
→ `shot`; else `hit` (one target at the origin, which is today's picture).

## 3. `stage`

```json
"stage": {
  "performer": { "character": "default:fighter", "animation": "strike_heavy", "start": -0.31, "speed": 1.0,
                 "position": [-1.1, 0, 0], "facing": 0 },
  "target":    { "character": "default:target", "animation": "hit_heavy" },
  "ground": "meadow",
  "backdrop": "meadow"
}
```

`stage` is the preview setting of the effect: who stands where and what they do. It is not part of the effect
itself; exporters do not build characters from it (section 8). Every field is optional; a missing field takes the
value the role gives it (table below). A missing `stage` means "Automatic" in the app.

### 3.1 Slot fields (`performer`, `target`)

| Field | Type | Meaning |
| --- | --- | --- |
| `character` | `default:fighter` \| `default:target` \| `none` \| `asset:<id>` | Who stands in the slot. `none` leaves it empty (anchors and events still resolve, section 4.4 and 5.4). `asset:<id>` is a character asset of the user (section 7). |
| `animation` | string | Name of an animation of that character. For default characters one of the moves in `stage.json`. An unknown name plays the character's first animation (or rest pose) and reports a warning. |
| `start` | number (s) | Effect time at which the animation's time 0 plays. Missing: aligned automatically (section 5.2). |
| `speed` | number, > 0 | Animation playback rate. Default 1. |
| `position` | vec3 | Where the character's root stands, in effect space. |
| `facing` | number (deg) | Yaw around +Y. `0` = the character looks along +X, positive turns counter-clockwise seen from above (towards −Z). Missing: the slot looks at the other slot's position (or along +X / −X if the other slot is empty). |
| `events` | object `{name: seconds}` | Optional event times in animation seconds that override the character's own (section 5.1). The app writes this for `asset:` characters on save so the file is self-contained. |
| `scale` | number, > 0 | Reserved: size of the character, default 1. Characters keep their real size until this is built (open question 4). |

Animation time for a slot at effect time `t` is `a = (t − start) × speed`, clamped to `[0, animation length]`
(the first pose holds before, the last pose holds after), or wrapped for animations marked looping (`idle`). This is
a pure function of `t`: `seek(t)` sets the pose directly, so seeking twice gives the same pose and frame.

Root motion in an animation moves the character's root away from `position` as the animation says; `position` is
where the animation's own origin is placed.

### 3.2 `ground` and `backdrop`

- `backdrop`: `meadow` (today's green background and light), `dark` (the dark capture background), `neutral`
  (mid grey, even light, for judging colour), and the look-aware sets of spec 93a: `grit` (the semi-real look: worn
  dark flagstones with gritty earth in the gaps, normal-mapped and lit by the effect's lights, falling off into a
  near-black backdrop, a dim cold moonlight and the cool back light on the figures) and `calm` (the anime look: a soft,
  mid-toned, low-saturation sage ground with a paler disc under the characters, hazing into a grey-blue sky).
- `ground`: `meadow` (today's ground and plaza disc), `dark`, `neutral`, `grit`, `calm`, or `none` (no ground plane, the effect's
  own ground layers still draw). Default: the same value as `backdrop`.

Default `backdrop` is `meadow`, today's player.

### 3.3 Role defaults

`F` = `default:fighter`, `T` = `default:target`. Positions are in effect space; the facing column is the result of
the automatic "look at the other slot" rule.

| Role | Performer | Performer move | Target | Target move | Performer sync event → effect time |
| --- | --- | --- | --- | --- | --- |
| `strike` | F at `[-1.1, 0, 0]`, facing 0 | `strike_light` (`strike_heavy` for `heavy_slam` and class `heavy`) | T at origin, facing 180 | `hit_light` (`hit_heavy` with `strike_heavy`) | `contact` → `impact` |
| `shot` | F at `[-3.4, 0, 1.6]`, facing the target | `shoot` | T at origin | `hit_light` | `release` → launch time (5.2) |
| `cast` | F at origin, facing 0 | `cast` | `none` | — | `release` → launch time (5.2) |
| `area` | F at `[-3.4, 0, 1.6]` | `cast` | T at origin | `hit_heavy` | `release` → launch time (5.2) |
| `hit` | `none` | — | T at origin, facing 180 | `hit_light` (`knockdown` for `death_poof`) | — |
| `buff` | F at origin, facing 0 | `idle` | `none` | — | — |

The shot and area performer stands where today's projectiles start (`from` = `[-3.4, 1.4, 1.6]`), so the projectile
leaves near the hand without any change to the effect. The target's `contact` event is always aligned to `impact`.
`extras` (extra target positions, e.g. chain lightning) each get a `default:target` copy playing the target move.

## 4. Anchors

### 4.1 The anchor list

Every character provides the same named points. Each is a full transform (position and orientation), sampled from
the posed character at a given effect time.

| Anchor | Where | Orientation (+X, +Y) |
| --- | --- | --- |
| `root` | the character's root (origin of the animated skeleton, moves with root motion) | facing, up |
| `ground` | `hips` projected straight down onto the ground plane (y = 0) | facing, up |
| `hips` | hip / pelvis bone head | facing, up (yaw of the hips only) |
| `chest` | upper chest bone head | facing of the chest, up along the spine |
| `head` | head bone, at the middle of the head (head bone head + ⅓ of head height) | look direction, up of the head |
| `hand_l`, `hand_r` | palm centre (hand bone head + half of the hand bone towards the middle finger) | +X along the fingers, +Y back of the hand |
| `weapon_grip` | grip of the held weapon | +X along the blade (grip → tip), +Y the edge that leads a swing |
| `weapon_tip` | tip of the held weapon | same as `weapon_grip` |
| `foot_l`, `foot_r` | ball of the foot, on the sole | +X toes, +Y up |

`target:<name>` is the same point on the target (`target:chest`, `target:ground`, ...). A bare name is always the
performer. The full list of values for `anchor` is therefore `none`, the eleven names, and the eleven `target:`
names; `stage.json` lists them for the app.

The orientations follow one rule: an anchor's +X is "forward" for that body part, +Y "up", +Z = X × Y (the
character's right for `root`). Since effect space attacks along +X, a performer at the origin facing 0 has every
upright anchor's frame equal to effect space axes: an effect authored for the performer needs no rotation.

### 4.2 Layer parameters

Every layer type gains these parameters (on `fx_layer.gd`, so `dump_schema.gd` writes them for all types):

| Parameter | Type | Default | Meaning |
| --- | --- | --- | --- |
| `anchor` | string, choices from 4.1 | `none` | The point the layer is attached to. `none` = effect origin, today's behaviour. |
| `anchor_follow` | `spawn` \| `continuous` | `spawn` | `spawn`: the anchor is sampled once, at the layer's resolved `start`, and the layer stays there. `continuous`: sampled every frame at the current effect time. |
| `anchor_orient` | `none` \| `facing` \| `full` | `none` | Which rotation of the anchor the layer takes (4.3). |
| `anchor_to` | string, choices from 4.1 | `none` | Only `projectile` and `lightning`: the anchor of the `to` end (4.3). |
| `start_at` | string, choices from 5.3 | `""` | Event the layer's `start` counts from (section 5). |

`effects/schema/layers.json` gets `choices` for string parameters (today only int parameters have them, as
`"Label:value"`); for strings the list holds plain values. `fxgraph.ts` checks that a string parameter with
`choices` holds one of them.

### 4.3 How `offset` combines with an anchor (exact rule)

Let `A` be the anchor's transform at the sample time (position `A.p`, basis `A.B`), and let `R` be:

- `anchor_orient: none` → `R = I` (identity: effect space axes),
- `anchor_orient: facing` → `R` = rotation about +Y by the yaw of `A.B`'s +X projected onto the ground (stays
  upright),
- `anchor_orient: full` → `R = A.B` (orthonormalised).

The layer's node, which in 0.1 sits at the effect origin with identity rotation, is given the transform
`(R, A.p)`. Every position parameter of the layer is therefore read in that frame:

```
world = A.p + R · p          for p in offset, origin, center, near, move_to, from (and to without anchor_to)
direction_world = R · direction   (sparks)
```

So `offset` is added to the anchor point, rotated by the chosen orientation. With `anchor: none`, `A` is the effect
origin with identity rotation and nothing changes, which is the compatibility guarantee. With `offset: [0,0,0]` and
`anchor_orient` of any value, the layer origin is exactly on the anchor point (the engine test checks this within
1 cm at three held times).

Two-point layers (`projectile`, `lightning`): `from` follows `anchor` as above; `to` follows `anchor_to` with the
same rule and the same `anchor_orient`, `anchor_follow`. If `anchor_to` is `none`, `to` stays in the layer frame
(moves with `anchor`). This is what a hand-to-chest bolt needs: `anchor: hand_r`, `anchor_to: target:chest`, both
offsets zero.

Billboards (sprite copies facing the camera) keep facing the camera; `anchor_orient` turns their layout (offsets,
orbit plane, `spin_deg` around the view axis is unchanged), not the quad.

**`continuous` and things that leave the emitter.** Layers whose pieces are born over time (sparks, debris,
projectile puffs, sprite copies with a spawn spread) give each piece the anchor transform at that piece's birth time;
pieces already born stay in world space. Layers that are one object (a shape, a blob, a light, a single sprite copy)
move with the anchor each frame. Both are still pure functions of effect time, since the anchor is.

### 4.4 Anchors with an empty slot or a missing bone

- Slot `none`: the anchor comes from the default mannequin's rest pose placed at that slot's `position` and
  `facing` (the role default if the slot has none). An effect anchored to `target:chest` still lands at chest height
  where the target would stand. The app shows a warning chip, the engine does not.
- Bone not found on a user character: the fallback in section 7.3 applies and the character's report lists the
  anchor as estimated.

### 4.5 Coordinates

All anchors are in effect space at the scale of the character (no automatic resizing). `scale` (top level) still
scales the effect layers as today, around the effect origin, and does not scale anchor positions; an anchored layer's
own sizes and offsets are scaled. (Open question 4.)

## 5. Animation events

### 5.1 Event names and where they come from

Four standard events, each a time in animation seconds:

- `windup` — the move starts committing (start of the swing, start of the gather).
- `contact` — the weapon or body reaches the target; for hit moves, the moment the character is struck.
- `release` — the thing leaves the hand (shot, cast).
- `recover` — the move is over, the character returns to idle.

Other lowercase names (`step_l`, `land`, ...) are allowed and kept; they are there for sound in O2. A move does not
need all four; `stage.json` lists which events each default move has. Hit moves have `contact` at the first frame of
the reaction.

Source of event times, first match wins: the slot's `events` in the file → the character's data (default characters:
`stage.json`; user characters: the asset's stored events, section 7.4) → for `contact`/`release` without data, the
time of the highest speed of `weapon_tip` (or `hand_r`) in the animation, flagged as estimated.

### 5.2 Alignment of the characters to the effect

The effect's own times do not move: `impact` stays the authoritative time; characters are placed in time around it.

For each slot with no explicit `start`:

```
slot.start = sync_time − event[sync] / speed
```

- Target: `sync = contact`, `sync_time = impact`.
- Performer, `strike`: `sync = contact`, `sync_time = impact`.
- Performer, `shot`, `cast`, `area`: `sync = release`, `sync_time` = launch time = the smallest `start` of a
  `projectile` layer, or of a `lightning` layer whose `from` is lower than 3 m (a bolt from the hand, not from the
  sky), or `impact` if there is none.
- `hit`, `buff`: no performer sync; the performer (if any) starts its animation at 0.

The spec asked for `impact` to line up with `release` for `cast` and `shot`. The 7 projectile effects in the
repository use `impact` for the moment the projectile **arrives** (the projectile layer starts at 0 and its life
ends at `impact`), so aligning `release` with `impact` would show the bolt arriving as the hand lets go. The launch
time rule above gives the intended picture with no change to existing files. (Open question 1.)

`slot.start` is often negative: a strike's windup happens before the effect starts. The preview then plays a
**pre-roll**: the player starts the stage `preroll = min(1.0, max(0, −min over slots of slot.start))` seconds before
effect time 0, with no effect layers drawing, so the swing is seen in full. The timeline shows the pre-roll as a
greyed band left of 0. Effect time, `length` and every exported time are unchanged; pre-roll is preview only.

### 5.3 `start_at` on layers

`start_at` names the event a layer's `start` is measured from; `start` is then the offset in seconds (may be
negative). Values: `""` (plain seconds, default), `impact`, any performer event (`windup`, `contact`, `release`,
`recover`, custom names), and `target:<event>`.

Event `e` of a slot happens at effect time `E(slot, e) = slot.start + event[e] / speed`. Then:

```
resolved_start = start                       if start_at == ""
               = impact + start              if start_at == "impact"
               = E(performer, e) + start     if start_at == e
               = E(target, e) + start        if start_at == "target:" + e
```

With automatic alignment, `start_at: "contact"` on a strike equals `start_at: "impact"`; they differ once the user
sets the performer's `start` or `speed` by hand. There is no cycle: `impact` never depends on events.

### 5.4 Resolution to plain seconds (for exporters)

One pure function, `resolve(graph, characters) → graph`, defined once and implemented twice: in the engine
(`fx_stage.gd`, the reference) and in `app/shared` (TypeScript), with a shared fixture file of graphs and expected
numbers that both test suites run. Steps:

1. Role: `role` or inferred (2.1).
2. Slots: role defaults (3.3), overridden field by field by `stage`.
3. Events of each slot (5.1). An empty slot uses the events of its role's default move, so `start_at` works without
   a character.
4. `slot.start` (5.2).
5. Every layer: `start = resolved_start` (5.3), `start_at` removed. A resolved start below 0 is set to 0 and
   reported as a warning; a layer whose resolved start is past `length` is reported (it never draws, as in 0.1).
6. The output is a valid 0.2 graph with no `start_at` anywhere; `stage` is kept as metadata with every slot's
   `start` and `events` written out.

Sound cues (`fx_sound.gd`) and the timeline use resolved starts. The flattened file of step 6 is what every exporter
reads, so no exporter needs the character data.

## 6. Reserved for later packages

These fields are part of 0.2 now: `fxgraph.ts` validates their shape, the engine keeps them on load and save
(`to_graph` writes back what `to_recipe` read), and nothing plays them until their package. Times in all of them may
use `start_at` with the same meaning as on layers.

### 6.1 `sounds` (O2)

```json
"sounds": [ { "asset": "asset:<id>", "start": 0.0, "start_at": "contact", "gain": -3.0, "pitch": 0.0, "bus": "impact" } ]
```

A list of placed sounds. `asset` is a sound asset (`asset:<id>`, the existing `sound` kind) or a library sample
(`lib:<name>` from the mixer's sample library). `start` in seconds (with optional `start_at`), `gain` in dB (default
0), `pitch` in semitones (default 0), `bus` one of `sfx` (default), `impact`, `whoosh`, `ambience`, `voice`, which the
mixer uses for ducking and per-bus levels. A missing `sounds` means "automatic": the cue sheet from `fx_sound.gd` and
the mixer, as today. A present `sounds` (even `[]`) replaces the automatic mix entirely, so a file always says
whether a human chose its sound.

### 6.2 `camera` (O3, played since work package 33)

```json
"camera": {
  "keys": [
    { "t": 0.0, "position": [0, 4.3, 5.3], "target": [0, 0.9, 0], "fov": 38 },
    { "t": 0.0, "start_at": "contact", "orbit": { "around": "root", "yaw": 0, "pitch": 22, "distance": 5.8 },
      "target": "target:chest", "fov": 34, "ease": "inout" },
    { "t": 1.2, "start_at": "contact", "orbit": { "around": "root", "yaw": 18, "pitch": 26, "distance": 6.4 },
      "target": "target:chest", "fov": 38, "ease": "out", "cut": false }
  ],
  "shake": [ { "t": 0.0, "start_at": "contact", "strength": 0.12, "decay": 7, "frequency": 17 } ]
}
```

A keyed camera track in effect space (engine: `fx_camera.gd`). Each key:

- `t` in seconds, with optional `start_at` (section 5.3).
- Where the camera is, exactly one of:
  - `position`, a vec3 or an anchor name;
  - `orbit`: `around` (a vec3 or an anchor, default `root`), `yaw` in degrees (0 looks along -z, as the game view),
    `pitch` in degrees above the horizon (default 15), `distance` in metres (default 6).
- `target`: a vec3 or an anchor name such as `target:chest` (default `[0, 0.9, 0]`). Anchors are read at that key's
  time.
- `fov` in degrees, vertical (default 38, clamped to 5..120).
- `ease` (`linear`, `in`, `out`, `inout`, default `inout`) for the segment that ends at this key, and `cut: true` to
  jump to this key with no blend.

Before the first key the camera holds the first key, after the last key the last one. Two orbit keys around the same
point (within 0.5 m) blend along the orbit: yaw the short way round, pitch and distance linearly, so the camera
circles instead of cutting across. Any other pair blends the positions in a straight line.

`shake` is a list of shakes that add up: from `t` (with optional `start_at`) the camera and half as much its aim move by
up to `strength` m, falling off as `exp(-decay * s)`, `frequency` wiggles per second. Sines of fixed phases, no random
numbers, so a held frame shows the same shake every time. The `shake_offset` of camera shake layers stays additive on
top.

Missing `camera` keeps today's game view and plays exactly as before. In the web player the free camera of the
viewport (package 23) stays the default: the "Effect camera" button over the preview plays the track, and any move of
the free camera (drag, wheel, touch, a view button, Reset) turns it off again, back to the free camera as it was. The
button is off when the effect has no track or the player build predates it (`fxPlayer.setEffectCamera`,
`effectCamera`, `hasEffectCamera`). Captures play the track with `FX_SHOT_CAM=effect` (`tools/stage_shots.gd`).

### 6.3 `phases` (O2, O3)

```json
"phases": [ { "name": "charge", "start": 0.0, "end": 0.4 }, { "name": "strike", "start": 0.4, "end": 0.6 } ]
```

Named time ranges of the effect. Names are free lowercase words; the standard ones are `charge`, `release`,
`strike`, `travel`, `impact`, `linger`, `fade`. `start`/`end` in seconds, each with an optional `start_at`/`end_at`.
The timeline draws them as bands; sound (O2) can fill a phase with a loop and the camera (O3) can key per phase;
the agent may edit "the charge phase" by name. Phases do not change how layers play.

### 6.4 `style_pack: "realistic"` (O3)

The existing `style_pack` string gains the value `realistic`. It selects a texture set and default shading for the
pack, the characters' material (lit PBR instead of flat cel shading), and the backdrop lighting. It adds no field:
layer parameters are the same in both packs, and a parameter that means nothing in a pack is ignored there. A
realistic effect therefore stays a 0.2 file, and the stylized effects are untouched.

## 7. Character files

### 7.1 Format and limits

glTF binary (`.glb`) only, version 2.0. Checked on the server by parsing the file (the GLB header magic `glTF`,
version 2, then the JSON chunk), never by its name or type:

| Limit | Value | Counted as |
| --- | --- | --- |
| File size | 40 MB | bytes of the upload |
| Triangles | 100 000 | sum over mesh primitives with mode 4 (triangles) of index count / 3 (or vertex count / 3 without indices); strips and fans converted; each mesh counted once per node that uses it |
| Bones | 120 | the largest `joints` list of any skin |
| Animations | 20 | `animations` entries |
| Materials | 8 | `materials` entries |

A file over a limit is refused with a message naming the limit and the value found ("120 bones allowed, this file
has 163"). Compressed meshes are unpacked on upload: a file using `KHR_draco_mesh_compression` or
`EXT_meshopt_compression` is decoded by the API (the npm packages `draco3dgltf` and `meshoptimizer`, nothing fetched
at run time) and the plain file is checked and stored, because Godot's runtime glTF loader reads neither; a file whose
compressed data cannot be decoded is refused saying so. Still refused: `KHR_texture_basisu` and any extension listed in
`extensionsRequired` that Godot's runtime glTF loader does not support, with the extension named.

**References and scripts.** Buffers and images must be inside the GLB (the binary chunk or `data:` URIs). Any `uri`
that is not a `data:` URI is not followed, on the server or in the player: a missing image becomes the default
material colour, a missing buffer makes the mesh it feeds be dropped, each listed as a warning. glTF has no scripts;
`extras` and unknown extensions are kept as data and never executed. Embedded images are decoded only as PNG or
JPEG.

### 7.2 Mapping bones to anchors

Bone names are normalised first: a namespace prefix up to the last `:` or `|` is removed (auto-rigging tools and
DCC exports add one), then lower case, and `_`, `.`, `-` and spaces are removed after side tokens are read. Side is
read from `left`/`right`, a leading `l`/`r` + separator, or a trailing separator + `l`/`r`.

Known schemes, tried in this order; the first that finds `hips`, `chest`, `head`, both hands and both feet wins:

1. **VRM humanoid** (`VRMC_vrm` or `VRM` extension): its explicit humanoid bone map is used directly.
2. **Humanoid profile names** (the names Godot's `SkeletonProfileHumanoid` uses and many rigs share): `Hips`,
   `Spine`, `Chest`, `UpperChest`, `Neck`, `Head`, `LeftHand`/`RightHand`, `LeftFoot`/`RightFoot`, `LeftToes`, ...,
   including the same names behind a namespace prefix.
3. **Blender Rigify deform bones**: `DEF-spine`, `DEF-spine.003`, `DEF-spine.006` (head), `DEF-hand.L`,
   `DEF-foot.R`, `DEF-toe.L`.
4. **Blender metarig / generic `.L`/`.R`**: `spine`, `chest`, `head`, `hand.L`, `foot.R`, `toe.L`.
5. **Game-engine style lower case**: `pelvis`, `spine_01`..`spine_05` (the highest is `chest`), `neck_01`, `head`,
   `hand_l`, `hand_r`, `foot_l`, `ball_l`.

`chest` takes the upper chest if present, else the highest spine bone below the neck. Weapon: a bone (or a node
parented to a bone) named `weapon`, `sword`, `blade`, `prop` or `weapon_r`
(after normalisation) gives `weapon_grip` at its head; a child or end point named `*tip*`/`*end*` gives `weapon_tip`,
else the far end of the weapon mesh's bounds along the bone's axis.

If no scheme matches, the app shows the **mapping screen**: the skeleton as a tree with the 3D preview, one select
per anchor bone (`hips`, `chest`, `head`, `hand_l`, `hand_r`, `foot_l`, `foot_r`, optional weapon), pre-filled with
the best guesses by name similarity. The user confirms; the mapping is stored on the asset (7.4).

### 7.3 Fallbacks

- No weapon: `weapon_grip` = `hand_r`; `weapon_tip` = `hand_r` + 0.5 m × (height / 1.7) along the hand's +X.
  Reported as estimated.
- No foot bones: feet at the hips' x/z ± a quarter of the bounds' width, on the ground.
- **No skeleton** (a static prop, or meshes animated only by node transforms): anchors come from the bounds of the
  model in its rest pose, height `h`, width `w` along the character's right: `root` and `ground` at the bottom
  centre, `hips` 0.50 h, `chest` 0.72 h, `head` 0.92 h, `hand_l`/`hand_r` at 0.55 h and ± w/2, `foot_l`/`foot_r` on
  the bottom at ± w/4, `weapon_grip` = `hand_r`, `weapon_tip` at the top front. Node animations still play; the
  anchors follow the root node only. Reported as "static: anchors from bounds".
- A character's forward is glTF's +Z; the engine turns it so `facing: 0` looks along +X.
- Height outside 0.3 m to 5 m is a warning (wrong units are the usual cause), not a refusal.

### 7.4 What is stored with a character asset

Asset kind `character`, origin `user`. Stored next to the file (asset metadata, not in effect files): the list of
animations with lengths and whether they loop, the anchor → bone mapping and how it was found (`vrm`, a scheme name,
`user`, `bounds`), estimated anchors, the events per animation, warnings, height. Events come from the file if the
animation's `extras` has `{"events": {"contact": 0.42}}`, else the estimate of 5.1, and the user can move them in
the detail panel. When an effect is saved with an `asset:` character, the app copies that animation's events into the
slot's `events` so the file and its resolved timing do not change if the asset's data is edited later.

## 8. What Unity and Unreal exporters need

Exporters read the flattened graph of 5.4, so they see plain seconds and never character files. The `stage` is not
rebuilt in the target engine; it is preview only. What they map: each anchor name to the game's attach point — an
exporter writes a small table `anchor → bone or socket name` per game character, filled by the game team, and the
effect spawns at or attaches to that point (`spawn` = place at the point's world transform at the layer's start;
`continuous` = attach; `anchor_orient` picks the attach rule: `none` keeps world rotation and only follows the
position, `facing` keeps yaw only, `full` snaps rotation too). `target:*` anchors become a second, runtime-provided
transform (the hit target). Events become named animation markers (`fx_windup`, `fx_contact`, `fx_release`,
`fx_recover`) that the game fires the effect from, with the effect's `impact` (strike) or launch time (shot, cast)
as the offset between the marker and the effect's time 0. Coordinates are converted by the exporter from effect
space (metres, Y up, +X forward, right-handed) to the engine's axes and units. Reserved fields map the same way:
`sounds` to audio events with gain and pitch, `camera` to a sequencer or timeline track, `phases` to named sections.
Nothing in 0.2 refers to one engine's concepts.

## 9. Schema files and code touched in step 2

- `effects/schema/layers.json`: `graph_version` `0.2`; every layer type lists `anchor`, `anchor_follow`,
  `anchor_orient`, `start_at` (and `anchor_to` on `projectile`, `lightning`) with `choices` for strings.
- `effects/schema/stage.json` (new, written by the engine): roles and their defaults (3.3), `roles_by_tag` (2.1),
  anchor names with one-line descriptions, standard event names, backdrops, the default characters with their moves,
  lengths, looping flag and events, and the rest-pose anchor positions used for empty slots.
- `app/shared/src/fxgraph.ts`: version `0.1 | 0.2`, the new top-level fields, string `choices`, `resolve()`.
- `engine/fx/fx_graph.gd`: `VERSION = "0.2"`, accepts both, keeps reserved fields through a round trip.

## 10. Asks for later packages

Things O2 (sound) and O3 (camera, realistic) will need from the engine that this package does not build:

- **Sound**: custom animation events (`step_l`, `land`, `whoosh`) on the default moves, so footsteps and swing
  whooshes can be placed with `start_at`; a per-bus mixer in the web player (today audio is mixed offline); the
  resolved event times exposed on `window.fxPlayer` for the timeline and the mixer.
- **Camera**: an engine call that returns an anchor's transform at a given time (`fx_stage.anchor_at(name, t)`), so
  camera keys can target anchors; the pre-roll as part of the camera's time range; framing of two characters (the
  game view frames about 4.3 m, a shot performer at 3.4 m stands at the edge).
- **Realistic pack**: a material override hook per character (lit PBR, shadows on characters, rim light), a
  backdrop with an environment map, and motion-blur-friendly weapon trails (a trail layer type that samples
  `weapon_tip` over time; today's sweep sprites only approximate one).

## 11. Open questions (decided)

All seven were accepted as recommended in the review: the launch-time rule for shot and cast; `role` at top level;
pre-roll capped at 1 s and preview only; characters keep their size, with a per-slot `scale` reserved; default
`anchor_orient` is `none`; `effects/stylized-mobile/` regenerated as 0.2 while `effects/samples/` stays at 0.1; the
engine's `resolve()` is the reference with a TypeScript twin and a shared fixture.

1. **Shot and cast alignment.** The spec lines `impact` up with `release`. Existing projectile files use `impact`
   for arrival. *Recommendation:* the launch-time rule of 5.2 (release at the projectile's start, target contact at
   `impact`); no file changes.
2. **`role` top level or inside `stage`.** *Recommendation:* top level (section 2): it describes the effect, and
   later sound and camera defaults hang on it too.
3. **Pre-roll.** Show the windup before effect time 0 in the preview? *Recommendation:* yes, capped at 1 s, preview
   only, never exported (5.2). The alternative (characters only from time 0) shows strikes starting mid-swing.
4. **Scale and characters.** `scale` today scales the whole effect. Should it also resize the characters?
   *Recommendation:* no; characters keep their real size, anchors are not scaled, the anchored layer's own sizes are.
   If users ask for it, should a per-slot `scale` be reserved now, so it needs no new version? *Recommendation:*
   reserve it now as an optional slot field (default 1), ignored until needed.
5. **Default `anchor_orient`.** *Recommendation:* `none` — required for compatibility, and for the target (facing
   180) `facing` would mirror an effect's "towards the camera" offsets away from the camera.
6. **Regenerating `effects/stylized-mobile/` as 0.2.** *Recommendation:* yes in the build pull request (only the
   version line changes), keep `effects/samples/` at 0.1 as fixtures.
7. **Two implementations of `resolve()`.** *Recommendation:* engine is the reference, TypeScript twin in
   `app/shared`, shared fixture tested in both suites; the alternative (always resolving through Godot) makes every
   save and export depend on a Godot process.

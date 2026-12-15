# Cause and effect (plan D)

Four engine features that make effects feel physical: one layer can set off another, particles leave short trails,
force fields steer particles, and a beam layer connects two points. All of them are off by default. An effect that does
not use them plays exactly as before: the 115 stylized-mobile effects are pixel-identical.

## 1. Events between layers

Give a layer an `id`, then point another layer's `spawn_from` at it. The second layer is no longer played on its own.
Instead, a copy of it plays at each event of the first layer, at the place where the event happened.

| Field | Default | Meaning |
| --- | --- | --- |
| `id` | `""` | The name other layers use to refer to this layer. |
| `spawn_from` | `""` | The `id` of the layer whose events start this one. Empty means the layer plays as usual. |
| `spawn_on` | `hit` | Which events start a copy. `hit` is each piece's first contact: a spark or chunk reaching the floor, or a projectile or beam reaching its target. `floor` is every floor contact, bounces included. `death` is where each piece ends its life. |
| `spawn_max` | `6` | The most copies to play. When there are more events, the copies are spread evenly over them in time order. |

A copy starts `start` seconds after its event, so `start` becomes a delay. `start_at` and the anchor do not apply to a
spawned layer. A copy's own positions (`offset`, `origin` and so on) count from the event's point.

These layers produce events:

- `sparks` and `debris`: each piece's floor contacts, and the point where each piece dies.
- `projectile`: where the head lands. If the `to` end follows `anchor_to`, that is the target.
- `beam`: where and when the beam reaches its target (`hit`), and where it is at the end of its life (`death`).

GPU layers (`spark_field`, `embers`) are simulated on the graphics card, and the engine cannot read their particles
back, so they produce no events.

Copies can chain. A copy of a spawned layer produces events too: a projectile's hit spawns sparks, and the sparks'
floor contacts spawn glints.

Placement rules:

- Pieces of a copy that was born in the air still land on the real floor.
- A ground mark spawned in the air lies on the floor directly below its event.
- Each copy takes its randomness from its own seed, so adding a spawned layer never changes the layers around it.
- A held frame is the same picture every time.
- Spawned layers have no sound cue of their own.

Example: the impact sits where the bolt lands, the bolt's sparks leave glints where they bounce, and the chunks kick up
dust where they land:

```json
{"type": "projectile", "id": "bolt", "anchor": "hand_r", "anchor_to": "target:chest", "life": 0.4},
{"type": "sprite", "textures": ["lib_sim_explosion"], "spawn_from": "bolt"},
{"type": "sparks", "id": "hot", "spawn_from": "bolt", "count": 36, "bounce": 0.35, "ribbon": 0.12},
{"type": "flare", "offset": [0, 0.04, 0], "size": 0.35, "life": 0.3, "spawn_from": "hot", "spawn_on": "floor", "spawn_max": 10},
{"type": "debris", "id": "chunks", "spawn_from": "bolt", "count": 7},
{"type": "smoke", "count": 4, "size_to": 0.55, "spawn_from": "chunks", "spawn_max": 7}
```

Sample: `effects/samples/realistic/realistic__events__fire.fx.json` (hero view, 0.4 to 1.8 s):

## 2. Ribbons on particles

`sparks` and `debris` take `ribbon`, in seconds of trail (0 means off). Each piece then draws a strip through where it was
over that time. The strip is `ribbon_width` times the piece's size wide at the piece, and it narrows and fades to its
end. All strips of a layer are one mesh and one draw call.

On sparks, the strip follows the curve the piece flew, including gravity arcs, bounces, spirals and force fields, so it
reads as a real trail rather than a straight streak. On debris, it is a dusty strip coloured from the palette at the
chunk's `color_at`. `ribbon_texture` defaults to `lib_streak_soft`.

Sparks and debris without ribbons (top), and with them (bottom):

Projectiles already had their own ribbon (`trail_len`, `trail_width`, `trail_texture`). Good values are 0.08 to 0.15 s
for sparks and 0.2 to 0.3 s for debris.

## 3. Force fields

These fields work on CPU `sparks` and on GPU `spark_field` and `embers`. Positions are in the layer's space, so with an
anchor they move with it.

| Field | Meaning |
| --- | --- |
| `attract`, `attract_point`, `attract_radius` | Pull in m/s² towards the point. A negative value pushes away. The pull fades to nothing at the radius. On sparks, a radius of 0 means the same pull everywhere. |
| `vortex`, `vortex_center`, `vortex_pull` | Turn around the upright axis through the centre, in m/s². Positive turns counter-clockwise seen from above. `vortex_pull` pulls in towards the axis. On a spark field, the field reaches `vortex_radius` from the axis. |
| `turbulence`, `turbulence_scale`, `turbulence_speed` | Sparks: curl noise of that strength in m/s². Its swirls are about `turbulence_scale` m across and change at `turbulence_speed`. Curl noise has no divergence, so pieces swirl without piling up. Spark field: `turbulence` was already there; `turbulence_scale` now sets its swirl size (default 2.5, as before). |

On the GPU, `attract` is a sphere attractor. The vortex is a ring of six sphere attractors at two heights that push
along the circle, plus two at the centre that pull in, all children of the particle node. Vector-field attractors
would be simpler, but they do not run in the Compatibility renderer or the web player. A spark field reacts to attractors only when it has forces of its own, so one layer's attractor never pulls
another layer's particles.

Uses:

- Charge-ups: attract plus a vortex on the hand.
- Tornados: a vortex with an upward pull.
- Portals: a vortex with an inward pull.
- Drifting magic: turbulence.

Sample: `effects/samples/realistic/realistic__forces__arcane.fx.json`. The charge streams in to the hand on a curve,
and swirling sparks trail ribbons (0.3 to 0.92 s, close-up):

## 4. Beam layer

`beam` draws from `from` to `to`. `from` follows `anchor` and `to` follows `anchor_to`, as on a projectile. Use
`anchor_follow: continuous` so the beam keeps hitting a target that moves.

The beam is made of these parts:

- A white-hot core (`width`, `core_ramp`, `texture`).
- A wider coloured glow (`glow_width`, `glow_ramp`, `glow_opacity`, `glow_texture`). Both are camera-facing strips. Their texture flows towards the target at `scroll` repeats per second, every `tile` metres, and they wave sideways by `wobble` (still at both ends).
- `rings` energy rings that travel from the source to the target at `ring_speed`.
- A glow at the source (`source_size`).
- A splash and a wide flare where it lands (`splash_size`).

The beam reaches the target over `grow` seconds and flickers by `pulse`. It thins out over the last `fade_out` of its
life.

Its `hit` event is where and when it reaches the target, so impacts spawn from it. A beam tube mesh from the mesh layer
can become the beam's body later.

Sample: `effects/samples/realistic/realistic__beam__arcane.fx.json`. The beam runs from hand to chest. The hit burst,
flash, ring, sparks and light spawn from its hit, and the sparks' floor contacts spawn glints (0.95 to 1.95 s):

## Checks

`tools/test_cause_effect.gd`, run under `xvfb-run -a` with `--rendering-driver opengl3`, covers each rule above.

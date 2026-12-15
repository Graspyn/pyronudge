# The motion critic

Plan workstream F: the AI judges effects in motion, not from stills. A strip of eight stills hides most timing
problems: a hit two frames late, no anticipation, a body that hangs and then vanishes at once, an effect that is still
on screen when it ends. `render_clip` (MCP) and `check_motion` (the in-app agent) now measure the timing on every frame
and check it, and the in-app agent runs those checks before it saves.

## How it is measured

The probe renders the effect on the stage of the preview player at 30 fps (320 x 240, the three-quarter camera), and
the same stage without the effect (the graph with no layers) at the same moments, in one engine run. Every pixel that
differs from the bare stage is the effect, so the figures' own motion never counts. Screen shake is left out of both
(it moves the camera, which would make every pixel differ) and listed from the graph instead.

Per frame: energy (how much of the picture the effect changes), coverage (share of the screen it changes), added light
and the share burnt to white. From those curves (`app/api/src/agent/timing.ts`):

| Fact | What it is |
|---|---|
| `onset` | When the effect first shows (5 % of its peak) |
| `beats` | Up to five frames where the picture jumps by a sixth of the peak or more |
| `impactFrame` | The hit: the biggest beat within two frames of impact, else the biggest beat of all if it is a quarter of the peak. null: it only swells |
| `riseFrames` | Frames from the hit until the body stands at 60 % of its peak (1 to 3 for a hit) |
| `anticipation` | Something on screen for 0.1 s or more before the hit: from when, how long, how strong |
| `peak` | The moment of most effect, its coverage, added light and white |
| `holdS`, `fadeS` | From the hit until under half the peak; from there until under a tenth |
| `fadeShape` | `ease_out` (a fast drop, then a soft tail), `linear`, or `late_drop` (lingers, then vanishes within two frames) |
| `atEnd` | Share of the peak still on screen at the effect's last frame |
| `flashFrames`, `floodFrames`, `burnFrames` | Full-screen frames in runs of up to three (flashes, left out of peak, hold and fade), in longer runs (a body that fills the frame), and frames over 12 % white |

The curves come back too, every second frame in percent, so the agent can read the shape over time.

## The checks

Each check is `ok`, `warn`, `fail` or `info`, with one sentence on what to change.

- **impact_frame**: the hit lands within two frames of impact (where the performer's contact or release lines up). A
  hit up to 0.25 s off for a role that hits (strike, shot, hit, area, block) fails; farther away it is another beat and
  warns. A hit as far from impact as in the exemplar is fine: the dash bursts at its start, the shield forms before
  the blow.
- **rise**: a hit stands at full strength within 3 frames (or no slower than the exemplar plus one frame).
- **pops_off** (fail): more than 15 % of the peak on screen at the last frame.
- **fade_shape**: a late drop warns, unless the exemplar drops the same way.
- **anticipation**: warns when the exemplar builds up before the hit and this effect does not; names the move's
  anticipation phase when the graph has one.
- **coverage**, **burn**: fills the frame (without an exemplar), or burns to white for more than 4 frames.
- **vs_exemplar_hold**, **vs_exemplar_fade**, **vs_exemplar_coverage**: within half to twice the nearest exemplar's.

The nearest exemplar is the one of the graph's own kind (its kind tag, which an effect started from an exemplar
keeps) in its style, else the nearest to the words. Its facts ship in `effects/exemplars/clips/timing.json`, measured
with the same probe; `npm run exemplar-timing` measures the exemplars whose graph changed (about 15 s each, needs
Godot). A test fails when an exemplar changed since it was measured.

Calibration: all 24 exemplars were checked against their own facts. 22 pass with no fail. The two poison clouds fail
`pops_off`, and rightly: their cloud sprites start at the release with a life of 2.8 s, which outlives the effect's
length, so the cloud is cut off at its last frame (90 % and 52 % of its peak still on screen).

The heavy slam exemplar made worse on purpose (impact layers 0.2 s late, the windup trail removed) gets:

```
1 failing and 1 warning timing checks: impact_frame, anticipation.
fail impact_frame  The hit lands at 0.77 s, 7 frames late for impact 0.55 s.
warn anticipation  Nothing builds before the hit; the exemplar realistic__heavy_slam builds for 0.23 s.
ok   vs_exemplar_hold, vs_exemplar_fade, vs_exemplar_coverage (0.27 s, 0.67 s, 25 % of the screen, as the exemplar)
```

## Where the critic runs

- **MCP `render_clip`**: with `timing` (default) the answer carries `timing` (facts, curve, checks, the exemplar and a
  one-line verdict) next to the strip. The server's instructions, `make_effect` and the tools that save a version
  (`update_effect_layers`, `save_effect_version`, `use_exemplar`, `remix_effect`) say to check with it before calling
  an effect done.
- **The in-app agent**: `check_motion` shows the strip and the report (one render of the run's limit). `finish` runs
  the checks itself on a graph that changed in the run: a failing check holds the save back once with the report
  (its warns included); the next `finish` saves. Warns alone never hold a save, since they can be what the request
  asks for; the prompt makes `check_motion` part of the order of work so the model sees them. Without a clip renderer, after a
  run limit, or for an unchanged graph it does nothing, and a failed probe never blocks a save.

## The captures

- **Three-quarter camera** (`FX_SHOT_CAM=three_quarter` in `tools/stage_shots.gd`): 35 degrees round from the
  performer's side, 14 degrees down, aimed between the performer and the target and pulled back with their distance
  (25 m for a strike at 1.1 m, about 36 m for a cast from 3.8 m), snapped into place so every shot has the same
  framing. It depends only on the stage, so the effect and its bare stage are framed alike. The figures stand about
  three quarters of the frame high for a strike (from the wide camera: about a third).
- **Larger frames**: the strip is shot at 960 x 720 and laid out four to a row at 480 px (was six to a row at 400 px
  from 640 x 480).
- **Auto exposure**: when even the brightest 3 % of the darkest frame sits below a quarter of full brightness (the
  dark set), the whole strip gets one gamma lift (0.55 to 1): figures read, black stays black, white stays white, and
  brightness over time still compares. The answer says the lift. Timing is measured on the raw frames. The stage row
  of `render_frames` gets the same lift.
- `render_clip` takes `camera` (`three_quarter`, `wide`, `effect`) for the strip; the timing is always measured from
  the three-quarter camera.

The judge's clips (spec 60) and the exemplar gallery keep their own cameras and sizes.

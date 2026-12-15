# Sound in the effect (spec 31)

An effect's sound is the `sounds` list of its file (`docs/fxgraph-0.2.md`, section 6.1). A file without `sounds` is
automatic: the engine's cue sheet, mixed by the lab mixer. A present list, even `[]`, is what plays.

## Cues

`engine/fx/fx_sound.gd` is the one place that derives cues from layers. `engine/tools/cues_one.gd` prints the cue sheet
of a graph (`start_at` resolved first, as the player does); `--check` compares the cue sheets of the 115 composed
effects with `engine/tools/cues_115.json`, `--record` writes that fixture again after a deliberate change.

    godot --headless --path engine -s tools/cues_one.gd -- effects/samples/knight__melee_hit__team_blue.fx.json
    godot --headless --path engine -s tools/cues_one.gd -- --check

The API reads cues with it (`GET /api/effects/:id/sound-cues`, MCP and agent tool `get_sound_cues`).

## Prompts

`make_sound` with a `cue` sends: the type's fixed words (material, attack, tail), the element words of the effect's
palette, the caller's prompt, then `Single sound effect, no music, no voice.` The words per type are in
`app/shared/src/sound.ts` (`CUE_TYPES`); for example `hit` is "heavy impact hit, hard transient attack, short punchy
tail" and `fire` adds "fiery, burning". The length is the caller's `length_s`, else the cue's duration plus 0.3 s,
else the type's default. Every generated sound is trimmed to its first transient (first sample above 5 % of its peak)
and peak-normalised to -3 dBFS, and stored as a 16-bit WAV (no MP3 encoder delay, so onsets stay exact).

`auto_sound` picks one sound per cue type, the main hits first: a project sound tagged with the cue type (one of the
same palette first), else the starter library's sound for the type (`lib:<type>`, below). Nothing is generated unless
the caller asks with `generate: true`; then the sound model goes before the library (at most 6 new sounds per call,
inside `budgetUsd`, default 0.25 USD), and the library fills every type that could not be made (no key, the budget, the
daily limit), so no cue is left silent. What it makes is tagged with the cue type, its bus, the palette and
`auto-sound`. Each pick says its `source`: `project`, `library` or `made`.

## The starter library (no key needed)

`engine/sfx/` holds one sound per cue type (26, 2.3 MB): impacts, booms, whooshes, magic charge-ups and hits, glass,
rubble and coins, and four loopable beds (beam, rumble, wind, embers). They are drawn by our own code,
`engine/tools/gen_starter_sfx.py` (sine waves and filtered noise, numpy and scipy, a fixed seed per sound), so they are
CC0 like the other assets. 16-bit mono 44.1 kHz WAV, peak -3 dBFS; one-shots start on their transient, so a cue's time
is the sound's onset. `engine/sfx/library.json` lists each with its length, whether it loops, a description, tags and
the seed and hash it was made with. `python engine/tools/gen_starter_sfx.py` writes them again; `--check` compares.

A placed sound names one as `lib:<type>`; `set_sounds` refuses a name the library does not have. The API serves the
list at `GET /api/sound-library` and each file at `GET /api/sound-library/<name>.wav`; the server mix, the studio's
preview and the game export (`sounds/lib_<name>.wav`) all use the same files. `.gdignore` keeps Godot from importing
them; they are not in the web player.

## Your own sounds (`import_sound`)

A connected AI with its own sound model (or sounds synthesised in code) brings a WAV or MP3 in with `import_sound`, as
`import_image` does for pictures: `base64`, a public https `url`, or a `path` over stdio. It is stored as an AI sound of
the project (provider `external`, no cost), trimmed and normalised as a made sound is. With `cue` it is tagged with that
cue type and its bus, so `auto_sound` uses it for that type before the starter library.

## Placement and mixing rules

Ported from the lab mixer (`fx-lab/sfx/sfx_mix.py`), where they were tuned by ear. Placement defaults
(`placeSounds` in `app/shared/src/sound.ts`):

- one placed sound per cue, at the cue's time, on the type's bus;
- gain from the cue's strength: level 0.45 + 0.55 x strength (a weak cue sits about 7 dB under a full one);
- an impact-bus sound within 60 ms of `impact` gets +2 dB (the snap), other repeats of a type step back 1.4 dB each;
- repeats of a type get a seeded pitch of up to +-1 semitone (the mixer took another take at 0.93 to 1.07 speed);
- at most 12 sounds, the strongest kept.

Mixing (`engine/tools/mix_one.py` and the preview, `app/web/src/studio/audio.ts`):

- bus levels: impact 0 dB, voice -2 dB, sfx -4 dB, whoosh -5 dB, ambience -9 dB; a sound's `gain` adds to it;
- ducking: at the main hit (loudest impact-bus sound, nearest `impact` on a tie) everything else is 6 dB lower for
  80 ms, back over 150 ms;
- pitch by resampling (shorter and higher);
- the mix is scaled down so its peak is at most -1 dBFS; no limiter, so onsets do not move.

## The mixed WAV

The mixer is Python (numpy, ffmpeg only for MP3 input): Godot cannot decode audio to samples outside its audio
server, and the lab mixer was already Python. `run_forge.sh` with `FX_MIX=1` writes `<name>.wav` next to the frames for
every graph job with placed sounds (`forge_capture.gd` writes the resolved sounds into the capture json;
`FX_SOUND_ASSETS` is the folder of `asset:<id>` files; `lib:<name>` is read from `FX_SFX_LIB` when set, else from the
starter library `engine/sfx`). The API serves
the mix of a version at `GET /api/effects/:id/sound-mix`. `python -m pytest engine/tools/test_mix_one.py` checks every
onset within 10 ms of its start and the peak below 0 dBFS for 10 test effects.

## Studio

The timeline's Sound group has one bar per sound with its waveform: drag in time (snapped to 1/60 s, Alt for free),
Delete, mute (for this session, like hiding a layer), "Select in inspector". The inspector shows asset, start,
start_at, gain, pitch and bus. A file without `sounds` shows the cues as hollow "automatic" bars and the preview plays
each with its starter library sound; the first edit of one writes the whole list, each cue as `lib:<type>`, so what was
heard is what is saved. Starter sounds show as "<type> (starter)" with their waveform. Mute and volume sit in the status line, kept in `localStorage`; sound starts with
the first click or key on the page, as browsers require.

"""One mixed WAV per effect from its placed sounds (the `sounds` list of fxgraph 0.2, section 6.1).

Why Python and not GDScript: Godot cannot decode an MP3 or WAV to samples outside its audio server, and the lab's
mixer (fx-lab/sfx/sfx_mix.py) already did this job with numpy. The rules below are ported from it; they were tuned by
ear there. The browser preview (app/web/src/studio/audio.ts) applies the same levels, pitch and ducking, so the two
agree; a test checks every sound's onset in the WAV against its start (within 10 ms).

Input: a sheet, the capture json of forge_capture.gd or the one the API writes, with resolved start times:
    {"name": "fx", "length": 1.2, "impact": 0.4,
     "sounds": [{"asset": "asset:<id>" | "lib:<name>", "path": "/abs/file.wav", "t": 0.4,
                 "gain": -3.0, "pitch": 0.0, "bus": "impact"}]}
`path` wins; without it `asset:<id>` is looked up as <assets dir>/<id>.* and `lib:<name>` as <lib dir>/<name>_1.mp3
(or <name>.*), then in the starter library engine/sfx/<name>.wav. A sheet without `sounds` is automatic: it is mixed by the lab mixer from its cues, not here, and is
skipped with a note.

Rules (ported from sfx_mix.py):
  bus levels   impact 0 dB (hit, explosion, boom: gain 0.95 to 1.0 there), sfx -4 dB (shatter, zap, crystal, shock:
               0.5 to 0.8), whoosh -5 dB (swing, launch: 0.55 to 0.6), ambience -9 dB (beds: 0.28 to 0.45),
               voice -2 dB (just under the hits). A sound's own `gain` (dB) adds to its bus level.
  ducking      at the main hit (the loudest sound on the impact bus, the one nearest `impact` on a tie) every other
               sound is 6 dB lower (the mixer ducked its beds to 0.5) for 80 ms from the hit's start, then comes back
               over 150 ms (the mixer's release).
  pitch        `pitch` in semitones, by resampling (shorter and higher, as the mixer did). The placement defaults
               (app/shared/src/sound.ts) give repeats of a sound a small seeded pitch of up to +-1 semitone, as the
               mixer gave every repeat another take and 0.93 to 1.07 of the speed.
  peak         the mix is scaled down (never up) so its peak is at most -1 dBFS; no limiter, so onsets stay where
               they are. The track runs to the effect's end plus a 0.35 s tail, the last 0.3 s faded out.

Usage:
    python mix_one.py mix <sheet.json> [<sheet.json> ...] [-o out.wav | --out-dir DIR] [--assets DIR] [--lib DIR]
        one <name>.wav per sheet, next to the sheet unless told otherwise
    python mix_one.py mix-dir <capture dir> [--assets DIR] [--lib DIR]
        every capture json of a forge run that has placed sounds: <name>.wav next to the frames
    python mix_one.py prepare <in.mp3|wav> <out.wav>
        a generated sound as it is stored: trimmed to its first transient, peak at -3 dBFS, 16-bit mono 44.1 kHz
Needs numpy; ffmpeg only for files that are not 16-bit PCM WAV.
"""
import glob, json, os, subprocess, sys, wave
import numpy as np

SR = 44100
TAIL = 0.35
BUS_DB = {"impact": 0.0, "sfx": -4.0, "whoosh": -5.0, "ambience": -9.0, "voice": -2.0}
DUCK_DB = -6.0
DUCK_HOLD = 0.08
DUCK_RELEASE = 0.15
PEAK_MAX_DB = -1.0
PREPARE_PEAK_DB = -3.0
STARTER = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "sfx"))
ONSET = 0.05  # first transient: first sample above 5 % of the peak (the mixer's Take)


def db(x):
    return float(10 ** (x / 20.0))


def read_wav(path):
    with wave.open(path, "rb") as w:
        if w.getsampwidth() != 2 or w.getcomptype() != "NONE":
            raise ValueError("not 16-bit PCM")
        ch, rate, n = w.getnchannels(), w.getframerate(), w.getnframes()
        x = np.frombuffer(w.readframes(n), "<i2").astype(np.float32) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    if rate != SR:
        m = int(round(len(x) * SR / rate))
        x = np.interp(np.arange(m) * rate / SR, np.arange(len(x)), x).astype(np.float32)
    return x


def decode(path):
    """Mono float32 samples at 44.1 kHz."""
    if path.lower().endswith(".wav"):
        try:
            return read_wav(path)
        except (ValueError, wave.Error, EOFError):
            pass
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).copy()


def write_wav(path, y):
    pcm = (np.clip(y, -1.0, 1.0) * 32767.0).round().astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def prepare(src, dst):
    x = decode(src)
    pk = float(np.abs(x).max()) if x.size else 0.0
    if pk < 1e-5:
        raise ValueError("the sound is silent")
    loud = np.nonzero(np.abs(x) > pk * ONSET)[0]
    a = loud[0]
    b = min(len(x), loud[-1] + int(0.03 * SR))
    x = x[a:b] * (db(PREPARE_PEAK_DB) / pk)
    k = min(len(x) // 4, int(0.01 * SR))
    if k > 1:
        x[-k:] *= np.linspace(1.0, 0.0, k)
    write_wav(dst, x.astype(np.float32))
    return {"seconds": round(len(x) / SR, 3), "trimmedS": round(float(a) / SR, 3)}


def find_file(s, assets, lib):
    if s.get("path"):
        return s["path"]
    ref = str(s.get("asset", ""))
    kind, _, name = ref.partition(":")
    if kind == "asset" and assets:
        hits = sorted(glob.glob(os.path.join(assets, name + ".*")))
        return hits[0] if hits else None
    if kind == "lib":
        # the lab library when given, then the starter library of the repository (engine/sfx)
        for d in ([lib] if lib else []) + [STARTER]:
            for pat in (name + "_1.mp3", name + ".wav", name + ".*", name + "_*.mp3"):
                hits = sorted(h for h in glob.glob(os.path.join(d, pat)) if not h.endswith(".json"))
                if hits:
                    return hits[0]
    return None


def pitched(x, semitones):
    r = 2.0 ** (float(semitones) / 12.0)
    if abs(r - 1.0) < 1e-4:
        return x
    n = int(len(x) / r)
    return np.interp(np.arange(n) * r, np.arange(len(x)), x).astype(np.float32)


def main_hit(sounds, impact):
    best = None
    for i, s in enumerate(sounds):
        if s.get("bus") != "impact":
            continue
        key = (float(s.get("gain", 0.0)), -abs(float(s["t"]) - impact))
        if best is None or key > best[0]:
            best = (key, i)
    return None if best is None else best[1]


def mix(sheet, assets=None, lib=None, log=None):
    """The mixed track (float32, mono, 44.1 kHz) and, per sound, where it starts in samples."""
    length = float(sheet.get("length", 1.0))
    impact = float(sheet.get("impact", 0.0))
    sounds = [s for s in sheet.get("sounds", [])]
    n = int(round((length + TAIL) * SR))
    y = np.zeros(n, np.float32)
    hit = main_hit(sounds, impact)
    duck = None
    if hit is not None:
        h0 = int(round(float(sounds[hit]["t"]) * SR))
        env = np.ones(n, np.float32)
        a, b = max(0, h0), max(0, min(n, h0 + int(DUCK_HOLD * SR)))
        env[a:b] = db(DUCK_DB)
        c = min(n, b + int(DUCK_RELEASE * SR))
        if c > b:
            env[b:c] = np.linspace(db(DUCK_DB), 1.0, c - b)
        duck = env
    starts = []
    for i, s in enumerate(sounds):
        path = find_file(s, assets, lib)
        if not path or not os.path.exists(path):
            if log is not None:
                log.append("missing " + str(s.get("asset")))
            starts.append(None)
            continue
        x = pitched(decode(path), s.get("pitch", 0.0))
        g = db(BUS_DB.get(s.get("bus", "sfx"), BUS_DB["sfx"]) + float(s.get("gain", 0.0)))
        start = int(round(float(s["t"]) * SR))
        seg = x * g
        if start < 0:
            seg = seg[-start:]
            start = 0
        seg = seg[: max(0, n - start)]
        if duck is not None and i != hit:
            seg = seg * duck[start: start + len(seg)]
        y[start: start + len(seg)] += seg
        starts.append(start)
    k = min(n, int(0.3 * SR))
    if k > 1:
        y[-k:] *= np.linspace(1.0, 0.0, k)
    pk = float(np.abs(y).max()) if n else 0.0
    if pk > db(PEAK_MAX_DB):
        y *= db(PEAK_MAX_DB) / pk
    return y, starts


def mix_file(path, out, assets=None, lib=None):
    sheet = json.load(open(path))
    if "sounds" not in sheet:
        return None, "automatic sound: mixed by the lab mixer from the cues"
    log = []
    y, _ = mix(sheet, assets, lib, log)
    write_wav(out, y)
    return out, "; ".join(log)


def _opt(argv, name):
    if name in argv:
        i = argv.index(name)
        v = argv[i + 1]
        del argv[i: i + 2]
        return v
    return None


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    cmd, argv = argv[0], list(argv[1:])
    if cmd == "prepare":
        print(json.dumps(prepare(argv[0], argv[1])))
        return 0
    assets, lib = _opt(argv, "--assets"), _opt(argv, "--lib") or os.environ.get("FX_SFX_LIB")
    out_file, out_dir = _opt(argv, "-o"), _opt(argv, "--out-dir")
    if cmd == "mix-dir":
        files = [f for f in sorted(glob.glob(os.path.join(argv[0], "*.json"))) if not f.endswith(".score.json")]
    elif cmd == "mix":
        files = argv
    else:
        print(__doc__)
        return 2
    for f in files:
        name = os.path.basename(f)[: -len(".json")]
        out = out_file or os.path.join(out_dir or os.path.dirname(os.path.abspath(f)), name + ".wav")
        done, note = mix_file(f, out, assets, lib)
        print(f"{name}: {done or 'no wav'}{' (' + note + ')' if note else ''}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

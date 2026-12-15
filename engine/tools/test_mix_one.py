"""Checks of the mixer (mix_one.py): every sound starts where its sheet says (within 10 ms) and the mix peaks below
0 dBFS, for 10 test effects. run: python -m pytest engine/tools/test_mix_one.py"""
import json, os, random, subprocess, sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mix_one  # noqa: E402

SR = mix_one.SR
BUSES = ["impact", "sfx", "whoosh", "ambience", "voice"]


def burst(freq, seconds=0.06, lead=0.04, level=0.3):
    t = np.arange(int(seconds * SR)) / SR
    x = np.sin(2 * np.pi * freq * t) * np.exp(-t * 35) * level
    return np.concatenate([np.zeros(int(lead * SR)), x]).astype(np.float32)  # leading silence: prepare trims it


def onset(y, t, window=0.03):
    a, b = max(0, int((t - window) * SR)), int((t + window) * SR)
    seg = np.abs(y[a:b])
    return (a + int(np.nonzero(seg > seg.max() * 0.1)[0][0])) / SR


def test_prepare_trims_and_normalises(tmp_path):
    raw, out = str(tmp_path / "raw.wav"), str(tmp_path / "s.wav")
    mix_one.write_wav(raw, burst(300, level=0.2))
    info = mix_one.prepare(raw, out)
    x = mix_one.read_wav(out)
    assert abs(info["trimmedS"] - 0.04) < 0.002
    assert np.abs(x[:20]).max() > 0.01  # starts on the transient
    assert abs(20 * np.log10(np.abs(x).max()) - mix_one.PREPARE_PEAK_DB) < 0.1


def test_ten_effects_onsets_and_peak(tmp_path):
    rng = random.Random(31)
    files = []
    for k in range(4):
        raw, out = str(tmp_path / f"raw{k}.wav"), str(tmp_path / f"s{k}.wav")
        mix_one.write_wav(raw, burst(220 + 150 * k))
        mix_one.prepare(raw, out)
        files.append(out)
    for e in range(10):
        length = rng.uniform(0.8, 2.5)
        impact = rng.uniform(0.2, length / 2)
        sounds, t = [], rng.uniform(0.0, 0.1)
        while t < length - 0.1 and len(sounds) < 8:
            sounds.append({"path": rng.choice(files), "t": round(t, 3), "bus": rng.choice(BUSES),
                           "gain": rng.choice([0.0, -3.0, 2.0, 6.0]), "pitch": rng.choice([0.0, 0.0, -1.0, 1.0])})
            t += rng.uniform(0.12, 0.3)  # apart enough to see each onset
        sounds[min(1, len(sounds) - 1)]["bus"] = "impact"  # a main hit, so the others are ducked
        sheet = {"name": f"fx{e}", "length": length, "impact": impact, "sounds": sounds}
        path = tmp_path / f"fx{e}.json"
        path.write_text(json.dumps(sheet))
        subprocess.run([sys.executable, mix_one.__file__, "mix", str(path)], check=True, capture_output=True)
        y = mix_one.read_wav(str(tmp_path / f"fx{e}.wav"))
        assert abs(len(y) / SR - (length + mix_one.TAIL)) < 0.001
        assert 20 * np.log10(np.abs(y).max()) < 0.0
        for s in sounds:
            assert abs(onset(y, s["t"]) - s["t"]) <= 0.010, (e, s)


def test_automatic_sheet_is_skipped(tmp_path):
    path = tmp_path / "auto.json"
    path.write_text(json.dumps({"length": 1.0, "cues": [{"t": 0.2, "type": "hit", "s": 1.0, "d": 0.0}]}))
    out, note = mix_one.mix_file(str(path), str(tmp_path / "auto.wav"))
    assert out is None and "automatic" in note

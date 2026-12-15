"""The starter sound library (engine/sfx/<type>.wav): one sound per cue type of engine/fx/fx_sound.gd, drawn by this
code from sine waves and filtered noise, so effects have sound without any sound model or key.

Every sound is synthesised here (numpy and scipy.signal, a fixed seed per sound), so the files are ours and CC0 like
the rest of the assets (LICENSE-ASSETS.md). They are 16-bit mono 44.1 kHz WAV, which every browser and the mixer
(engine/tools/mix_one.py) read without a decoder. One-shots start on their transient (placement puts the cue time on
sample 0); the beds (beam, rumble, wind, embers) loop without a click. Peaks sit at -3 dBFS, as `prepare` leaves a
generated sound.

    python engine/tools/gen_starter_sfx.py            # writes engine/sfx/*.wav and engine/sfx/library.json
    python engine/tools/gen_starter_sfx.py --check    # the files match what the code makes now (exit 1 if not)
"""
import hashlib, io, json, os, sys, wave
import numpy as np
from scipy import signal

SR = 44100
PEAK_DB = -3.0
# every sound is brought to the same loudness (ITU-R BS.1770, gated), so a bright bed does not drown the hit; a sound
# that cannot reach it below PEAK_DB stays at the peak
LOUDNESS_LUFS = -21.0
OUT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "sfx"))
TOOL = "engine/tools/gen_starter_sfx.py"


# ---------------------------------------------------------------------------------------------- building blocks
def t_of(seconds):
    return np.arange(int(round(seconds * SR))) / SR


def noise(rng, seconds):
    return rng.standard_normal(int(round(seconds * SR)))


def brown(rng, seconds):
    x = np.cumsum(noise(rng, seconds))
    x = signal.lfilter([1, -1], [1, -0.995], x)  # take the drift out
    return x / (np.abs(x).max() + 1e-9)


def filt(x, kind, freq, order=2):
    sos = signal.butter(order, freq, btype=kind, fs=SR, output="sos")
    return signal.sosfilt(sos, x)


def svf(x, freqs, q=2.0, kind="band"):
    """Two state-variable filters in a row (12 dB per octave skirts) with a cutoff per sample (`freqs`, Hz), changed
    every 64 samples."""
    n = len(x)
    k = 1.0 / q
    block = 64
    for _stage in range(2):
        out = np.zeros(n)
        low = band = 0.0
        for i in range(0, n, block):
            g = 2.0 * np.sin(np.pi * min(float(freqs[i]), SR * 0.24) / SR)
            for j in range(i, min(n, i + block)):
                high = x[j] - low - k * band
                band += g * high
                low += g * band
                out[j] = band if kind == "band" else low if kind == "low" else high
        x = out / (q if kind == "band" else 1.0)
    return x


def sweep_filter(x, f0, f1, q=2.0, kind="band", curve=1.0):
    """svf with a cutoff gliding from f0 to f1 (log)."""
    return svf(x, glide(f0, f1, len(x) / SR, curve), q, kind)


def tone(freq_curve, seconds=None):
    """A sine whose frequency follows freq_curve (an array of Hz per sample)."""
    return np.sin(2 * np.pi * np.cumsum(freq_curve) / SR)


def glide(f0, f1, seconds, curve=1.0):
    u = (np.arange(int(round(seconds * SR))) / max(1, int(round(seconds * SR)) - 1)) ** curve
    return f0 * (f1 / f0) ** u


def exp_env(seconds, decay, attack=0.002):
    t = t_of(seconds)
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    return a * np.exp(-t / decay)


def fade(x, a=0.002, b=0.02):
    x = x.copy()
    na, nb = min(int(a * SR), len(x) // 2), min(int(b * SR), len(x) // 2)
    if na > 1:
        x[:na] *= np.linspace(0, 1, na)
    if nb > 1:
        x[-nb:] *= np.linspace(1, 0, nb)
    return x


def pad(x, seconds):
    n = int(round(seconds * SR))
    return np.pad(x, (0, max(0, n - len(x))))[:n]


def at(seconds, *parts):
    """Lays (start seconds, samples) parts over each other on a track `seconds` long."""
    y = np.zeros(int(round(seconds * SR)))
    for start, x in parts:
        s = int(round(start * SR))
        x = fade(x, 0.0, 0.005)[: max(0, len(y) - s)]
        y[s: s + len(x)] += x
    return y


def ping(freq, seconds, decay, partials=((1.0, 1.0),), attack=0.001):
    t = t_of(seconds)
    y = np.zeros_like(t)
    for ratio, amp in partials:
        y += amp * np.sin(2 * np.pi * freq * ratio * t) * np.exp(-t / (decay / ratio ** 0.5))
    return y * np.clip(t / attack, 0, 1)


def room(x, rng, seconds=0.35, mix=0.12):
    """A little space: the sound convolved with a short decaying noise tail."""
    ir = noise(rng, seconds) * np.exp(-t_of(seconds) / (seconds / 5))
    ir = filt(ir, "lowpass", 5000)
    wet = signal.fftconvolve(x, ir)[: len(x)]
    wet *= np.abs(x).max() / (np.abs(wet).max() + 1e-9)
    return x + mix * wet


def loop_seamless(x, overlap):
    """A loop: the last `overlap` seconds are crossfaded (equal power) into the start, then cut off."""
    k = int(overlap * SR)
    head, body, tail = x[:k], x[k:-k], x[-k:]
    w = np.linspace(0, np.pi / 2, k)
    joined = tail * np.cos(w) + head * np.sin(w)
    return np.concatenate([joined, body])


def crackle(rng, seconds, rate, lo=2000, hi=9000, grain=0.004):
    """Sparse little pops: `rate` per second, each a short band-passed click of random size."""
    y = np.zeros(int(round(seconds * SR)))
    count = rng.poisson(rate * seconds)
    g = int(grain * SR)
    for _ in range(count):
        s = rng.integers(0, max(1, len(y) - g))
        y[s: s + g] += rng.standard_normal(g) * np.exp(-np.arange(g) / (g / 4)) * rng.uniform(0.2, 1.0)
    return filt(y, "bandpass", [lo, hi])


# ------------------------------------------------------------------------------------------------------ sounds
def s_charge(rng):
    d = 1.0
    t = t_of(d)
    f = glide(180, 1300, d, curve=1.6) * (1 + 0.012 * np.sin(2 * np.pi * 7 * t))
    body = tone(f) * 0.5 + tone(f * 2.01) * 0.25 + tone(f * 3.0) * 0.1
    swell = (t / d) ** 1.8
    air = sweep_filter(noise(rng, d), 400, 5000, q=3, curve=1.5) * 0.6
    y = (body + air) * swell
    snap = at(d, (d - 0.06, ping(2400, 0.06, 0.012, ((1, 1), (2.7, 0.4))) + filt(noise(rng, 0.06), "highpass", 3000) * exp_env(0.06, 0.006)))
    y = y * (t < d - 0.06) + snap * 1.4
    return room(fade(y, 0.02, 0.01), rng)


def s_swing(rng):
    d = 0.5
    t = t_of(d)
    env = np.exp(-((t - 0.16) / 0.07) ** 2)
    y = sweep_filter(noise(rng, d), 500, 3200, q=4, curve=0.7) * env
    y += sweep_filter(noise(rng, d), 3000, 900, q=6) * env * 0.4
    return fade(y, 0.0, 0.03)


def s_launch(rng):
    d = 0.55
    thump = tone(glide(140, 55, 0.18)) * exp_env(0.18, 0.05)
    air = sweep_filter(noise(rng, d), 2600, 500, q=2.5) * exp_env(d, 0.12, attack=0.004)
    click = filt(noise(rng, 0.01), "highpass", 2500) * exp_env(0.01, 0.002)
    return fade(at(d, (0, thump * 0.9), (0, air * 0.8), (0, click * 0.5)), 0.0, 0.04)


def s_fly(rng):
    d = 1.0
    t = t_of(d)
    env = np.sin(np.pi * np.clip(t / d, 0, 1)) ** 1.5
    y = sweep_filter(noise(rng, d), 700, 2400, q=5, curve=1.2) * env
    y += filt(noise(rng, d), "bandpass", [150, 600]) * env * 0.35
    y *= 1 + 0.15 * np.sin(2 * np.pi * 11 * t)
    return fade(y, 0.0, 0.05)


def s_hit(rng):
    d = 0.6
    click = filt(noise(rng, 0.012), "highpass", 3000) * exp_env(0.012, 0.0025) * 0.5
    body = tone(glide(190, 62, 0.35, curve=0.5)) * exp_env(0.35, 0.09)
    crunch = filt(noise(rng, 0.25), "bandpass", [400, 2500]) * exp_env(0.25, 0.03) * 0.6
    thud = filt(noise(rng, 0.4), "lowpass", 260) * exp_env(0.4, 0.08)
    y = at(d, (0, click * 0.7), (0, body * 1.0), (0, crunch * 0.6), (0, thud * 1.2))
    return room(fade(y, 0.0, 0.05), rng, mix=0.15)


def s_boom(rng):
    d = 1.0
    sub = tone(glide(75, 32, d, curve=0.4)) * exp_env(d, 0.28, attack=0.004)
    rum = filt(brown(rng, d), "lowpass", 180) * exp_env(d, 0.35, attack=0.01)
    knock = filt(noise(rng, 0.05), "bandpass", [200, 1500]) * exp_env(0.05, 0.012)
    y = at(d, (0, sub * 1.0), (0, rum * 0.9), (0, knock * 0.4))
    return fade(y, 0.0, 0.1)


def s_explosion(rng):
    d = 1.5
    blast = sweep_filter(noise(rng, d), 6000, 250, q=0.8, kind="low", curve=0.4) * exp_env(d, 0.3, attack=0.003)
    sub = tone(glide(90, 35, 0.8, curve=0.5)) * exp_env(0.8, 0.2)
    deb = crackle(rng, d, 70, 1500, 7000, 0.006) * np.clip((t_of(d) - 0.12) / 0.2, 0, 1) * np.exp(-t_of(d) / 0.6)
    y = at(d, (0, blast * 1.0), (0, sub * 0.9), (0, deb * 1.4))
    return room(fade(y, 0.0, 0.15), rng, 0.5, 0.2)


def s_shock(rng):
    d = 0.8
    whump = tone(glide(95, 38, 0.4, curve=0.6)) * exp_env(0.4, 0.1, attack=0.008)
    sweep = sweep_filter(noise(rng, d), 2200, 160, q=1.2, kind="low", curve=0.5) * exp_env(d, 0.2, attack=0.006)
    dust = filt(noise(rng, d), "bandpass", [800, 4000]) * np.clip((t_of(d) - 0.05) / 0.1, 0, 1) * np.exp(-t_of(d) / 0.25)
    y = at(d, (0, whump), (0, sweep * 0.9), (0, dust * 0.25))
    return fade(y, 0.0, 0.08)


def s_zap(rng):
    d = 0.5
    t = t_of(d)
    f = 95 * (1 + 0.5 * filt(rng.standard_normal(len(t)), "lowpass", 60) * 8)
    buzz = signal.sawtooth(2 * np.pi * np.cumsum(np.clip(f, 30, 400)) / SR) * 0.5
    buzz = filt(buzz, "bandpass", [200, 6000])
    y = (buzz * 2.0 + crackle(rng, d, 220, 2500, 10000, 0.002)) * exp_env(d, 0.11, attack=0.001)
    return fade(y, 0.0, 0.04)


def s_beam(rng):
    d = 2.0
    t = t_of(d + 0.4)
    # whole cycles in the loop: 110 Hz and its partials, the wobble at 1.5 Hz
    hum = sum(a * np.sin(2 * np.pi * 110 * k * t + p) for k, a, p in ((1, 0.6, 0), (2, 0.35, 1.1), (3, 0.18, 2.3), (5, 0.08, 0.4)))
    hum *= 1 + 0.2 * np.sin(2 * np.pi * 1.5 * t)
    sheen = filt(noise(rng, d + 0.4), "bandpass", [1800, 4200], order=3) * 0.03
    return loop_seamless(hum + sheen, 0.4)


def s_rumble(rng):
    d = 2.0
    x = filt(brown(rng, d + 0.5), "lowpass", 120, order=4) * 1.6
    x += filt(noise(rng, d + 0.5), "bandpass", [60, 300]) * 0.08
    return loop_seamless(x, 0.5)


def s_crystal(rng):
    d = 0.8
    y = np.zeros(int(d * SR))
    for i, f in enumerate((2093, 2637, 3136, 3951, 4699)):
        p = ping(f * rng.uniform(0.995, 1.005), d - i * 0.05, 0.25, ((1, 1), (2.76, 0.3), (5.4, 0.1)))
        y += at(d, (i * 0.05, p * (0.9 - 0.1 * i)))
    y += at(d, (0, filt(noise(rng, 0.02), "highpass", 5000) * exp_env(0.02, 0.004) * 0.6))
    return room(fade(y, 0.0, 0.05), rng, 0.6, 0.25)


def glass_pings(rng, d, count, lo, hi, start=0.0, spread=0.5):
    y = np.zeros(int(d * SR))
    for _ in range(count):
        s = start + rng.exponential(spread / 3)
        if s > d - 0.05:
            continue
        f = rng.uniform(lo, hi)
        y += at(d, (s, ping(f, 0.25, rng.uniform(0.03, 0.09), ((1, 1), (2.4, 0.4))) * rng.uniform(0.15, 0.6)))
    return y


def s_shatter(rng):
    d = 1.0
    crack = filt(noise(rng, 0.05), "highpass", 1800) * exp_env(0.05, 0.01)
    body = filt(noise(rng, 0.3), "bandpass", [2000, 9000]) * exp_env(0.3, 0.06)
    y = at(d, (0, crack * 1.0), (0, body * 0.5)) + glass_pings(rng, d, 26, 2500, 7500, 0.02, 0.6)
    return room(fade(y, 0.0, 0.08), rng, 0.4, 0.15)


def knock(rng, f, size):
    g = 0.06
    return filt(noise(rng, g), "bandpass", [f * 0.6, f * 1.6]) * exp_env(g, 0.012 * size) * size


def s_rubble(rng):
    d = 1.0
    parts = [(0, knock(rng, 350, 1.0)), (0, filt(noise(rng, 0.2), "lowpass", 300) * exp_env(0.2, 0.05))]
    for _ in range(34):
        s = rng.exponential(0.22)
        if s < d - 0.06:
            parts.append((s, knock(rng, rng.uniform(250, 1600), rng.uniform(0.2, 0.9) * np.exp(-s / 0.6))))
    return fade(at(d, *parts), 0.0, 0.08)


def s_shards(rng):
    d = 0.8
    y = at(d, (0, filt(noise(rng, 0.02), "highpass", 3000) * exp_env(0.02, 0.004) * 0.7))
    y += glass_pings(rng, d, 12, 4000, 9000, 0.0, 0.45)
    return fade(y, 0.0, 0.06)


def coin(rng, size):
    f = rng.uniform(2800, 4200)
    return ping(f, 0.3, 0.08, ((1, 1.0), (1.47, 0.5), (2.09, 0.35), (2.56, 0.2))) * size


def s_coins(rng):
    d = 1.0
    parts = []
    for c in range(5):
        s, gap, size = rng.uniform(0, 0.04) if c else 0.0, rng.uniform(0.09, 0.15), rng.uniform(0.6, 1.0)
        while s < d - 0.1 and size > 0.05:
            parts.append((s, coin(rng, size)))
            s += gap
            gap *= 0.72
            size *= 0.6
    return room(fade(at(d, *parts), 0.0, 0.06), rng, 0.25, 0.12)


def s_crack(rng):
    d = 0.6
    parts = [(0, filt(noise(rng, 0.03), "bandpass", [900, 6000]) * exp_env(0.03, 0.005))]
    for _ in range(5):
        s = rng.uniform(0.005, 0.06)
        parts.append((s, filt(noise(rng, 0.02), "bandpass", [600, 4000]) * exp_env(0.02, 0.004) * rng.uniform(0.3, 0.7)))
    parts.append((0, filt(noise(rng, 0.25), "lowpass", 400) * exp_env(0.25, 0.04) * 0.6))
    parts.append((0.02, crackle(rng, 0.5, 90, 800, 5000, 0.003) * np.exp(-t_of(0.5) / 0.15) * 0.8))
    return fade(at(d, *parts), 0.0, 0.05)


def s_poof(rng):
    d = 0.6
    t = t_of(d)
    env = np.clip(t / 0.015, 0, 1) * np.exp(-t / 0.12)
    y = sweep_filter(noise(rng, d), 2500, 350, q=0.9, kind="low", curve=0.5) * env
    return fade(y, 0.0, 0.05)


def s_dust(rng):
    d = 0.5
    thud = tone(glide(110, 60, 0.15)) * exp_env(0.15, 0.03, attack=0.003)
    sand = filt(noise(rng, d), "bandpass", [1500, 7000]) * exp_env(d, 0.08, attack=0.01)
    grit = crackle(rng, d, 120, 2000, 8000, 0.002) * np.exp(-t_of(d) / 0.12)
    return fade(at(d, (0, thud * 0.8), (0, sand * 0.35), (0, grit * 0.6)), 0.0, 0.05)


def s_twinkle(rng):
    d = 0.6
    notes = (1568, 2093, 2349, 3136, 3520)  # a pentatonic run, up
    parts = [(i * 0.045, ping(f, d - i * 0.045, 0.16, ((1, 1), (2.0, 0.2), (3.01, 0.1))) * (1 - 0.1 * i)) for i, f in enumerate(notes)]
    shimmer = filt(noise(rng, d), "bandpass", [6000, 12000]) * exp_env(d, 0.15, attack=0.02) * 0.08
    return room(fade(at(d, *parts) + shimmer, 0.0, 0.05), rng, 0.4, 0.2)


def s_embers(rng):
    d = 1.5
    bed = filt(noise(rng, d + 0.3), "lowpass", 900) * 0.08
    pops = crackle(rng, d + 0.3, 30, 1500, 8000, 0.005) * 1.6
    small = crackle(rng, d + 0.3, 120, 3000, 10000, 0.0015) * 0.5
    return loop_seamless(bed + pops + small, 0.3)


def s_sizzle(rng):
    d = 1.0
    t = t_of(d)
    am = 0.5 + 0.5 * filt(rng.standard_normal(len(t)), "lowpass", 30) * 6
    hiss = filt(noise(rng, d), "highpass", 4500) * np.clip(am, 0, 1.5)
    y = (hiss * 0.5 + crackle(rng, d, 160, 2500, 11000, 0.002) * 1.2) * exp_env(d, 0.35, attack=0.004)
    return fade(y, 0.0, 0.08)


def bubble(f, size):
    d = 0.06
    return np.sin(2 * np.pi * np.cumsum(glide(f, f * 1.8, d, 0.7)) / SR) * exp_env(d, 0.018, 0.002) * size


def s_bubbles(rng):
    d = 1.5
    parts = [(0, bubble(420, 1.0))]
    for _ in range(26):
        parts.append((rng.uniform(0.0, d - 0.08), bubble(rng.uniform(280, 900), rng.uniform(0.25, 0.8))))
    bed = filt(noise(rng, d), "bandpass", [200, 900]) * 0.03
    return fade(at(d, *parts) + bed, 0.0, 0.1)


def s_drips(rng):
    d = 1.5
    def drip(f):
        dd = 0.09
        return np.sin(2 * np.pi * np.cumsum(glide(f, f * 2.4, dd, 0.5)) / SR) * exp_env(dd, 0.02, 0.001)
    parts = [(0, drip(900))] + [(s, drip(rng.uniform(700, 1400)) * rng.uniform(0.4, 0.8)) for s in (0.33, 0.61, 0.98, 1.24)]
    return room(fade(at(d, *parts), 0.0, 0.1), rng, 0.3, 0.25)


def s_leaves(rng):
    d = 1.5
    t = t_of(d)
    grains = (rng.random(len(t)) < 0.004).astype(float)
    grains = np.convolve(grains, np.hanning(int(0.012 * SR)), "same")
    rustle = filt(noise(rng, d), "bandpass", [1800, 7000]) * np.clip(grains, 0, 1)
    swirl = 0.6 + 0.4 * np.sin(2 * np.pi * 0.9 * t)
    env = np.clip(t / 0.01, 0, 1) * np.clip((d - t) / 0.5, 0, 1)
    return fade((rustle * swirl + filt(noise(rng, d), "bandpass", [600, 2000]) * 0.05) * env, 0.0, 0.05)


def s_wind(rng):
    d = 2.0
    n = d + 0.6
    t = t_of(n)
    # both wobbles repeat every d seconds, so the loop's seam lands on the same filter and level
    lfo = 0.65 + 0.35 * np.sin(2 * np.pi * t / d * 2 + 0.6)
    centre = 700 * 2 ** (0.9 * np.sin(2 * np.pi * t / d + 1.3))
    y = svf(noise(rng, n), centre, q=4) * lfo
    y += filt(noise(rng, n), "bandpass", [150, 500]) * 0.35 * lfo
    return loop_seamless(y, 0.6)


# name: (function, loops, description, tags)
SOUNDS = {
    "charge": (s_charge, False, "rising magical swell that ends on a sharp snap", ["charge", "swell", "magic", "rising"]),
    "swing": (s_swing, False, "fast airy weapon swing whoosh, short swish tail", ["swing", "whoosh", "air", "fast"]),
    "launch": (s_launch, False, "projectile launch, punchy thump with an airy release", ["launch", "whoosh", "thump", "release"]),
    "fly": (s_fly, False, "projectile flying past, swelling and fading whoosh", ["fly", "whoosh", "pass-by", "swell"]),
    "hit": (s_hit, False, "heavy impact hit, hard click and punchy low body", ["hit", "impact", "punchy", "heavy"]),
    "boom": (s_boom, False, "deep low boom, sub thump and rumble tail", ["boom", "impact", "sub", "low"]),
    "explosion": (s_explosion, False, "explosion burst, sharp attack and crackling debris tail", ["explosion", "impact", "burst", "debris"]),
    "shock": (s_shock, False, "ground shockwave, low whump with a dusty tail", ["shock", "whump", "ground", "low"]),
    "zap": (s_zap, False, "electric zap, buzzing arc with crackles", ["zap", "electric", "buzz", "crackle"]),
    "beam": (s_beam, True, "steady magical energy hum, loops", ["beam", "hum", "energy", "loop"]),
    "rumble": (s_rumble, True, "low earth rumble bed, loops", ["rumble", "low", "earth", "loop"]),
    "crystal": (s_crystal, False, "crystals growing, glassy chimes with a ringing tail", ["crystal", "chime", "glassy", "ring"]),
    "shatter": (s_shatter, False, "glassy shatter, sharp crack and tinkling shards", ["shatter", "glass", "crack", "shards"]),
    "rubble": (s_rubble, False, "rocks and rubble clattering down and settling", ["rubble", "rocks", "clatter", "debris"]),
    "shards": (s_shards, False, "small glass shards scattering, bright clinks", ["shards", "glass", "clink", "bright"]),
    "coins": (s_coins, False, "metal coins scattering and bouncing", ["coins", "metal", "jingle", "bounce"]),
    "crack": (s_crack, False, "dry stone crack with a gritty tail", ["crack", "stone", "dry", "gritty"]),
    "poof": (s_poof, False, "soft smoke puff, airy poof and quick fade", ["poof", "smoke", "soft", "puff"]),
    "dust": (s_dust, False, "dust puff, soft thud and sandy tail", ["dust", "thud", "sand", "soft"]),
    "twinkle": (s_twinkle, False, "magic sparkle, rising bell run and shimmer", ["twinkle", "sparkle", "bell", "magic"]),
    "embers": (s_embers, True, "crackling embers bed, soft pops, loops", ["embers", "crackle", "fire", "loop"]),
    "sizzle": (s_sizzle, False, "sizzling sparks, hiss and crackle fading out", ["sizzle", "hiss", "sparks", "crackle"]),
    "bubbles": (s_bubbles, False, "bubbling liquid, soft rising blips", ["bubbles", "liquid", "blip", "wet"]),
    "drips": (s_drips, False, "a few liquid drips in a small space", ["drips", "liquid", "drop", "wet"]),
    "leaves": (s_leaves, False, "rustling leaves swirling past", ["leaves", "rustle", "nature", "swirl"]),
    "wind": (s_wind, True, "gusting magical wind, swelling and easing, loops", ["wind", "gust", "air", "loop"]),
}


# these swell in from silence on purpose: the cue marks where the swell starts
SWELLS = {"charge", "fly"}


def finish(x, loops, swells=False):
    x = np.nan_to_num(np.asarray(x, np.float64))
    x -= x.mean() if loops else 0.0
    if not loops and not swells:
        # placement puts the cue on sample 0: start on the first transient (5 % of the peak), as `prepare` does
        pk = np.abs(x).max()
        x = x[max(0, np.nonzero(np.abs(x) > 0.05 * pk)[0][0] - 8):]
    if not loops:
        # and end where it falls under -60 dB of the peak, with a 10 ms fade
        pk = np.abs(x).max()
        x = fade(x[: np.nonzero(np.abs(x) > 1e-3 * pk)[0][-1] + int(0.01 * SR)], 0.0, 0.01)
    x = x * (10 ** (PEAK_DB / 20) / (np.abs(x).max() + 1e-12))
    return x * min(1.0, 10 ** ((LOUDNESS_LUFS - loudness(x)) / 20))


def loudness(x):
    """Integrated loudness in LUFS (ITU-R BS.1770-4: K-weighting, 400 ms blocks, absolute and relative gates)."""
    # K-weighting at 44.1 kHz: the high shelf and the high pass of the standard
    b1, a1 = [1.53090959966, -2.65116903469, 1.16916686922], [1.0, -1.66375011220, 0.71265753483]
    b2, a2 = [1.0, -2.0, 1.0], [1.0, -1.98916967363, 0.98919159781]
    y = signal.lfilter(b2, a2, signal.lfilter(b1, a1, x))
    n, hop = int(0.4 * SR), int(0.1 * SR)
    if len(y) < n:
        y = np.concatenate([y, np.zeros(n - len(y))])
    z = np.array([np.mean(y[i: i + n] ** 2) for i in range(0, len(y) - n + 1, hop)])
    lk = -0.691 + 10 * np.log10(z + 1e-20)
    z = z[lk > -70]
    if len(z) == 0:
        return -70.0
    rel = -0.691 + 10 * np.log10(z.mean()) - 10
    z = z[-0.691 + 10 * np.log10(z) > rel]
    return float(-0.691 + 10 * np.log10(z.mean()))


def wav_bytes(x):
    pcm = (np.clip(x, -1, 1) * 32767).round().astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    return buf.getvalue()


def build():
    files, index = {}, []
    for i, (name, (fn, loops, desc, tags)) in enumerate(SOUNDS.items()):
        seed = 3100 + i
        x = finish(fn(np.random.default_rng(seed)), loops, name in SWELLS)
        data = wav_bytes(x)
        files[f"{name}.wav"] = data
        index.append({
            "name": name, "file": f"{name}.wav", "seconds": round(len(x) / SR, 3), "loop": loops,
            "description": desc, "tags": tags,
            "source": {"tool": TOOL, "seed": seed, "sha256": hashlib.sha256(data).hexdigest()},
        })
    doc = {
        "about": "The starter sound library: one sound per cue type, synthesised by " + TOOL + ". CC0 (LICENSE-ASSETS.md).",
        "sampleRate": SR, "sounds": index,
    }
    files["library.json"] = (json.dumps(doc, indent=2) + "\n").encode()
    return files


def main(argv):
    files = build()
    if "--check" in argv:
        bad = [n for n, b in files.items() if not os.path.exists(os.path.join(OUT, n)) or open(os.path.join(OUT, n), "rb").read() != b]
        print("starter sounds: " + ("ok" if not bad else "differ: " + ", ".join(bad)))
        return 1 if bad else 0
    os.makedirs(OUT, exist_ok=True)
    for n, b in files.items():
        with open(os.path.join(OUT, n), "wb") as f:
            f.write(b)
    total = sum(len(b) for b in files.values())
    print(f"wrote {len(files) - 1} sounds to {OUT} ({total / 1e6:.2f} MB)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

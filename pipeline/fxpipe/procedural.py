"""Free local raw pictures for textures and paint flipbooks when no image model is at hand (spec 95b).

When neither the connected AI nor an image key can make a picture, make_texture and make_flipbook still answer: this
paints one greyscale element in the form get_texture_brief asks of an image model (flat black, or flat magenta for
smoke, opaque and decal; nothing touches the borders), so the usual converter turns it into an engine texture. The
words of the prompt pick a shape where they can (ring, star, spark, beam, shard, drop, crack, scorch ...). Everything
is drawn with numpy: free, offline, and the same for the same seed.

    python -m fxpipe procedural --kind glow --seed 3 --out raw.png "a jagged electric star"
"""
from __future__ import annotations

import math
import re

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from .common import Array, FxPipeError

#: the texture kinds and the paint flipbook kinds (a still, animated in code)
KINDS = ("glow", "strip", "smoke", "opaque", "decal", "crescent", "burst", "puff", "flame", "magic", "splash")
MAGENTA_KINDS = ("smoke", "opaque", "decal", "puff")
SIZE = 1024


def _has(text: str, *words: str) -> bool:
    return any(re.search(rf"\b{w}", text) for w in words)


def _grid(n: int) -> tuple[Array, Array]:
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    return (x + 0.5) / n * 2 - 1, (y + 0.5) / n * 2 - 1


def _noise(rng: np.random.Generator, n: int, sigma: float) -> Array:
    a = gaussian_filter(rng.standard_normal((n, n)).astype(np.float32), sigma, mode="wrap")
    return a / (np.abs(a).max() + 1e-6)


def _glow(rng: np.random.Generator, n: int, text: str) -> Array:
    x, y = _grid(n)
    r = np.hypot(x, y)
    ang = np.arctan2(y, x)
    if _has(text, "ring", "shock", "wave", "halo", "circle"):
        v = np.exp(-((r - 0.55) / 0.07) ** 2) * (0.85 + 0.15 * _noise(rng, n, 12))
        return np.clip(v + 0.35 * np.exp(-((r - 0.55) / 0.2) ** 2), 0, 1)
    core = np.exp(-(r / 0.16) ** 2)
    halo = 0.45 * np.exp(-(r / 0.42) ** 2)
    rays = 0.0
    if _has(text, "star", "spark", "flare", "ray", "burst", "flash", "electric", "lightning", "twinkle"):
        k = int(rng.integers(4, 9))
        spikes = np.abs(np.cos(ang * k / 2 + rng.uniform(0, math.pi))) ** 18
        rays = spikes * np.exp(-(r / 0.75) ** 2) * (0.7 + 0.3 * _noise(rng, n, 6))
    if _has(text, "rune", "glyph", "sigil", "magic", "arcane"):
        k = int(rng.integers(5, 8))
        poly = np.cos(math.pi / k) / np.cos((ang % (2 * math.pi / k)) - math.pi / k)
        rays = rays + 0.8 * np.exp(-((r - 0.5 * poly) / 0.025) ** 2)
    return np.clip(core + halo + rays, 0, 1)


def _strip(rng: np.random.Generator, n: int, text: str) -> Array:
    x, y = _grid(n)
    t = (x + 1) / 2  # along the strip, 0 = tail, 1 = head
    if _has(text, "beam", "laser", "ray"):
        width = 0.08 + 0.01 * _noise(rng, n, 30)
        taper = np.clip(np.minimum(t, 1 - t) * 10, 0, 1)
    else:  # slash, trail: thick head, thin tail
        width = 0.03 + 0.14 * t**1.5
        taper = np.clip((1 - t) * 12, 0, 1) * np.clip(t * 3, 0, 1)
    body = np.exp(-(y / np.maximum(width, 1e-3)) ** 2) * taper
    streaks = 0.75 + 0.25 * gaussian_filter(rng.standard_normal((n, 1)).astype(np.float32), 3).repeat(n, 1) / 1.0
    v = body * np.clip(streaks, 0, 1.2)
    # keep the margin the converter expects
    return np.clip(v * (np.abs(x) < 0.85) * (np.abs(y) < 0.85), 0, 1)


def _crescent(rng: np.random.Generator, n: int, text: str) -> Array:
    x, y = _grid(n)
    r = np.hypot(x, y + 0.25)
    ang = np.arctan2(y + 0.25, x)
    span = (ang > -math.pi * 0.95) & (ang < -math.pi * 0.05)
    along = np.clip((ang + math.pi * 0.95) / (math.pi * 0.9), 0, 1)
    width = 0.02 + 0.12 * np.clip(np.sin(along * math.pi), 0, 1) ** 1.2
    v = np.exp(-((r - 0.6) / np.maximum(width, 1e-3)) ** 2) * span
    return np.clip(v * (0.85 + 0.15 * _noise(rng, n, 8)), 0, 1)


def _billows(rng: np.random.Generator, n: int, count: int, spread: float) -> tuple[Array, Array]:
    x, y = _grid(n)
    v = np.zeros((n, n), np.float32)
    mask = np.zeros((n, n), np.float32)
    for _ in range(count):
        cx, cy = rng.uniform(-spread, spread, 2)
        rad = rng.uniform(0.18, 0.3)
        d = np.hypot(x - cx, y - cy) / rad
        inside = d < 1
        shade = np.clip(0.55 + 0.45 * (-(y - cy) / rad) - 0.25 * d**2, 0.15, 1)
        v = np.where(inside, np.maximum(v, shade), v)
        mask = np.maximum(mask, inside.astype(np.float32))
    return v, mask


def _smoke(rng: np.random.Generator, n: int, text: str) -> tuple[Array, Array]:
    v, mask = _billows(rng, n, int(rng.integers(4, 7)), 0.25)
    return gaussian_filter(v, 2) * 0.9, mask


def _opaque(rng: np.random.Generator, n: int, text: str) -> tuple[Array, Array]:
    x, y = _grid(n)
    if _has(text, "drop", "droplet", "tear", "blob", "goo"):
        r = np.hypot(x, (y - 0.1) * 1.0)
        top = y < 0.1
        edge = np.where(top, np.hypot(x / np.maximum(0.45 * (y + 0.75) / 0.85, 1e-3), 0) , r / 0.45)
        mask = (edge < 1) & (y > -0.75) & (y < 0.55)
    else:  # shard, rock, debris: a jagged polygon
        k = int(rng.integers(5, 9))
        ang = np.sort(rng.uniform(0, 2 * math.pi, k))
        rad = rng.uniform(0.35, 0.7, k) * (1.4 if _has(text, "shard", "crystal", "ice", "glass", "spike") else 1.0)
        a = np.arctan2(y, x) % (2 * math.pi)
        idx = np.searchsorted(ang, a) % k
        prev = (idx - 1) % k
        span = (ang[idx] - ang[prev]) % (2 * math.pi) + 1e-6
        f = ((a - ang[prev]) % (2 * math.pi)) / span
        edge = rad[prev] * (1 - f) + rad[idx] * f
        mask = np.hypot(x, y) < np.minimum(edge, 0.82)
    light = np.clip(0.55 - 0.35 * y - 0.25 * x + 0.12 * _noise(rng, n, 5), 0.1, 1)
    return light * mask, mask.astype(np.float32)


def _decal(rng: np.random.Generator, n: int, text: str) -> tuple[Array, Array]:
    x, y = _grid(n)
    r = np.hypot(x, y)
    if _has(text, "crack", "fracture", "split", "fissure"):
        v = np.zeros((n, n), np.float32)
        for _ in range(int(rng.integers(5, 9))):
            ang = rng.uniform(0, 2 * math.pi)
            px, py, w = 0.0, 0.0, 0.035
            for _step in range(14):
                ang += rng.normal(0, 0.35)
                nx, ny = px + 0.055 * math.cos(ang), py + 0.055 * math.sin(ang)
                if math.hypot(nx, ny) > 0.8:
                    break
                d = np.hypot(x - nx, y - ny)
                v = np.maximum(v, (d < w).astype(np.float32))
                px, py, w = nx, ny, max(0.008, w * 0.88)
        return v * 0.25, (v > 0).astype(np.float32)
    blot = (r + 0.18 * _noise(rng, n, 25)) < 0.6
    v = np.clip(0.15 + 0.5 * (r / 0.6) + 0.1 * _noise(rng, n, 4), 0.05, 0.8)
    return v * blot, blot.astype(np.float32)


def _flame(rng: np.random.Generator, n: int, text: str) -> Array:
    x, y = _grid(n)
    h = np.clip((0.7 - y) / 1.4, 0, 1)  # 0 at the base, 1 at the tip
    wob = 0.08 * _noise(rng, n, 30)
    width = 0.42 * (1 - h) ** 0.8 + 0.02
    body = np.clip(1 - np.abs(x + wob * h) / np.maximum(width, 1e-3), 0, 1) * (y < 0.7) * (y > -0.8)
    return np.clip(body**0.7 * (0.6 + 0.4 * (1 - h)), 0, 1)


def _splash(rng: np.random.Generator, n: int, text: str) -> Array:
    x, y = _grid(n)
    v, _mask = _billows(rng, n, 3, 0.12)
    for _ in range(int(rng.integers(6, 11))):
        ang = rng.uniform(math.pi * 1.05, math.pi * 1.95)
        dist = rng.uniform(0.35, 0.7)
        cx, cy = dist * math.cos(ang), dist * math.sin(ang) * 0.9
        v = np.maximum(v, (np.hypot(x - cx, y - cy) < rng.uniform(0.03, 0.07)).astype(np.float32) * 0.85)
    return np.clip(v, 0, 1)


def paint(kind: str, seed: int, text: str = "", size: int = SIZE) -> Image.Image:
    """The raw picture: one greyscale element on the kind's flat background (black, or magenta)."""
    if kind not in KINDS:
        raise FxPipeError(f"unknown kind {kind!r}; kinds: {', '.join(KINDS)}")
    rng = np.random.default_rng(seed * 7919 + sum(map(ord, kind)))
    words = text.lower()
    n = size
    mask = None
    if kind in ("glow", "magic", "burst"):
        v = _glow(rng, n, words + (" burst" if kind == "burst" else " magic" if kind == "magic" else ""))
    elif kind == "strip":
        v = _strip(rng, n, words)
    elif kind == "crescent":
        v = _crescent(rng, n, words)
    elif kind in ("smoke", "puff"):
        v, mask = _smoke(rng, n, words)
    elif kind == "opaque":
        v, mask = _opaque(rng, n, words)
    elif kind == "decal":
        v, mask = _decal(rng, n, words)
    elif kind == "flame":
        v = _flame(rng, n, words)
    else:
        v = _splash(rng, n, words)
    v = np.clip(v, 0, 1)
    if kind in MAGENTA_KINDS:
        m = (mask if mask is not None else (v > 0.02).astype(np.float32))[..., None]
        grey = np.repeat(v[..., None], 3, axis=2)
        bg = np.array([1.0, 0.0, 1.0], np.float32)
        rgb = grey * m + bg * (1 - m)
    else:
        rgb = np.repeat(v[..., None], 3, axis=2)
    # nothing may touch the borders
    edge = max(4, n // 64)
    if kind in MAGENTA_KINDS:
        rgb[:edge], rgb[-edge:], rgb[:, :edge], rgb[:, -edge:] = (1, 0, 1), (1, 0, 1), (1, 0, 1), (1, 0, 1)
    else:
        rgb[:edge], rgb[-edge:], rgb[:, :edge], rgb[:, -edge:] = 0, 0, 0, 0
    return Image.fromarray((np.clip(rgb, 0, 1) * 255 + 0.5).astype(np.uint8), "RGB")

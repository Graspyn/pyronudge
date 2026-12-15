"""Packed ground decals (spec 92b): the textures of the lit ground marks (`ground_mark` with mark molten, burn,
frost_pool, poison_pool or blood_pool), drawn with numpy, free and the same for the same seed.

One RGBA picture per decal, not the grey engine encoding of the other textures:
  R  shade of the surface (0 dark .. 1 light), mapped onto the palette between the mark's ramp ends
  G  glow distance: 0 on a glowing seam (a crack's molten core, an ember, a bubble) rising to 1 one seam width away;
     the mark glows where G is below its current seam width, which shrinks as the mark cools
  B  height (0.5 = the floor): the engine lights the mark with normals from it, and shifts it a little with the view
  A  coverage, with a torn edge

    python -m fxpipe decal --kind molten --seed 1 --out lib_decal_molten.png [--size 1024]
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates

from .common import FxPipeError
from .library import _bolt_points, _cells, _grid, _polyline, _sstep, fbm

Array = np.ndarray


@dataclass(frozen=True)
class DecalKind:
    what: str
    tags: tuple[str, ...]
    draw: Callable[[np.random.Generator, int], tuple[Array, Array, Array, Array]]


def _radial_edge(rng: np.random.Generator, n: int, r0: float, rough: float, soft: float = 0.04) -> tuple[Array, Array]:
    """A disc with a torn edge: (coverage 0..1, radius in -1..1 units)."""
    x, y = _grid(n, n)
    r = np.sqrt(x * x + y * y)
    ang = np.arctan2(y, x)
    # the edge wanders with angle (low frequency) and frays (fbm)
    wob = np.zeros_like(r)
    for k in (3, 5, 9, 17):
        wob += rng.normal(0, 1) * np.sin(k * ang + rng.uniform(0, 2 * np.pi)) / k
    fray = fbm(rng, n, n, octaves=5, base=6) - 0.5
    edge = r0 * (1 + rough * (0.6 * wob + 0.8 * fray))
    return 1 - _sstep(edge - soft, edge + soft, r), r


def _dist_to(mask: Array) -> Array:
    """Distance in pixels to the nearest True pixel."""
    return distance_transform_edt(~mask).astype(np.float32)


def _crack_lines(rng: np.random.Generator, n: int, arms: int, reach: float, jag: float) -> Array:
    """Jagged cracks radiating from the centre with forks: a stroke mask 0..1 (thicker near the centre)."""
    out = np.zeros((n, n), np.float32)
    c = n / 2
    for i in range(arms):
        a = 2 * math.pi * (i + rng.uniform(-0.3, 0.3)) / arms
        ln = reach * n / 2 * rng.uniform(0.65, 1.0)
        pts = _bolt_points(rng, c, c, c + math.cos(a) * ln, c + math.sin(a) * ln, jag, 5)
        out = np.maximum(out, _polyline(n, n, pts, n * 0.0045, n * 0.003))
        # a fork or two
        for _ in range(rng.integers(1, 3)):
            j = int(rng.integers(len(pts) // 4, len(pts) - 2))
            b = a + rng.choice([-1, 1]) * rng.uniform(0.35, 0.8)
            fl = ln * rng.uniform(0.25, 0.45)
            p0 = pts[j]
            fp = _bolt_points(rng, p0[0], p0[1], p0[0] + math.cos(b) * fl, p0[1] + math.sin(b) * fl, jag, 4)
            out = np.maximum(out, _polyline(n, n, fp, n * 0.0028, n * 0.0025))
    return out


def molten(rng: np.random.Generator, n: int) -> tuple[Array, Array, Array, Array]:
    """A crater of shattered ground: a shallow bowl with a raised, broken rim, plates of rock split by a web of cracks
    and long radial cracks whose cores glow (the molten seams)."""
    cov, r = _radial_edge(rng, n, 0.78, 0.18)
    # web of plates (Worley cell edges), denser near the centre
    f1, f2 = _cells(rng, n, n, 90)
    web = 1 - _sstep(0.0, 0.07, f2 - f1)
    web *= _sstep(0.85, 0.2, r)
    rad = _crack_lines(rng, n, 9, 1.55, 0.12)
    crack = np.maximum(web * 0.85, rad)
    seam = crack > 0.5
    dist = _dist_to(seam) / (n * 0.022)
    g = np.clip(dist, 0, 1)
    # glow only inside the crater: the outer cracks are cold
    g = np.maximum(g, _sstep(0.55, 0.85, r))
    noise = fbm(rng, n, n, octaves=6, base=8)
    bowl = -0.35 * np.exp(-(r / 0.42) ** 2) + 0.22 * np.exp(-((r - 0.62) / 0.1) ** 2)
    h = 0.5 + 0.5 * (bowl + 0.12 * (noise - 0.5) - 0.25 * crack)
    shade = 0.25 + 0.55 * noise - 0.35 * crack + 0.35 * np.clip(bowl, 0, None)
    # plates near the seams are scorched darker
    shade *= 0.55 + 0.45 * np.clip(dist * 1.5, 0, 1)
    return np.clip(shade, 0, 1), g, np.clip(h, 0, 1), cov


def burn(rng: np.random.Generator, n: int) -> tuple[Array, Array, Array, Array]:
    """A scorch: a black burnt centre with streaks blasted outward, ash at the rim, and scattered embers that glow."""
    cov, r = _radial_edge(rng, n, 0.8, 0.28, 0.08)
    x, y = _grid(n, n)
    ang = np.arctan2(y, x)
    streak = fbm(rng, n, n, octaves=4, base=4)
    polar = map_coordinates(streak, [((ang / (2 * np.pi)) % 1) * (n - 1), np.clip(r, 0, 1) * 0.15 * (n - 1)], order=1)
    noise = fbm(rng, n, n, octaves=6, base=10)
    cov = cov * np.clip(0.55 + 0.6 * polar, 0, 1) * (0.75 + 0.25 * noise)
    shade = 0.05 + 0.25 * _sstep(0.2, 0.85, r) + 0.15 * noise + 0.12 * polar
    # embers: small spots in the inner two thirds
    k = 160
    pts = rng.random((k, 2)) * n
    pr = np.sqrt(((pts / n) * 2 - 1) ** 2).sum(1) ** 0.5
    pts = pts[np.hypot(*(pts / n * 2 - 1).T) < 0.62]
    mask = np.zeros((n, n), bool)
    yy, xx = np.mgrid[0:n, 0:n]
    for px, py in pts:
        rr = rng.uniform(0.0015, 0.006) * n
        x0, x1 = int(max(px - rr - 2, 0)), int(min(px + rr + 3, n))
        y0, y1 = int(max(py - rr - 2, 0)), int(min(py + rr + 3, n))
        sub = (xx[y0:y1, x0:x1] - px) ** 2 + (yy[y0:y1, x0:x1] - py) ** 2 < rr * rr
        mask[y0:y1, x0:x1] |= sub
    del pr
    g = np.clip(_dist_to(mask) / (n * 0.012), 0, 1)
    # the hottest centre glows as a soft patch
    g = np.minimum(g, np.clip(r / 0.25 + 0.25 * (noise - 0.5), 0, 1))
    h = 0.5 + 0.08 * (noise - 0.5) - 0.05 * (1 - r)
    return np.clip(shade, 0, 1), g, np.clip(h, 0, 1), np.clip(cov, 0, 1)


def frost_pool(rng: np.random.Generator, n: int) -> tuple[Array, Array, Array, Array]:
    """A sheet of ice: a glossy frozen pool with crystalline cracks and frost feathers growing out of its edge; the
    crack lines glint (glow distance)."""
    cov, r = _radial_edge(rng, n, 0.62, 0.22, 0.03)
    x, y = _grid(n, n)
    ang = np.arctan2(y, x)
    # frost feathers: thin radial spikes beyond the pool
    spikes = np.zeros((n, n), np.float32)
    for i in range(46):
        a = rng.uniform(0, 2 * np.pi)
        r0 = 0.5 + rng.uniform(-0.05, 0.08)
        ln = rng.uniform(0.15, 0.38)
        c = n / 2
        pts = _bolt_points(rng, c + math.cos(a) * r0 * c, c + math.sin(a) * r0 * c,
                           c + math.cos(a) * (r0 + ln) * c, c + math.sin(a) * (r0 + ln) * c, 0.08, 4)
        spikes = np.maximum(spikes, _polyline(n, n, pts, n * 0.002, n * 0.004) * rng.uniform(0.5, 1.0))
    del ang
    f1, f2 = _cells(rng, n, n, 60)
    web = 1 - _sstep(0.0, 0.035, f2 - f1)
    rad = _crack_lines(rng, n, 7, 1.1, 0.08) * 0.8
    crack = np.maximum(web * cov, rad * cov)
    g = np.clip(_dist_to(crack > 0.45) / (n * 0.01), 0, 1)
    noise = fbm(rng, n, n, octaves=5, base=6)
    shade = 0.55 + 0.25 * noise + 0.3 * crack - 0.15 * _sstep(0.0, 0.5, r)
    shade = np.where(cov > 0.5, shade, 0.85 * spikes + 0.1)
    h = 0.5 + 0.18 * cov * (1 - _sstep(0.4, 0.62, r)) * 0.5 + 0.08 * spikes - 0.1 * crack
    a = np.maximum(cov * 0.92, spikes * 0.9)
    return np.clip(shade, 0, 1), g, np.clip(h, 0, 1), np.clip(a, 0, 1)


def _blobs(rng: np.random.Generator, n: int, main: float, drops: int, spread: float) -> tuple[Array, Array]:
    """A liquid splash seen from above: a metaball pool with satellite drops. (field, coverage)"""
    x, y = _grid(n, n)
    f = np.zeros((n, n), np.float32)
    for _ in range(7):
        cx, cy = rng.normal(0, main * 0.35, 2)
        rr = main * rng.uniform(0.45, 0.8)
        f += rr * rr / ((x - cx) ** 2 + (y - cy) ** 2 + 1e-4)
    for _ in range(drops):
        a = rng.uniform(0, 2 * np.pi)
        d = main * 0.8 + rng.exponential(spread)
        rr = rng.uniform(0.008, 0.035) * (1.2 - min(d, 1.0))
        cx, cy = math.cos(a) * d, math.sin(a) * d
        f += rr * rr / ((x - cx) ** 2 + (y - cy) ** 2 + 1e-5)
    wob = fbm(rng, n, n, octaves=4, base=5) - 0.5
    f = f * (1 + 0.35 * wob)
    cov = _sstep(0.9, 1.15, f)
    return f, cov


def poison_pool(rng: np.random.Generator, n: int) -> tuple[Array, Array, Array, Array]:
    """A pool of glowing poison: a thick liquid pool with drops around it, its body lighter towards the middle, bubbles
    (the glowing spots), a raised rim (meniscus)."""
    f, cov = _blobs(rng, n, 0.42, 40, 0.22)
    depth = np.clip((np.log(f + 1e-6) - math.log(1.0)) / 2.0, 0, 1)
    noise = fbm(rng, n, n, octaves=5, base=7)
    shade = 0.35 + 0.35 * depth + 0.2 * noise
    mask = np.zeros((n, n), bool)
    yy, xx = np.mgrid[0:n, 0:n]
    for _ in range(70):
        px, py = rng.random(2) * n
        if cov[int(py), int(px)] < 0.9 or depth[int(py), int(px)] < 0.15:
            continue
        rr = rng.uniform(0.004, 0.016) * n
        ring = np.abs(np.hypot(xx - px, yy - py) - rr) < max(1.5, rr * 0.18)
        mask |= ring
    g = np.clip(_dist_to(mask) / (n * 0.008), 0, 1)
    g = np.minimum(g, 1 - 0.75 * depth)  # the deep middle glows faintly as a whole
    edge = np.clip(1 - np.abs(f - 1.25) / 0.6, 0, 1)
    h = 0.5 + 0.12 * cov + 0.1 * edge * cov
    return np.clip(shade, 0, 1), g, np.clip(h, 0, 1), cov


def blood_pool(rng: np.random.Generator, n: int) -> tuple[Array, Array, Array, Array]:
    """A splatter of blood: a dark pool with drops and a few streaks thrown outward, glossy, darker where it is
    thicker; no glow."""
    f, cov = _blobs(rng, n, 0.3, 90, 0.35)
    x, y = _grid(n, n)
    streaks = np.zeros((n, n), np.float32)
    c = n / 2
    for _ in range(14):
        a = rng.uniform(0, 2 * np.pi)
        r0, r1 = 0.25, rng.uniform(0.45, 0.9)
        pts = _bolt_points(rng, c + math.cos(a) * r0 * c, c + math.sin(a) * r0 * c, c + math.cos(a) * r1 * c,
                           c + math.sin(a) * r1 * c, 0.03, 3)
        w = rng.uniform(0.004, 0.01) * n
        streaks = np.maximum(streaks, _polyline(n, n, pts, w, w * 0.8))
    cov = np.maximum(cov, streaks)
    depth = np.clip(np.log(f + 1e-6) / 2.5, 0, 1)
    noise = fbm(rng, n, n, octaves=5, base=8)
    shade = 0.45 - 0.3 * depth + 0.15 * noise
    edge = np.clip(1 - np.abs(f - 1.2) / 0.5, 0, 1)
    h = 0.5 + 0.1 * cov + 0.08 * edge * cov
    g = np.ones((n, n), np.float32)
    del x, y
    return np.clip(shade, 0, 1), g, np.clip(h, 0, 1), cov


KINDS: dict[str, DecalKind] = {
    "molten": DecalKind("a shattered crater whose cracks glow molten and cool", ("crack", "crater", "fire", "ground"),
                        molten),
    "burn": DecalKind("a scorch mark with glowing embers", ("scorch", "burn", "fire", "ground"), burn),
    "frost_pool": DecalKind("a glossy sheet of ice with glinting cracks and frost feathers",
                            ("frost", "ice", "pool", "ground"), frost_pool),
    "poison_pool": DecalKind("a pool of glowing poison with bubbles", ("poison", "toxic", "pool", "ground"),
                             poison_pool),
    "blood_pool": DecalKind("a glossy splatter of blood with drops and streaks", ("blood", "splatter", "pool", "ground"),
                            blood_pool),
}


def make(kind: str, seed: int = 1, size: int = 1024) -> Image.Image:
    if kind not in KINDS:
        raise FxPipeError(f'unknown decal kind "{kind}" (use one of {", ".join(KINDS)})')
    if not (128 <= size <= 2048):
        raise FxPipeError("size must be 128 to 2048")
    r, g, b, a = KINDS[kind].draw(np.random.default_rng(seed), size)
    # a soft glow distance and height (no pixel steps under magnification)
    g = gaussian_filter(g, size / 1024)
    b = gaussian_filter(b, size / 512)
    to8 = lambda v: (np.clip(v, 0, 1) * 255 + 0.5).astype(np.uint8)
    return Image.fromarray(np.dstack([to8(r), to8(g), to8(b), to8(a)]), "RGBA")

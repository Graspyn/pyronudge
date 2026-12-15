"""The bundled asset library (spec 80a): textures and flipbooks made once and shipped with the app, listed with tags in
effects/library/library.json and stored as engine/tex/<name>.png, so a layer uses one by its plain name (no asset id).

Entries come from three sources:
- `procedural`: drawn here with numpy from a recipe name and a seed (noise, streaks, rings, lightning strips, sparks,
  slashes, ground decals). Free and reproducible.
- `bake3d`: a 3D flipbook rendered with Blender (bake3d.py), free, 10 to 60 seconds each.
- `sim3d`: a simulated flipbook (sim3d.py: grid fluid or particle splash), free, 15 seconds to 4 minutes each, with
  companion sheets <name>_n.png (normals), <name>_mv.png (motion vectors) and <name>_6a.png + <name>_6b.png (six-way
  light, `sixway`) when the entry lists `companions`.
- `shapes`: a 4 x 4 sheet of particle shapes (shapes.py: sparks, rendered rocks and shards, embers, leaves, arcs ...),
  free, seconds to two minutes each.
- `decal`: a packed ground decal (decals.py: R shade, G glow distance, B height, A coverage) for the lit ground marks.
- `celfb`: a cel flipbook for the anime look (celfb.py: fire tongues, a water ribbon, wind swirls, an electric burst,
  petal and leaf swirls), flat tone steps, free, about a second each (spec 93b).
- `paint`: a painted texture made once through the app's make_texture tool (paid); the file is imported, never redrawn.

Every texture uses the engine encoding: RGB = ramp value (grey), A = alpha.

    python -m fxpipe library [--manifest effects/library/library.json] [--tex engine/tex] [--only name] [--force]
builds every procedural and bake3d entry whose file is missing (or all with --force) and checks the painted ones.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Callable, Optional

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

from .common import FxPipeError

Array = np.ndarray
Recipe = Callable[[np.random.Generator, dict[str, Any]], tuple[Array, Array]]


# --- helpers ---------------------------------------------------------------------------------------------------------

def _grid(w: int, h: int) -> tuple[Array, Array]:
    """Pixel centres in -1..1 (x right, y down)."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    return (x + 0.5) / w * 2 - 1, (y + 0.5) / h * 2 - 1


def _sstep(e0: float, e1: float, x: Array) -> Array:
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def fbm(rng: np.random.Generator, w: int, h: int, octaves: int = 5, base: int = 4, tile: bool = True,
        stretch: tuple[float, float] = (1.0, 1.0)) -> Array:
    """Tileable fractal noise in 0..1: per octave a random lattice, smoothly upsampled with wrap-around."""
    out = np.zeros((h, w), np.float32)
    amp, total = 1.0, 0.0
    for o in range(octaves):
        cx = max(2, int(base * (2 ** o) * stretch[0]))
        cy = max(2, int(base * (2 ** o) * stretch[1]))
        lat = rng.random((cy, cx)).astype(np.float32)
        ys = (np.arange(h, dtype=np.float32) + 0.5) / h * cy - 0.5
        xs = (np.arange(w, dtype=np.float32) + 0.5) / w * cx - 0.5
        yy, xx = np.meshgrid(ys, xs, indexing="ij")
        layer = map_coordinates(lat, [yy, xx], order=3, mode="grid-wrap" if tile else "reflect")
        out += layer * amp
        total += amp
        amp *= 0.5
    out /= total
    lo, hi = np.percentile(out, 1), np.percentile(out, 99)
    return np.clip((out - lo) / max(hi - lo, 1e-6), 0, 1)


def _cells(rng: np.random.Generator, w: int, h: int, n: int, pts: Optional[Array] = None) -> tuple[Array, Array]:
    """Tileable Worley noise: distance to the nearest and second nearest of n random points (in cell units)."""
    if pts is None:
        # one point per cell of a jittered grid: no two points nearly on top of each other (those draw fans)
        k = max(2, int(round(math.sqrt(n))))
        gy, gx = np.mgrid[0:k, 0:k].astype(np.float32)
        j = rng.uniform(0.15, 0.85, (2, k, k)).astype(np.float32)
        pts = np.stack([((gx + j[0]) / k).ravel(), ((gy + j[1]) / k).ravel()], 1)
    n = len(pts)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    x, y = (x + 0.5) / w, (y + 0.5) / h
    d = np.empty((n, h, w), np.float32)
    for k, (px, py) in enumerate(pts):
        dx = np.abs(x - px)
        dy = np.abs(y - py)
        dx = np.minimum(dx, 1 - dx)
        dy = np.minimum(dy, 1 - dy)
        d[k] = np.sqrt(dx * dx + dy * dy)
    part = np.partition(d, 1, axis=0)
    s = math.sqrt(n)
    return part[0] * s, part[1] * s


def _polyline(w: int, h: int, pts: Array, width: float, soft: float) -> Array:
    """Distance-based stroke of a polyline in pixel space: 1 inside `width`, falling off over `soft` px."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.full((h, w), 1e9, np.float32)
    for (ax, ay), (bx, by) in zip(pts[:-1], pts[1:]):
        vx, vy = bx - ax, by - ay
        ll = vx * vx + vy * vy + 1e-9
        t = np.clip(((x - ax) * vx + (y - ay) * vy) / ll, 0, 1)
        dx, dy = x - (ax + t * vx), y - (ay + t * vy)
        d = np.minimum(d, np.sqrt(dx * dx + dy * dy))
    return 1 - _sstep(width, width + soft, d)


def _bolt_points(rng: np.random.Generator, x0: float, y0: float, x1: float, y1: float, jag: float, depth: int) -> Array:
    """Midpoint displacement of a line: a lightning path."""
    pts = [np.array([x0, y0]), np.array([x1, y1])]
    amp = jag * math.hypot(x1 - x0, y1 - y0)
    for _ in range(depth):
        new = [pts[0]]
        for a, b in zip(pts[:-1], pts[1:]):
            m = (a + b) / 2
            n = np.array([-(b - a)[1], (b - a)[0]])
            n = n / (np.linalg.norm(n) + 1e-9)
            new += [m + n * rng.normal(0, amp), b]
        pts = new
        amp *= 0.55
    return np.array(pts, np.float32)


# --- recipes: each returns (value, alpha) in 0..1 ----------------------------------------------------------------------

def noise_smoke(rng, o):
    """Tileable soft smoke noise, for erosion, mist planes and dissolves."""
    s = o.get("size", 512)
    n = fbm(rng, s, s, octaves=6, base=3)
    return 0.35 + 0.65 * n, n


def noise_cells(rng, o):
    """Tileable cell noise: bright cell walls, dark centres (cracks, crystals, scales, shield cells)."""
    s = o.get("size", 512)
    d1, d2 = _cells(rng, s, s, o.get("cells", 24))
    edge = 1 - _sstep(0.0, 0.18, d2 - d1)
    jitter = fbm(rng, s, s, octaves=4, base=6)
    a = np.clip(edge * (0.7 + 0.3 * jitter) + 0.15 * (1 - _sstep(0, 0.6, d1)), 0, 1)
    return np.clip(0.5 + 0.5 * edge, 0, 1), a


def noise_streaks(rng, o):
    """Tileable noise stretched along x: for trail erosion and wind streaks (scrolls along the trail)."""
    w, h = o.get("w", 512), o.get("h", 256)
    n = fbm(rng, w, h, octaves=5, base=2, stretch=(0.5, 4.0))
    m = _sstep(0.35, 0.85, n)
    return 0.4 + 0.6 * m, m


def streak_hot(rng, o):
    """Spark streak along x: a white-hot head on the right, a soft coloured tail fading to the left."""
    w, h = o.get("w", 256), o.get("h", 64)
    x, y = _grid(w, h)
    t = (x + 1) / 2  # 0 tail .. 1 head
    width = 0.12 + 0.55 * t ** 1.5
    core = np.exp(-(y / (width * 0.35)) ** 2) * _sstep(0.0, 0.85, t) * (1 - _sstep(0.93, 1.0, t))
    halo = np.exp(-(y / width) ** 2) * _sstep(0.0, 0.9, t) * (1 - _sstep(0.9, 1.0, t))
    a = np.clip(core + 0.45 * halo, 0, 1)
    v = np.clip(0.45 + 0.55 * (core * t), 0, 1)
    return v, a


def streak_soft(rng, o):
    """Soft streak, even along its length: speed lines, rain of light, wind."""
    w, h = o.get("w", 256), o.get("h", 64)
    x, y = _grid(w, h)
    along = _sstep(-1.0, -0.3, x) * (1 - _sstep(0.3, 1.0, x))
    a = np.exp(-(y / 0.32) ** 2) * along
    return 0.55 + 0.4 * np.exp(-(y / 0.12) ** 2), a


def ring_shock(rng, o):
    """Shock ring seen from above: a sharp bright leading edge, a soft fading inner wake, faint noise."""
    s = o.get("size", 512)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    edge = o.get("edge", 0.88)
    th = o.get("thickness", 0.05)
    front = np.exp(-((r - edge) / th) ** 2)
    wake = np.where(r < edge, np.exp(-(np.maximum(edge - r, 0) / (th * 5)) ** 1.3), 0) * 0.45
    ang = np.arctan2(y, x)
    n = fbm(rng, s, s, octaves=4, base=5)
    flick = 0.8 + 0.2 * np.cos(ang * 9 + n * 6)
    a = np.clip((front + wake) * flick, 0, 1) * (1 - _sstep(0.97, 1.0, r))
    v = np.clip(0.45 + 0.55 * front, 0, 1)
    return v, a


def ring_rough(rng, o):
    """Rough broken ring: a torn edge with gaps, for dust rings and ground shock rings."""
    s = o.get("size", 512)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    n = fbm(rng, s, s, octaves=5, base=6)
    rr = r + (n - 0.5) * 0.12
    band = np.exp(-((rr - 0.78) / 0.09) ** 2)
    gaps = _sstep(0.25, 0.55, fbm(rng, s, s, octaves=3, base=3))
    a = np.clip(band * (0.35 + 0.65 * gaps) * (0.6 + 0.4 * n), 0, 1) * (1 - _sstep(0.96, 1.0, r))
    return 0.35 + 0.5 * band * n, a


def bolt_strip(rng, o):
    """Lightning strip along x (left to right) with a few forks: a white core over a soft glow. Tiles poorly on
    purpose: a strip is stretched once between two points."""
    w, h = o.get("w", 1024), o.get("h", 192)
    pts = _bolt_points(rng, 6, h / 2, w - 6, h / 2, o.get("jag", 0.07), 7)
    core = _polyline(w, h, pts, 1.2, 1.6)
    glow = gaussian_filter(core, 6) * 3.5
    for _ in range(o.get("forks", 3)):
        i = int(rng.integers(len(pts) // 6, len(pts) * 4 // 5))
        ax, ay = pts[i]
        L = rng.uniform(0.12, 0.3) * w
        ang = rng.uniform(-0.6, 0.6) + (0.0)
        bx, by = ax + L * math.cos(ang), ay + L * math.sin(ang) * 1.6
        by = float(np.clip(by, 8, h - 8))
        fork = _bolt_points(rng, ax, ay, bx, by, 0.12, 5)
        c = _polyline(w, h, fork, 0.6, 1.4)
        fade = np.clip(1 - (np.mgrid[0:h, 0:w][1] - ax) / max(L, 1), 0, 1)
        core = np.maximum(core, c * (0.35 + 0.65 * fade))
        glow += gaussian_filter(c, 4) * 1.5
    glow = np.clip(glow, 0, 1)
    a = np.clip(core + 0.55 * glow, 0, 1)
    v = np.clip(0.55 + 0.45 * core, 0, 1)
    return v, a


def spark_star4(rng, o):
    """Four-point star glint with a round glow: the bright moment of a spark or hit."""
    s = o.get("size", 256)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    rays = np.exp(-np.abs(x) / 0.025) * np.exp(-np.abs(y) / 0.55) + np.exp(-np.abs(y) / 0.025) * np.exp(-np.abs(x) / 0.55)
    diag = (np.exp(-np.abs(x - y) / 0.02) + np.exp(-np.abs(x + y) / 0.02)) * np.exp(-r / 0.22) * 0.35
    glow = np.exp(-(r / 0.22) ** 2)
    core = np.exp(-(r / 0.06) ** 2)
    a = np.clip(rays + diag + 0.6 * glow + core, 0, 1) * (1 - _sstep(0.9, 1.0, r))
    return np.clip(0.5 + 0.5 * (core + rays * 0.6), 0, 1), a


def spark_dot(rng, o):
    """Hot dot: a small white core in a soft halo. For ember and mote sprites."""
    s = o.get("size", 128)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    core = np.exp(-(r / 0.16) ** 2)
    halo = np.exp(-(r / 0.5) ** 2)
    return np.clip(0.4 + 0.6 * core, 0, 1), np.clip(core + 0.5 * halo, 0, 1) * (1 - _sstep(0.9, 1.0, r))


def flare_wide(rng, o):
    """Wide lens flare: a round hot centre with a long thin horizontal streak, for impact frames."""
    w, h = o.get("w", 1024), o.get("h", 256)
    x, y = _grid(w, h)
    y = y * h / w
    r = np.sqrt(x * x + y * y)
    core = np.exp(-(r / 0.05) ** 2)
    glow = np.exp(-(r / 0.16) ** 2)
    streak = np.exp(-(y / 0.006) ** 2) * np.exp(-np.abs(x) / 0.45)
    a = np.clip(core + 0.6 * glow + streak, 0, 1)
    return np.clip(0.5 + 0.5 * (core + 0.5 * streak), 0, 1), a


def slash_crescent(rng, o):
    """Crescent slash on the right half of a circle: a hard, bright outer edge, body thinning and eroding towards both
    tips. `soft` 0 is the stylized hard edge, 1 the softer realistic smear."""
    s = o.get("size", 512)
    soft = o.get("soft", 0.0)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    ang = np.arctan2(y, x)  # 0 at the right
    span = math.radians(o.get("arc_deg", 150))
    t = np.clip(ang / (span / 2), -1, 1)
    inside_arc = 1 - _sstep(0.85, 1.0, np.abs(ang / (span / 2)))
    thick = o.get("thickness", 0.32) * (1 - t ** 2) ** 0.8 + 0.01
    outer = 0.86
    edge_w = 0.006 + 0.03 * soft
    body = _sstep(outer - thick, outer - thick * 0.4, r) * (1 - _sstep(outer - edge_w, outer + edge_w, r))
    rim = np.exp(-((r - (outer - 0.02)) / (0.018 + 0.03 * soft)) ** 2)
    n = fbm(rng, s, s, octaves=5, base=4, stretch=(2.0, 0.6))
    inner = np.clip((r - (outer - thick)) / np.maximum(thick, 1e-3), 0, 1)  # 0 at the inner edge, 1 at the outer
    erode = _sstep(0.05 + 0.45 * np.abs(t) ** 2, 0.3 + 0.45 * np.abs(t) ** 2, n * 0.6 + inner * 0.6)
    a = np.clip(np.maximum(body * erode, rim * 0.95) * inside_arc, 0, 1)
    v = np.clip(0.45 + 0.55 * np.clip(rim + 0.3 * body, 0, 1), 0, 1)
    if soft > 0:
        a = gaussian_filter(a, 1.5 * soft)
    return v, a


def trail_wispy(rng, o):
    """Trail strip along x (head right, tail left): a bright leading line along the top edge with a body that falls off
    below it and tears into wisps towards the tail."""
    w, h = o.get("w", 512), o.get("h", 128)
    x, y = _grid(w, h)
    t = (x + 1) / 2
    v01 = (y + 1) / 2  # 0 top .. 1 bottom
    n = fbm(rng, w, h, octaves=5, base=3, stretch=(0.6, 2.5))
    lead = np.exp(-((v01 - 0.12) / 0.06) ** 2)
    body = np.exp(-((v01 - 0.12) / 0.45) ** 2) * (1 - _sstep(0.85, 1.0, v01))
    tear = _sstep(0.15 + 0.55 * (1 - t), 0.45 + 0.5 * (1 - t), n)
    a = np.clip((lead * (0.4 + 0.6 * t) + 0.75 * body * tear) * _sstep(0.0, 0.3, t), 0, 1)
    return np.clip(0.4 + 0.6 * (lead + 0.25 * body), 0, 1), a


def scorch_ring(rng, o):
    """Ground scorch: a dark burned disc with a torn rim and radial streaks (draw with blend `mix`, dark ramp end)."""
    s = o.get("size", 512)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    ang = np.arctan2(y, x)
    n = fbm(rng, s, s, octaves=6, base=4)
    radial = fbm(rng, 256, 64, octaves=4, base=4, stretch=(4.0, 0.5))
    ai = ((ang + math.pi) / (2 * math.pi) * 255).astype(int) % 256
    ri = np.clip((r * 63).astype(int), 0, 63)
    streaks = radial[ri, ai]
    rr = r + (n - 0.5) * 0.25 - streaks * 0.15
    a = (1 - _sstep(0.45, 0.85, rr)) * (0.65 + 0.35 * n)
    return 0.05 + 0.15 * n * (1 - a), np.clip(a, 0, 1) * (1 - _sstep(0.95, 1.0, r))


def crack_radial(rng, o):
    """Ground cracks spreading from the centre: thin jagged lines with forks, thicker near the centre."""
    s = o.get("size", 512)
    acc = np.zeros((s, s), np.float32)
    c = s / 2
    for k in range(o.get("count", 7)):
        ang = 2 * math.pi * (k + rng.uniform(-0.3, 0.3)) / o.get("count", 7)
        L = rng.uniform(0.55, 0.95) * c
        pts = _bolt_points(rng, c, c, c + L * math.cos(ang), c + L * math.sin(ang), 0.08, 5)
        acc = np.maximum(acc, _polyline(s, s, pts, 1.6, 1.4))
        i = int(rng.integers(len(pts) // 3, len(pts) - 2))
        ax, ay = pts[i]
        b = ang + rng.choice([-1, 1]) * rng.uniform(0.4, 0.9)
        l2 = rng.uniform(0.15, 0.35) * c
        fork = _bolt_points(rng, ax, ay, ax + l2 * math.cos(b), ay + l2 * math.sin(b), 0.1, 4)
        acc = np.maximum(acc, _polyline(s, s, fork, 0.9, 1.2))
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    acc = acc * (1 - _sstep(0.75, 1.0, r))
    glow = np.clip(gaussian_filter(acc, 4) * 2, 0, 1)
    return np.clip(0.3 + 0.7 * acc, 0, 1), np.clip(acc + 0.35 * glow, 0, 1)


def frost_ground(rng, o):
    """Frost spreading on the ground: crystalline cells, denser in the middle, feathered edge."""
    s = o.get("size", 512)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    d1, d2 = _cells(rng, s, s, 60)
    walls = 1 - _sstep(0.0, 0.12, d2 - d1)
    n = fbm(rng, s, s, octaves=5, base=5)
    cover = 1 - _sstep(0.35, 0.95, r + (n - 0.5) * 0.35)
    a = np.clip(cover * (0.35 + 0.65 * walls) * (0.7 + 0.3 * n), 0, 1)
    return np.clip(0.55 + 0.45 * walls, 0, 1), a


def hex_shield(rng, o):
    """Round shield surface: a hexagon grid, bright at the rim, faint in the middle (for domes and shield planes)."""
    s = o.get("size", 512)
    k = o.get("cells", 8)
    pts = [((i + 0.5 * (j % 2)) / k, (j + 0.5) / k) for j in range(k) for i in range(k)]
    # a hex lattice tiles a square only approximately: rows of k cells, every other row shifted by half a cell
    d1, d2 = _cells(rng, s, s, 0, np.array(pts, np.float32))
    line = 1 - _sstep(0.0, 0.09, d2 - d1)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    rim = _sstep(0.78, 0.97, r) * (1 - _sstep(0.97, 1.0, r))
    a = np.clip(line * (0.2 + 0.8 * r ** 2) + rim, 0, 1) * (1 - _sstep(0.985, 1.0, r))
    return np.clip(0.5 + 0.5 * (rim + line * 0.4), 0, 1), a


def plus_soft(rng, o):
    """Soft plus sign with a glow: healing motes."""
    s = o.get("size", 128)
    x, y = _grid(s, s)
    arm = 0.17
    shape = np.maximum((np.abs(x) < arm) & (np.abs(y) < 0.62), (np.abs(y) < arm) & (np.abs(x) < 0.62)).astype(np.float32)
    shape = gaussian_filter(shape, s / 128)
    glow = gaussian_filter(shape, s / 16) * 1.6
    return np.clip(0.55 + 0.45 * shape, 0, 1), np.clip(shape + 0.45 * glow, 0, 1)


def caustic(rng, o):
    """Tileable caustic net: thin bright wavy lines, for heal pools, water and holy light on the ground."""
    s = o.get("size", 512)
    d1, d2 = _cells(rng, s, s, 18)
    n = fbm(rng, s, s, octaves=3, base=4)
    lines = np.exp(-((d2 - d1 + (n - 0.5) * 0.08) / 0.05) ** 2)
    return np.clip(0.5 + 0.5 * lines, 0, 1), np.clip(lines, 0, 1)


def wisp(rng, o):
    """A curling wisp of smoke or gas, soft-edged: poison clouds, heal motes, mist."""
    s = o.get("size", 256)
    x, y = _grid(s, s)
    n = fbm(rng, s, s, octaves=5, base=3, tile=False)
    ang = np.arctan2(y, x) + n * 1.8
    r = np.sqrt(x * x + y * y)
    curl = np.exp(-((r - 0.45 - 0.12 * np.sin(ang * 2)) / 0.16) ** 2)
    blob = np.exp(-(r / 0.55) ** 2)
    a = np.clip((0.6 * curl + 0.5 * blob) * _sstep(0.25, 0.75, n + 0.25), 0, 1) * (1 - _sstep(0.85, 1.0, r))
    return 0.35 + 0.5 * n, a


def glow_soft(rng, o):
    """A large very soft glow with a smooth long falloff, no hard edge: light pools, bloom stand-ins."""
    s = o.get("size", 256)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    a = np.clip(np.exp(-(r / 0.45) ** 2) * (1 - _sstep(0.8, 1.0, r)) + 0.0, 0, 1)
    return np.clip(0.4 + 0.6 * np.exp(-(r / 0.2) ** 2), 0, 1), a


# --- style packs (anime, painterly, pixel, sci-fi hologram, dark fantasy) -----------------------------------------------

def speed_lines(rng, o):
    """Radial speed lines around an empty centre: thin tapered rays of random length (anime impact and dash frames)."""
    s = o.get("size", 1024)
    n = o.get("rays", 90)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    ang = (np.arctan2(y, x) / (2 * np.pi)) % 1.0
    a = np.zeros((s, s), np.float32)
    for c, w, r0 in zip(rng.random(n), rng.uniform(0.001, 0.0035, n), rng.uniform(0.35, 0.8, n)):
        d = np.abs(((ang - c + 0.5) % 1.0) - 0.5)
        width = w * np.clip((r - r0) / (1 - r0), 0, 1)  # thin at the inner end, widest at the rim
        a = np.maximum(a, (d < width).astype(np.float32) * _sstep(r0, r0 + 0.12, r))
    a = gaussian_filter(a, s / 1024) * (1 - _sstep(0.97, 1.0, r))
    return np.clip(0.85 + 0.15 * a, 0, 1), np.clip(a * 1.4, 0, 1)


def scanlines(rng, o):
    """Tileable horizontal scan lines with a faint noise band: hologram surfaces and screens (scroll along y)."""
    s = o.get("size", 256)
    k = min(o.get("lines", 32), max(s // 8, 1))  # at least 8 pixels a line, so a small size still draws them
    y = (np.arange(s, dtype=np.float32) + 0.5) / s
    line = 0.5 + 0.5 * np.cos(y * k * 2 * np.pi)
    line = line ** 3
    band = fbm(rng, s, s, octaves=3, base=2, stretch=(0.25, 2.0))
    a = np.clip(0.2 + 0.8 * line[:, None] * (0.6 + 0.4 * band), 0, 1)
    return np.clip(0.6 + 0.4 * line[:, None] * np.ones((1, s), np.float32), 0, 1), a


def holo_grid(rng, o):
    """Tileable square grid of thin bright lines with brighter crossings: hologram floors, scanned volumes."""
    s = o.get("size", 512)
    k = min(o.get("cells", 8), max(s // 32, 1))  # at least 32 pixels a cell, so a small size still draws the lines
    y, x = np.mgrid[0:s, 0:s].astype(np.float32)
    fx = np.abs(((x + 0.5) / s * k) % 1.0 - 0.5)
    fy = np.abs(((y + 0.5) / s * k) % 1.0 - 0.5)
    lines = np.maximum(_sstep(0.47, 0.5, fx), _sstep(0.47, 0.5, fy))
    cross = _sstep(0.42, 0.5, fx) * _sstep(0.42, 0.5, fy)
    fine = np.maximum(_sstep(0.495, 0.5, np.abs(((x + 0.5) / s * k * 4) % 1.0 - 0.5)),
                      _sstep(0.495, 0.5, np.abs(((y + 0.5) / s * k * 4) % 1.0 - 0.5))) * 0.3
    a = np.clip(lines + cross + fine, 0, 1)
    return np.clip(0.55 + 0.45 * (lines + cross), 0, 1), a


def spiral(rng, o):
    """A spiral of soft arms winding into a dark centre: portals, vortices, summoning swirls (spin it)."""
    s = o.get("size", 512)
    arms = o.get("arms", 4)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    ang = np.arctan2(y, x)
    n = fbm(rng, s, s, octaves=4, base=4, tile=False)
    ph = ang * arms + np.log(r + 0.03) * 5.5 + n * 1.5
    arm = (0.5 + 0.5 * np.cos(ph)) ** 2.5
    a = arm * _sstep(0.06, 0.3, r) * (1 - _sstep(0.75, 1.0, r))
    return np.clip(0.3 + 0.7 * arm * (1 - r * 0.5), 0, 1), np.clip(a, 0, 1)


def rune_ring(rng, o):
    """A ground ring of angular glyphs between two thin circles: summoning circles, curses, wards."""
    s = o.get("size", 1024)
    n = o.get("glyphs", 18)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    ang = (np.arctan2(y, x) / (2 * np.pi)) % 1.0
    ring = np.exp(-((r - 0.93) / 0.012) ** 2) + np.exp(-((r - 0.72) / 0.01) ** 2) + 0.6 * np.exp(-((r - 0.45) / 0.008) ** 2)
    glyph = np.zeros((s, s), np.float32)
    u = ang * n % 1.0  # place inside one glyph cell, 0..1 along the ring
    v = (r - 0.75) / 0.15  # 0..1 across the band
    cell = np.floor(ang * n).astype(int)
    inband = (v > 0) & (v < 1)
    for i in range(n):
        strokes = rng.integers(2, 5)
        m = inband & (cell == i)
        for _ in range(strokes):
            if rng.random() < 0.5:  # an upright stroke
                c = rng.uniform(0.25, 0.75)
                v0, v1 = sorted(rng.uniform(0.1, 0.9, 2))
                glyph += (m & (np.abs(u - c) < 0.05) & (v > v0) & (v < v1 + 0.2)).astype(np.float32)
            else:  # a cross stroke
                c = rng.uniform(0.2, 0.8)
                u0, u1 = sorted(rng.uniform(0.15, 0.85, 2))
                glyph += (m & (np.abs(v - c) < 0.07) & (u > u0) & (u < u1 + 0.2)).astype(np.float32)
    glyph = gaussian_filter(np.clip(glyph, 0, 1), s / 1024)
    # a triangle inside the inner circle
    pts = [(0.45 * math.cos(2 * math.pi * k / 3 - math.pi / 2), 0.45 * math.sin(2 * math.pi * k / 3 - math.pi / 2)) for k in range(3)]
    order = [0, 1, 2, 0]
    px = np.array([[(pts[k][0] + 1) / 2 * s, (pts[k][1] + 1) / 2 * s] for k in order], np.float32)
    star = _polyline(s, s, px, s * 0.004, s * 0.003)
    a = np.clip(ring + glyph + 0.8 * star, 0, 1) * (1 - _sstep(0.97, 1.0, r))
    return np.clip(0.6 + 0.4 * a, 0, 1), a


def brush_dab(rng, o):
    """A single paint dab: an oval stroke with bristle streaks along x and a dry, broken edge (painterly bursts)."""
    s = o.get("size", 512)
    x, y = _grid(s, s)
    n = fbm(rng, s, s, octaves=4, base=3, tile=False)
    bristle = fbm(rng, s, s, octaves=3, base=2, stretch=(0.15, 6.0), tile=False)
    shape = 1 - ((x / 0.85) ** 2 + (y / 0.45) ** 2) - (n - 0.5) * 0.7
    a = _sstep(0.0, 0.12, shape) * _sstep(0.2, 0.55, bristle + 0.25 * shape)
    v = 0.45 + 0.4 * bristle + 0.15 * _sstep(0.0, 0.6, shape)
    return np.clip(v, 0, 1), np.clip(a, 0, 1)


def ink_burst(rng, o):
    """A spiky starburst with a thick dark outline and a light core: the anime and comic impact shape."""
    s = o.get("size", 512)
    spikes = o.get("spikes", 11)
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    ang = np.arctan2(y, x)
    lens = rng.uniform(0.55, 0.95, spikes)
    k = (ang / (2 * np.pi) % 1.0) * spikes
    i0 = np.floor(k).astype(int) % spikes
    f = k - np.floor(k)
    tri = 1 - np.abs(f - 0.5) * 2  # 1 at a spike's tip, 0 between spikes
    reach = 0.32 + (lens[i0] - 0.32) * tri ** 2.2
    inside = _sstep(0.0, 0.01, reach - r)
    core = _sstep(0.0, 0.01, reach * 0.72 - r)
    v = 0.12 + 0.88 * core  # outline in the dark of the ramp, the body light
    return np.clip(v, 0, 1), np.clip(inside, 0, 1)


def tentacle_skin(rng, o):
    """Tileable wet skin of a tentacle tube: U (x) runs round it, V (y) along it. Two staggered rows of round suckers
    on the underside (x 0.5), fine wrinkles across, darker mottling on the back. Opaque; the value carries the shading."""
    w, h = o.get("w", 256), o.get("h", 512)
    rows = o.get("rows", 6)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    u, v = (x + 0.5) / w, (y + 0.5) / h
    wr = fbm(rng, w, h, octaves=5, base=3, stretch=(0.4, 5.0))
    mott = fbm(rng, w, h, octaves=4, base=4)
    belly = np.exp(-((u - 0.5) / 0.2) ** 2)
    val = 0.5 + 0.3 * (wr - 0.5) + 0.12 * belly - 0.2 * (1 - belly) * _sstep(0.5, 0.85, mott)
    suck = np.zeros((h, w), np.float32)
    dark = np.zeros((h, w), np.float32)
    for col, cx in enumerate((0.42, 0.58)):
        for r in range(rows + 1):
            cy = (r + 0.5 * col) / rows
            for dy in (-1.0, 0.0, 1.0):  # wrap along V so the tile repeats
                d = np.sqrt(((u - cx) * w / h * 1.6) ** 2 + (v - cy - dy) ** 2) * rows
                rad = 0.27 + 0.04 * rng.random()
                suck = np.maximum(suck, 1 - _sstep(rad * 0.6, rad, d))
                dark = np.maximum(dark, 1 - _sstep(rad * 0.1, rad * 0.65, d))
    val = val * (1 - suck) + (0.72 - 0.4 * dark) * suck
    return np.clip(val, 0, 1), np.ones((h, w), np.float32)


# --- anime look (spec 92a): cel two-tone particle sheets and glyph circles ----------------------------------------------

def _mote(shape: str, x: Array, y: Array, rng: np.random.Generator) -> tuple[Array, Array]:
    """One cel-shaded particle shape in local coordinates (-1..1, y up = tip): flat value steps, not gradients, so the
    palette colours it in hard tones. Returns (value, signed inside distance in local units, > 0 inside)."""
    yy = -y  # image rows grow down; shapes point up
    if shape == "petal":
        # a round blossom petal narrowing to its base, with a notch in its round top
        narrow = 0.3 + 0.7 * np.clip((yy + 0.9) / 1.1, 0, 1) ** 0.7
        d = (1 - np.sqrt((x / (0.52 * narrow)) ** 2 + ((yy - 0.02) / 0.9) ** 2)) * 0.45
        notch = 0.16 - np.sqrt(x * x * 1.4 + (yy - 0.93) ** 2)
        d = np.minimum(d, -notch)
        v = np.where(x < 0.03, 0.97, 0.74)
        v = np.where(yy < -0.5, v - 0.16, v)
    elif shape == "leaf":
        t = np.clip((yy + 0.95) / 1.9, 0, 1)
        half = 0.4 * np.sin(np.pi * t) ** 0.9
        d = np.minimum(half - np.abs(x), np.minimum(yy + 0.95, 0.95 - yy))
        rib = np.abs(x) < 0.025
        v = np.where(x < 0, 0.95, 0.68)
        v = np.where(rib, 0.55, v)
    elif shape == "feather":
        t = np.clip((yy + 0.95) / 1.9, 0, 1)
        half = 0.3 * np.sin(np.pi * np.clip(t * 1.05 - 0.05, 0, 1)) ** 0.6 * _sstep(0.05, 0.2, t)
        cut = (np.abs(np.sin((yy + np.abs(x) * 0.9) * 9.0)) > 0.93) & (np.abs(x) > 0.08) & (t > 0.25)
        d = np.minimum(half - np.abs(x), np.minimum(yy + 0.95, 0.95 - yy))
        d = np.where(cut, -0.01, d)
        quill = (np.abs(x) < 0.03) & (yy > -1.0) & (yy < 0.9)
        d = np.maximum(d, np.where(quill, 0.02, -1.0))
        v = np.where(x < 0, 0.95, 0.7)
        v = np.where(np.abs(x) < 0.03, 1.0, v)
    elif shape == "shard":
        w = 0.26
        top = 0.95 - np.abs(x) / w * 0.45
        bot = -0.85 + np.abs(x) / w * 0.25
        d = np.minimum(w - np.abs(x), np.minimum(top - yy, yy - bot))
        v = np.where(x < -0.02, 0.98, np.where(x > 0.08, 0.6, 0.8))
    elif shape == "spark":
        r1 = np.abs(x) + np.abs(yy)
        d = 0.75 - r1
        v = np.where(r1 < 0.35, 1.0, 0.78)
    elif shape == "bubble":
        r = np.sqrt(x * x + yy * yy)
        d = 0.85 - r
        ring = r > 0.68
        hl = np.sqrt((x + 0.32) ** 2 + (yy - 0.32) ** 2) < 0.16
        v = np.where(ring, 0.9, 0.55)
        v = np.where(hl, 1.0, v)
    elif shape == "droplet":
        r = np.sqrt(x * x + (yy + 0.25) ** 2)
        cone = (0.62 - np.abs(x) * 1.0) - (yy + 0.25) * 0.55
        d = np.where(yy > -0.25, np.minimum(cone, 0.95 - yy), 0.62 - r)
        v = np.where(x < -0.05, 0.98, 0.72)
    else:
        raise FxPipeError(f"unknown mote shape {shape}")
    return v.astype(np.float32), d.astype(np.float32)


def anime_motes(rng, o):
    """A 4 x 4 sheet of one cel-shaded particle shape (petal, leaf, feather, shard, spark, bubble, droplet) turning
    through a tumble: each cell turned and foreshortened a little more, so `cell_rate` plays a flip. Flat value steps
    (lit half, shade half, a bright core), a thin darker edge line, crisp alpha."""
    cell = o.get("cell", 128)
    shape = o.get("shape", "petal")
    sheet_v = np.zeros((cell * 4, cell * 4), np.float32)
    sheet_a = np.zeros((cell * 4, cell * 4), np.float32)
    for i in range(16):
        ph = i / 16 * 2 * math.pi
        ang = ph * 0.5 + rng.uniform(-0.15, 0.15)
        squash = 0.35 + 0.65 * abs(math.cos(ph))
        x, y = _grid(cell, cell)
        x, y = x / 0.92, y / 0.92
        xr = (x * math.cos(ang) - y * math.sin(ang)) / squash
        yr = x * math.sin(ang) + y * math.cos(ang)
        v, d = _mote(shape, xr, yr, rng)
        px = 2.0 / cell * 1.2
        a = np.clip(d / px + 0.5, 0, 1)
        edge = d < 0.06
        if shape != "spark":
            v = np.where(edge, v * 0.62, v)
        if math.cos(ph) < 0:  # the back side: one step darker
            v = v * 0.88
        r, c = divmod(i, 4)
        sheet_v[r * cell:(r + 1) * cell, c * cell:(c + 1) * cell] = v
        sheet_a[r * cell:(r + 1) * cell, c * cell:(c + 1) * cell] = a
    return np.clip(sheet_v, 0, 1), sheet_a


def glyph_circle(rng, o):
    """A magic circle for the glyph layer, drawn with lines of three weights: `style` a (two rings, a twelve-point star, tick
    marks), b (a band of angular glyphs between rings, an inner square pair), c (a ring of petal arcs with dots, for
    nature and water). Values: the main rings brightest, details a step lower."""
    s = o.get("size", 1024)
    style = o.get("style", "a")
    x, y = _grid(s, s)
    r = np.sqrt(x * x + y * y)
    ang = np.arctan2(y, x)
    px = 2.0 / s

    def ring(rad: float, w: float) -> Array:
        return 1 - _sstep(w, w + px * 1.5, np.abs(r - rad))

    def poly(points: list[tuple[float, float]], w: float) -> Array:
        pts = np.array([[(p[0] + 1) / 2 * s, (p[1] + 1) / 2 * s] for p in points], np.float32)
        return _polyline(s, s, pts, w / px, 1.5)

    main = np.zeros((s, s), np.float32)
    detail = np.zeros((s, s), np.float32)
    if style == "a":
        main = np.maximum(ring(0.94, 0.022), ring(0.80, 0.012))
        tick = (np.abs(((ang / (2 * np.pi) * 48) % 1.0) - 0.5) > 0.42) & (r > 0.82) & (r < 0.92)
        detail = np.maximum(detail, tick.astype(np.float32))
        star = [(0.78 * math.cos(2 * math.pi * (j * 5 % 12) / 12 + math.pi / 2), 0.78 * math.sin(2 * math.pi * (j * 5 % 12) / 12 + math.pi / 2)) for j in range(13)]
        main = np.maximum(main, poly(star, 0.008))
        detail = np.maximum(detail, ring(0.40, 0.008))
        for j in range(6):
            a0 = 2 * math.pi * j / 6 + math.pi / 6
            cx, cy = 0.6 * math.cos(a0), 0.6 * math.sin(a0)
            detail = np.maximum(detail, 1 - _sstep(0.03, 0.03 + px * 1.5, np.sqrt((x - cx) ** 2 + (y - cy) ** 2)))
    elif style == "b":
        main = np.maximum(ring(0.95, 0.02), np.maximum(ring(0.74, 0.016), ring(0.52, 0.01)))
        n = 20
        u = (ang / (2 * np.pi) * n) % 1.0
        v = (r - 0.77) / 0.14
        cell_i = np.floor((ang / (2 * np.pi) % 1.0) * n).astype(int)
        band = (v > 0) & (v < 1)
        for i in range(n):
            m = band & (cell_i == i)
            for _ in range(rng.integers(2, 4)):
                if rng.random() < 0.5:
                    c = rng.uniform(0.3, 0.7)
                    v0, v1 = sorted(rng.uniform(0.1, 0.9, 2))
                    detail += (m & (np.abs(u - c) < 0.06) & (v > v0) & (v < v1 + 0.25)).astype(np.float32)
                else:
                    c = rng.uniform(0.2, 0.8)
                    u0, u1 = sorted(rng.uniform(0.2, 0.8, 2))
                    detail += (m & (np.abs(v - c) < 0.08) & (u > u0) & (u < u1 + 0.2)).astype(np.float32)
        for k in range(2):
            sq = [(0.5 * math.cos(math.pi / 4 + math.pi / 2 * j + k * math.pi / 4), 0.5 * math.sin(math.pi / 4 + math.pi / 2 * j + k * math.pi / 4)) for j in range(5)]
            detail = np.maximum(detail, poly(sq, 0.008))
        detail = np.clip(gaussian_filter(np.clip(detail, 0, 1), s / 1400), 0, 1)
    else:
        main = np.maximum(ring(0.94, 0.018), ring(0.36, 0.012))
        for j in range(8):
            a0 = 2 * math.pi * j / 8
            cx, cy = 0.62 * math.cos(a0), 0.62 * math.sin(a0)
            d = np.sqrt((x - cx) ** 2 + (y - cy) ** 2)
            arc = (1 - _sstep(0.012, 0.012 + px * 1.5, np.abs(d - 0.3))) * (r < 0.93) * (r > 0.36)
            detail = np.maximum(detail, arc)
            dx, dy = 0.86 * math.cos(a0 + math.pi / 8), 0.86 * math.sin(a0 + math.pi / 8)
            detail = np.maximum(detail, 1 - _sstep(0.025, 0.025 + px * 1.5, np.sqrt((x - dx) ** 2 + (y - dy) ** 2)))
    a = np.clip(np.maximum(main, detail * 0.9), 0, 1) * (1 - _sstep(0.98, 1.0, r))
    v = np.where(main >= detail * 0.9, 1.0, 0.72)
    return np.clip(v, 0, 1).astype(np.float32), a


def creature_silhouette(rng, o):
    """A hulking horned creature rising, head and shoulders seen from the front: a dark body with a bright rim and two
    glowing eyes, fading out at the bottom where it comes up out of a portal (summons)."""
    s = o.get("size", 512)
    x, y = _grid(s, s)
    y = -y  # up

    def ell(cx, cy, rx, ry):
        return np.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2) - 1.0

    def smin(a, b, k=0.25):
        h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
        return b * (1 - h) + a * h - k * h * (1 - h)

    body = ell(0.0, -0.55, 0.62, 0.62)
    body = smin(body, ell(-0.42, -0.12, 0.3, 0.24), 0.3)  # shoulders
    body = smin(body, ell(0.42, -0.12, 0.3, 0.24), 0.3)
    body = smin(body, ell(-0.66, -0.55, 0.16, 0.42), 0.2)  # arms hanging
    body = smin(body, ell(0.66, -0.55, 0.16, 0.42), 0.2)
    body = smin(body, ell(0.0, 0.22, 0.26, 0.27), 0.22)  # head
    horn = np.full_like(x, 9.0)
    for side in (-1, 1):  # horns: a curved row of shrinking discs, sweeping out and up
        for i in range(14):
            t = i / 13
            cx = side * (0.18 + 0.32 * t - 0.06 * t * t)
            cy = 0.36 + 0.42 * t - 0.1 * t ** 3
            horn = np.minimum(horn, ell(cx, cy, 0.085 * (1 - 0.8 * t), 0.085 * (1 - 0.8 * t)))
    d = smin(body, horn, 0.06)
    n = fbm(rng, s, s, octaves=4, base=6, tile=False)
    d = d + (n - 0.5) * 0.06
    px = 2.0 / s
    a = 1 - _sstep(-px * 1.5, px * 1.5, d * 0.5)
    a = a * _sstep(-0.98, -0.45, y)  # fades out at the bottom: it comes up out of the ground
    rim = _sstep(-0.036 - px, -0.036 + px, d * 0.5)  # a hard bright rim light round the edge (toon)
    v = 0.1 + 0.9 * rim
    eye = np.zeros_like(x)
    for side in (-1, 1):
        e = np.sqrt(((x - side * 0.1) / 0.06) ** 2 + ((y - 0.24) / 0.035) ** 2)
        eye = np.maximum(eye, 1 - _sstep(0.7, 1.0, e))
    v = np.maximum(v, eye)
    return np.clip(v, 0, 1).astype(np.float32), np.clip(a, 0, 1).astype(np.float32)


RECIPES: dict[str, Recipe] = {f.__name__: f for f in (
    noise_smoke, noise_cells, noise_streaks, streak_hot, streak_soft, ring_shock, ring_rough, bolt_strip, spark_star4,
    spark_dot, flare_wide, slash_crescent, trail_wispy, scorch_ring, crack_radial, frost_ground, hex_shield, plus_soft,
    caustic, wisp, glow_soft, speed_lines, scanlines, holo_grid, spiral, rune_ring, brush_dab, ink_burst,
    tentacle_skin, anime_motes, glyph_circle, creature_silhouette,
)}


def draw(recipe: str, seed: int = 1, options: Optional[dict[str, Any]] = None) -> Image.Image:
    """One procedural texture in the engine encoding."""
    fn = RECIPES.get(recipe)
    if fn is None:
        raise FxPipeError(f'unknown library recipe "{recipe}" (use one of {", ".join(RECIPES)})')
    v, a = fn(np.random.default_rng(seed), dict(options or {}))
    v8 = (np.clip(v, 0, 1) * 255 + 0.5).astype(np.uint8)
    a8 = (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)
    return Image.fromarray(np.dstack([v8, v8, v8, a8]), "RGBA")


# --- the manifest ------------------------------------------------------------------------------------------------------

KINDS = ("texture", "flipbook")
SOURCES = ("procedural", "bake3d", "sim3d", "shapes", "paint", "decal", "celfb")
COMPANIONS = {"normals": "_n", "motion": "_mv", "sixway": "_6a"}


def check_manifest(m: dict[str, Any]) -> list[dict[str, Any]]:
    """The entries of a manifest, checked: unique `lib_` names, kind, source, description and 2 to 8 tags."""
    if m.get("format") != "fx-library":
        raise FxPipeError('library.json: format must be "fx-library"')
    seen: set[str] = set()
    out = []
    for e in m.get("entries", []):
        name = e.get("name", "")
        if not name.startswith("lib_") or not name.replace("_", "").isalnum() or name.lower() != name:
            raise FxPipeError(f'library entry "{name}": names are lower-case, start with lib_ and use a-z, 0-9 and _')
        if name in seen:
            raise FxPipeError(f'library entry "{name}" is listed twice')
        seen.add(name)
        if e.get("kind") not in KINDS:
            raise FxPipeError(f'library entry "{name}": kind must be one of {", ".join(KINDS)}')
        src = e.get("source", {}).get("tool")
        if src not in SOURCES:
            raise FxPipeError(f'library entry "{name}": source.tool must be one of {", ".join(SOURCES)}')
        if not e.get("description"):
            raise FxPipeError(f'library entry "{name}" needs a description')
        tags = e.get("tags", [])
        if not (2 <= len(tags) <= 8):
            raise FxPipeError(f'library entry "{name}" needs 2 to 8 tags')
        comp = e.get("companions", [])
        if comp and (e["kind"] != "flipbook" or src != "sim3d" or any(c not in COMPANIONS for c in comp)):
            raise FxPipeError(f'library entry "{name}": companions ({", ".join(COMPANIONS)}) are for sim3d flipbooks')
        out.append(e)
    return out


def build_entry(e: dict[str, Any], tex_dir: Path) -> dict[str, Any]:
    """Makes one entry's file (procedural or bake3d); a painted entry is only checked."""
    out = tex_dir / f'{e["name"]}.png'
    src = e["source"]
    if src["tool"] == "procedural":
        draw(src["recipe"], int(src.get("seed", 1)), src.get("options")).save(out)
    elif src["tool"] == "bake3d":
        from . import bake3d as b3

        res = b3.bake3d(b3.Bake3dOptions(kind=src["kind"], seed=int(src.get("seed", 1)), params=dict(src.get("params", {}))))
        res.sheet.save(out)
    elif src["tool"] == "sim3d":
        from . import sim3d

        r = sim3d.simulate(src["kind"], int(src.get("seed", 1)), src.get("style", "realistic"),
                           grid=int(src.get("grid", 96)), params=dict(src.get("params", {})),
                           upres=int(src.get("upres", 1)), cell=int(src.get("cell", 256)))
        r.sheet.save(out)
        comp = e.get("companions", [])
        if "normals" in comp:
            r.normals.save(tex_dir / f'{e["name"]}_n.png')
        if "motion" in comp:
            r.motion.save(tex_dir / f'{e["name"]}_mv.png')
        if "sixway" in comp and r.six_a is not None and r.six_b is not None:
            r.six_a.save(tex_dir / f'{e["name"]}_6a.png')
            r.six_b.save(tex_dir / f'{e["name"]}_6b.png')
    elif src["tool"] == "decal":
        from . import decals

        decals.make(src["kind"], int(src.get("seed", 1)), int(src.get("size", 1024))).save(out)
    elif src["tool"] == "celfb":
        from . import celfb

        celfb.make(src["kind"], int(src.get("seed", 1)), int(src.get("cell", 128)), int(src.get("cols", 8))).save(out)
    elif src["tool"] == "shapes":
        from . import shapes

        shapes.make_sheet(src["shape"], src.get("style", "realistic"), int(src.get("seed", 1)),
                          int(src.get("cell", 128))).save(out)
    elif not out.exists():
        raise FxPipeError(f'library entry "{e["name"]}" is painted: import its file, it is not redrawn ({out})')
    im = Image.open(out)
    return {"name": e["name"], "size": list(im.size), "file": str(out)}


def build(manifest: Path, tex_dir: Path, only: str = "", force: bool = False) -> dict[str, Any]:
    entries = check_manifest(json.loads(manifest.read_text()))
    made, kept = [], []
    for e in entries:
        if only and e["name"] != only:
            continue
        out = tex_dir / f'{e["name"]}.png'
        if out.exists() and not force:
            kept.append(e["name"])
            continue
        made.append(build_entry(e, tex_dir))
    return {"made": made, "kept": len(kept), "entries": len(entries)}

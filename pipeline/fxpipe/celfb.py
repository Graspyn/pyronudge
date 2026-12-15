"""Cel flipbooks (spec 93b): elemental bodies for the anime look, drawn as animated sheets in flat tone steps.

The anime exemplars had no elemental bodies: fire was rings and sparks, water, wind and smoke were plain white puffs.
These sheets are the bodies: stylized fire tongues, a water ribbon, wind swirls, an electric burst and a petal or leaf
swirl. (The smoke puff comes from the simulator in its `cel` style: sim3d.py.) Free, local, the
same sheet for the same seed.

Every frame is drawn at twice the cell and averaged down, in the engine encoding (RGB = ramp value, A = alpha):
- the value is one of three flat tone steps (sim3d.CEL_TONES: shade, mid, core), so `ramp_lo` and `ramp_hi` pick the
  element colours and the palette paints it in hard cel tones;
- the alpha is a hard silhouette with a short ramp just inside it, so a sprite with `toon` true (and `outline` 0.4 to
  0.9) draws a dark outline in the palette's deep colour there: the dark outline option. Without `toon` the edge stays
  crisp.

How the shapes are made:
- fire: a flame envelope (wide at the base, a point at the top, swaying) minus fractal noise that scrolls up, cut at
  three levels: the outer cut gives the tongues and the pieces that break off, the inner cuts the hot tongue and the
  white core inside it. `fire_burst` grows, licks up and breaks apart; `fire_loop` burns steadily and its last frame runs
  into its first (the noise scrolls exactly one tile per loop).
- fire_pop: the same flame field round a centre: a radial fire hit whose centre burns out first.
- splash: a bowl of water on an ellipse with jets thrown up and out, their tips swelling into drops that fall back.
- water ribbon: a crescent band of water whose head sweeps round (a bright leading rim, a shaded inner edge, a
  wobbling outer edge), its tail breaking into droplets that fly off.
- wind swirl: three tapered spiral strokes that draw in head first, turn, and erode from the tail, each with a
  shade stroke beside it (the two-tone wind of the look).
- electric burst: a bright ball that pops, six jagged bolts that shoot out and crackle (new jags every two frames),
  each with a branch; the bolts drop out one by one.
- petal and leaf swirl: cel petals or leaves tumbling up a vortex, darker on its far side.

    python -m fxpipe celfb --kind fire_burst --out sheet.png [--seed 1] [--cell 128] [--cols 8] [--preview strip.png]
"""
from __future__ import annotations

import math
from typing import Any, Callable

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, map_coordinates

from .common import Array, FxPipeError

MARGIN = 1.14
TONES = (0.36, 0.66, 0.95)  # the same steps as sim3d.CEL_TONES: shade, mid, core


def _ease_out(t: float) -> float:
    t = min(max(t, 0.0), 1.0)
    return 1 - (1 - t) ** 3


def _sstep(e0: float, e1: float, x: Any) -> Any:
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def _noise(seed: int, n: int = 256, stretch: tuple[float, float] = (1.0, 1.0)) -> Array:
    from .library import fbm

    return fbm(np.random.default_rng(seed), n, n, octaves=4, base=3, tile=True, stretch=stretch)


def _sample(noise: Array, u: Array, v: Array) -> Array:
    """Tileable noise at (u, v) in tiles (wraps)."""
    n = noise.shape[0]
    return map_coordinates(noise, [v * n, u * n], order=1, mode="grid-wrap").astype(np.float32)


def _seg_dist(x: Array, y: Array, pts: Array) -> tuple[Array, Array]:
    """Distance to a polyline and the arc position (0..1) of the nearest point."""
    d = np.full(x.shape, 1e9, np.float32)
    s = np.zeros(x.shape, np.float32)
    seg = np.sqrt(((pts[1:] - pts[:-1]) ** 2).sum(1))
    total = float(seg.sum()) + 1e-9
    acc = 0.0
    for (ax, ay), (bx, by), ln in zip(pts[:-1], pts[1:], seg):
        vx, vy = bx - ax, by - ay
        t = np.clip(((x - ax) * vx + (y - ay) * vy) / (ln * ln + 1e-12), 0, 1)
        dd = np.hypot(x - (ax + t * vx), y - (ay + t * vy))
        closer = dd < d
        d = np.where(closer, dd, d)
        s = np.where(closer, (acc + t * ln) / total, s)
        acc += ln
    return d, s


# --- the kinds: each draws one frame (t 0..1) on a grid x right, y up, both -1..1; returns (tone, inside mask) --------

def _fire(t: float, x: Array, y: Array, st: dict[str, Any], loop: bool) -> tuple[Array, Array]:
    noise = st["noise"]
    if loop:
        h, lift, erode, scroll = 1.0, 0.0, 0.0, t
    else:
        h = 0.25 + 0.75 * _ease_out(t / 0.22)
        lift = 0.85 * _sstep(0.5, 1.0, t)  # the base leaves the ground: the flames rise off and break away
        erode = 0.75 * _sstep(0.45, 1.0, t) ** 1.3
        scroll = t * 1.6
    base = -0.93 + lift
    yy = (y - base) / (1.72 * h)  # 0 at the base, 1 at the tip
    sway = 0.07 * np.sin(yy * 4.2 - 2 * math.pi * 2 * t) * yy
    xs = x - sway
    round_bottom = np.sqrt(np.clip(yy * 5.0, 0, 1))
    w = 0.8 * np.clip(1 - yy, 0, 1) ** 0.7 * round_bottom + 1e-4
    env = 1 - np.abs(xs) / w
    env = np.where((yy < 0) | (yy > 1.05), -1.0, env)
    n = _sample(noise, xs * 0.8 + 0.5, yy * 0.7 - scroll)
    n2 = _sample(noise, xs * 1.6 + 0.25, yy * 1.4 - scroll * 2 + 0.5)
    nn = 0.6 * n + 0.4 * n2
    f = env - nn * (0.3 + 1.45 * yy) - erode * (0.6 + 0.6 * nn)
    core_bias = np.clip(1 - yy * 1.6, 0, 1)
    tone = np.where(f > 0.4 + 0.3 * (1 - core_bias), TONES[2], np.where(f > 0.17, TONES[1], TONES[0]))
    return tone.astype(np.float32), f > 0


def _water_ribbon(t: float, x: Array, y: Array, st: dict[str, Any]) -> tuple[Array, Array]:
    rng_drops = st["drops"]
    r = np.hypot(x, y * 1.15)
    a = np.arctan2(y * 1.15, x)
    head = math.radians(-210 + 330 * _ease_out(t / 0.55))
    span = math.radians(230) * _ease_out(t / 0.35) * (1 - _sstep(0.55, 1.0, t))
    tail = head - span
    rel = np.mod(a - tail, 2 * math.pi)
    s = rel / max(span, 1e-3)  # 0 at the tail, 1 at the head
    inside_arc = (s <= 1.0) & (span > 1e-3)
    R = 0.6
    width = 0.42 * np.clip(np.sin(np.pi * np.clip(s * 0.85 + 0.15, 0, 1)), 0, 1) ** 0.7 * (0.55 + 0.45 * s)
    wob = 0.025 * np.sin(a * 7 + t * 25) + 0.015 * np.sin(a * 13 - t * 40)
    inner, outer = R - width * 0.45, R + width * 0.55 + wob
    band = inside_arc & (r > inner) & (r < outer) & (width > 0.012)
    u = np.clip((r - inner) / np.maximum(outer - inner, 1e-3), 0, 1)
    tone = np.where(u < 0.32, TONES[0], np.where(u > 0.76, TONES[2], TONES[1]))
    # a highlight streak along the middle of the head half
    streak = band & (np.abs(u - 0.52) < 0.06) & (s > 0.45) & (s < 0.9)
    tone = np.where(streak, TONES[2], tone)
    mask = band
    # droplets shed from the tail: born along the arc, flying outward and down, shrinking
    for (born, ang_off, speed, size, side) in rng_drops:
        age = t - born
        if age <= 0 or age > 0.45:
            continue
        ang = head - math.radians(ang_off) * max(span, 0.4) / math.radians(230)
        px, py = R * math.cos(ang), R * math.sin(ang) / 1.15
        out = speed * age
        px += math.cos(ang) * out * side - math.sin(ang) * out * 0.5
        py += math.sin(ang) * out * side * 0.8 + math.cos(ang) * out * 0.4 - 2.2 * age * age
        rr = size * (1 - age / 0.45) ** 0.7
        dd = np.hypot(x - px, y - py)
        drop = dd < rr
        mask = mask | drop
        tone = np.where(drop, np.where(np.hypot(x - px + rr * 0.35, y - py - rr * 0.35) < rr * 0.4, TONES[2], TONES[1]), tone)
    return tone.astype(np.float32), mask


def _fire_pop(t: float, x: Array, y: Array, st: dict[str, Any]) -> tuple[Array, Array]:
    """A radial fire hit: tongues of flame burst out all round from a hot centre, then the centre burns out first (a
    ring of tongues) and the pieces fly apart and shrink."""
    noise = st["noise"]
    r = np.hypot(x, y)
    u = np.arctan2(y, x) / (2 * math.pi) + 0.5  # 0..1 round the centre; the noise tiles, so the seam is invisible
    R = 0.3 + 0.62 * _ease_out(t / 0.22)
    yy = r / R
    scroll = t * 1.4
    n = _sample(noise, u * 5.0, yy * 0.5 - scroll)
    n2 = _sample(noise, u * 11.0 + 0.3, yy * 1.0 - scroll * 1.7)
    nn = 0.55 * n + 0.45 * n2
    erode = 0.55 * _sstep(0.5, 1.0, t) ** 1.2
    hole = 0.9 * _sstep(0.35, 0.95, t) * np.clip(1 - yy, 0, 1) ** 0.7
    f = (1 - yy) * 1.15 - nn * (0.2 + 0.95 * yy) - erode * (0.5 + 0.7 * nn) - hole
    tone = np.where(f > 0.42 + 0.3 * yy, TONES[2], np.where(f > 0.16, TONES[1], TONES[0]))
    return tone.astype(np.float32), f > 0


def _splash(t: float, x: Array, y: Array, st: dict[str, Any]) -> tuple[Array, Array]:
    """A crown splash seen a little from above: a bowl of water on an ellipse, jets thrown up and out along arcs whose
    tips swell into drops, which break off and fall back while the bowl sinks."""
    tone = np.zeros(x.shape, np.float32)
    mask = np.zeros(x.shape, bool)
    base_y = -0.62
    bowl = _ease_out(t / 0.12) * (1 - _sstep(0.4, 0.85, t))
    if bowl > 0.01:
        spread = 0.6 + 0.4 * _ease_out(t / 0.3)
        ex = x / (0.6 * spread)
        ey = (y - base_y) / (0.16 * spread)
        rr = np.hypot(ex, ey)
        # a low crown wall round the ellipse, scalloped between the jets, over the ellipse of water it stands in
        wall_h = 0.3 * bowl * (0.65 + 0.35 * np.cos(np.arctan2(ey, ex) * st["n_jets"]))
        front = (np.abs(ex) < 1.0) & (y > base_y - 0.16 * spread * np.sqrt(np.clip(1 - ex * ex, 0, 1))) & \
            (y < base_y + wall_h * np.sqrt(np.clip(1 - ex * ex, 0, 1)) + 0.02)
        disc = rr < 1.0
        cavity = np.hypot(ex / 0.8, (y - base_y - wall_h * 0.6) / (0.16 * spread * 0.7)) < 1.0
        b = front | disc
        tone = np.where(b, np.where(cavity, TONES[0], np.where(ex < -0.3, TONES[2], TONES[1])), tone)
        mask |= b
    for (ang, power, lean, wid, depth) in st["jets"]:
        # one jet: from a point on the rim of the ellipse up and out along a parabola
        bx = 0.5 * math.cos(ang)
        by = base_y + 0.15 * math.sin(ang)
        vx = math.cos(ang) * lean
        vy = power
        g = 2.6
        tt = min(t, 0.55)
        ts = np.linspace(max(0.0, tt - 0.3), tt, 14)
        px = bx + vx * ts
        py = by + vy * ts - g * ts * ts
        if t > 0.55:  # the jet has broken into its drop; it keeps flying and falls
            k = t - 0.55
            dx = bx + vx * (0.55 + k)
            dy = by + vy * (0.55 + k) - g * (0.55 + k) ** 2
            rr = wid * 1.3 * (1 - _sstep(0.75, 1.0, t))
            d = np.hypot(x - dx, y - dy)
            drop = d < rr
            tone = np.where(drop, np.where(np.hypot(x - dx + rr * 0.35, y - dy - rr * 0.35) < rr * 0.45, TONES[2],
                                           TONES[1] if depth > 0 else TONES[0]), tone)
            mask |= drop
            continue
        pts = np.stack([px, py], 1)
        d, sarc = _seg_dist(x, y, pts)
        wv = wid * (0.7 + 0.3 * sarc) * (1 + 0.45 * _sstep(0.8, 1.0, sarc))
        jet = d < wv
        lit = (x - np.interp(sarc, np.linspace(0, 1, 14), px)) < -wv * 0.2
        tj = np.where(lit, TONES[2], TONES[1] if depth > 0 else TONES[0])
        tone = np.where(jet, tj, tone)
        mask |= jet
    return tone.astype(np.float32), mask


def _wind_swirl(t: float, x: Array, y: Array, st: dict[str, Any]) -> tuple[Array, Array]:
    tone = np.zeros(x.shape, np.float32)
    mask = np.zeros(x.shape, bool)
    rot = 2 * math.pi * 0.55 * _ease_out(t / 0.9)
    grow = 0.55 + 0.45 * _ease_out(t / 0.5)
    for k, (off, r0, kk, length, wmax) in enumerate(st["arms"]):
        head = _ease_out((t - 0.03 * k) / 0.32)
        tail = _sstep(0.45, 1.0, t - 0.03 * k) ** 1.2
        if head <= tail + 0.02:
            continue
        phis = np.linspace(tail * length, head * length, 48)
        rr = r0 * np.exp(kk * phis) * grow
        ang = off + rot + phis
        pts = np.stack([rr * np.cos(ang), rr * np.sin(ang) * 0.62], 1)  # flattened: a swirl seen a little from above
        d, s = _seg_dist(x, y, pts)
        taper = np.sin(np.pi * np.clip(s, 0, 1)) ** 0.8 * (0.4 + 0.6 * s)
        wv = wmax * taper * (1 - 0.5 * tail)
        body = d < wv
        core = d < wv * 0.38
        # the shade stroke: the same arc, pushed a little inward and down, drawn first
        sh_pts = pts * 0.93 + np.array([0.0, -0.035])
        d2, s2 = _seg_dist(x, y, sh_pts)
        wv2 = wmax * 0.8 * np.sin(np.pi * np.clip(s2, 0, 1)) ** 0.8 * (0.4 + 0.6 * s2) * (1 - 0.5 * tail)
        shade = (d2 < wv2) & ~body
        tone = np.where(shade & ~mask, TONES[0], tone)
        mask = mask | shade
        tone = np.where(body, np.where(core, TONES[2], TONES[1]), tone)
        mask = mask | body
    return tone, mask


def _electric_burst(t: float, x: Array, y: Array, st: dict[str, Any]) -> tuple[Array, Array]:
    from .library import _bolt_points

    tone = np.zeros(x.shape, np.float32)
    mask = np.zeros(x.shape, bool)
    step = int(t * st["frames"]) // 2  # new jags every two frames: the crackle
    reach = 0.92 * _ease_out(t / 0.14)
    width = 0.07 * (1 - 0.55 * _sstep(0.2, 0.9, t))
    for k, (ang, drop_at, length) in enumerate(st["bolts"]):
        if t > drop_at:
            continue
        rng = np.random.default_rng(st["seed"] * 1000 + step * 17 + k)
        L = reach * length
        ex, ey = L * math.cos(ang), L * math.sin(ang)
        pts = _bolt_points(rng, 0.0, 0.0, ex, ey, 0.16, 4)
        mid = pts[len(pts) // 2]
        ba = ang + rng.choice([-1, 1]) * rng.uniform(0.5, 0.9)
        bl = L * rng.uniform(0.3, 0.45)
        bpts = _bolt_points(rng, float(mid[0]), float(mid[1]), float(mid[0] + bl * math.cos(ba)),
                            float(mid[1] + bl * math.sin(ba)), 0.2, 3)
        for p, wscale in ((pts, 1.0), (bpts, 0.6)):
            d, s = _seg_dist(x, y, p)
            wv = width * wscale * (1 - 0.75 * s)
            body = d < wv
            tone = np.where(body, np.where(d < wv * 0.4, TONES[2], TONES[1]), tone)
            mask = mask | body
            halo = (d < wv * 1.9) & ~mask
            tone = np.where(halo, TONES[0], tone)
            mask = mask | halo
    ball = 0.3 * _ease_out(t / 0.06) * (1 - _sstep(0.05, 0.45, t))
    if ball > 0.01:
        rr = np.hypot(x, y)
        flick = 1 + 0.08 * math.sin(t * 90)
        tone = np.where(rr < ball * flick, np.where(rr < ball * 0.62, TONES[2], TONES[1]), tone)
        mask = mask | (rr < ball * flick)
    return tone, mask


def _mote_swirl(t: float, x: Array, y: Array, st: dict[str, Any]) -> tuple[Array, Array]:
    from .library import _mote

    tone = np.zeros(x.shape, np.float32)
    mask = np.zeros(x.shape, bool)
    shape = st["shape"]
    S = x.shape[0]
    motes = []
    for (ph, rad, rise, born, spin, tumble, size) in st["motes"]:
        age = t - born
        if age <= 0:
            continue
        k = age / (1 - born)
        ang = ph + 2 * math.pi * 1.2 * k
        r = rad * (0.25 + 0.75 * _ease_out(k * 1.4))
        py = -0.78 + rise * k + 0.25 * r * math.sin(ang)
        px = r * math.cos(ang)
        depth = math.sin(ang)
        sc = size * (0.82 + 0.3 * depth) * (1 - _sstep(0.7, 1.0, k)) * _ease_out(age / 0.08)
        if sc <= 0.004:
            continue
        motes.append((depth, px, py, sc, spin * age + ph, abs(math.cos(tumble * age + ph)), ))
    motes.sort(key=lambda m: m[0])
    for depth, px, py, sc, rot, sq in motes:
        # a window around the mote only
        cx, cy = (px + 1) / 2 * S, (1 - (py + 1) / 2) * S
        rpx = int(sc / 2 * S * 1.2) + 2
        x0, x1 = max(int(cx) - rpx, 0), min(int(cx) + rpx, S)
        y0, y1 = max(int(cy) - rpx, 0), min(int(cy) + rpx, S)
        if x1 <= x0 or y1 <= y0:
            continue
        lx = (x[y0:y1, x0:x1] - px) / sc
        ly = -(y[y0:y1, x0:x1] - py) / sc  # mote coordinates: y down
        c, s = math.cos(rot), math.sin(rot)
        xr = (lx * c - ly * s) / max(0.3 + 0.7 * sq, 0.3)
        yr = lx * s + ly * c
        v, d = _mote(shape, xr, yr, None)  # type: ignore[arg-type]
        inside = d > 0
        tv = np.where(v > 0.86, TONES[2], np.where(v > 0.6, TONES[1], TONES[0]))
        if depth < -0.2:
            tv = np.where(tv > TONES[1], TONES[1], TONES[0])  # the far side of the vortex: one step darker
        sub_t = tone[y0:y1, x0:x1]
        sub_m = mask[y0:y1, x0:x1]
        tone[y0:y1, x0:x1] = np.where(inside, tv, sub_t)
        mask[y0:y1, x0:x1] = sub_m | inside
    return tone, mask


# --- the sheet ---------------------------------------------------------------------------------------------------------

def _setup(kind: str, seed: int, frames: int) -> dict[str, Any]:
    rng = np.random.default_rng(seed)
    st: dict[str, Any] = {"seed": seed, "frames": frames}
    if kind in ("fire_burst", "fire_loop", "fire_pop"):
        st["noise"] = _noise(seed, 256, (1.0, 0.5))
    elif kind == "water_ribbon":
        st["drops"] = [(float(rng.uniform(0.15, 0.75)), float(rng.uniform(150, 225)), float(rng.uniform(0.8, 1.8)),
                        float(rng.uniform(0.025, 0.05)), float(rng.choice([-1.0, 1.0]))) for _ in range(26)]
    elif kind == "splash":
        n = 9
        st["n_jets"] = n
        st["jets"] = []
        for k in range(n):
            ang = 2 * math.pi * k / n + float(rng.uniform(-0.2, 0.2))
            st["jets"].append((ang, float(rng.uniform(2.0, 2.7)), float(rng.uniform(0.35, 0.7)),
                               float(rng.uniform(0.06, 0.085)), math.sin(ang)))
    elif kind == "wind_swirl":
        st["arms"] = [(2 * math.pi * k / 3 + float(rng.uniform(-0.3, 0.3)), float(rng.uniform(0.16, 0.22)),
                       float(rng.uniform(0.2, 0.26)), float(rng.uniform(4.2, 5.2)), float(rng.uniform(0.05, 0.065)))
                      for k in range(3)]
    elif kind == "electric_burst":
        n = 6
        st["bolts"] = [(2 * math.pi * k / n + float(rng.uniform(-0.35, 0.35)), float(rng.uniform(0.45, 0.85)),
                        float(rng.uniform(0.7, 1.0))) for k in range(n)]
    elif kind in ("petal_swirl", "leaf_swirl"):
        st["shape"] = "petal" if kind == "petal_swirl" else "leaf"
        st["motes"] = [(float(rng.uniform(0, 2 * math.pi)), float(rng.uniform(0.3, 0.75)), float(rng.uniform(1.2, 1.75)),
                        float(rng.uniform(0.0, 0.35)), float(rng.uniform(-9, 9)), float(rng.uniform(4, 10)),
                        float(rng.uniform(0.2, 0.3))) for _ in range(15)]
    return st


KINDS: dict[str, tuple[str, Callable[..., tuple[Array, Array]], str, tuple[str, ...]]] = {
    "fire_burst": ("stylized fire tongues that leap up, lick and break apart into rising pieces; a white core inside "
                   "hot tongues inside the element colour", lambda t, x, y, st: _fire(t, x, y, st, False), "bottom",
                   ("fire", "flame", "tongues", "burst", "cel", "anime")),
    "fire_loop": ("stylized fire tongues burning steadily, swaying; loops", lambda t, x, y, st: _fire(t, x, y, st, True),
                  "bottom", ("fire", "flame", "tongues", "loop", "cel", "anime")),
    "water_ribbon": ("a crescent ribbon of water sweeping round, a bright leading rim, its tail breaking into droplets",
                     _water_ribbon, "center", ("water", "ribbon", "swirl", "droplets", "cel", "anime")),
    "fire_pop": ("a radial fire hit: tongues of flame burst out all round from a white-hot centre, the centre burns "
                 "out and the tongues fly apart", _fire_pop, "center", ("fire", "hit", "burst", "explosion", "cel", "anime")),
    "splash": ("a crown splash: a bowl of water with jets thrown up and out, their tips swelling into drops that "
               "break off and fall back", _splash, "bottom", ("water", "splash", "crown", "drops", "cel", "anime")),
    "wind_swirl": ("three tapered wind strokes spiralling out, turning, and thinning away from the tail", _wind_swirl,
                   "center", ("wind", "swirl", "gust", "spiral", "cel", "anime")),
    "electric_burst": ("an electric burst: a bright ball pops and six jagged bolts crackle outward, then drop out",
                       _electric_burst, "center", ("lightning", "electric", "burst", "bolt", "cel", "anime")),
    "petal_swirl": ("cel blossom petals tumbling up a vortex", _mote_swirl, "bottom",
                    ("petal", "blossom", "swirl", "vortex", "cel", "anime")),
    "leaf_swirl": ("cel leaves tumbling up a vortex", _mote_swirl, "bottom",
                   ("leaf", "nature", "swirl", "vortex", "cel", "anime")),
}


def make(kind: str, seed: int = 1, cell: int = 128, cols: int = 8) -> Image.Image:
    """One sheet of cols x cols frames, each `cell` px, in the engine encoding."""
    if kind not in KINDS:
        raise FxPipeError(f'unknown cel flipbook "{kind}" (use one of {", ".join(KINDS)})')
    if not (32 <= cell <= 256) or not (2 <= cols <= 8):
        raise FxPipeError("cell must be 32 to 256 px and cols 2 to 8")
    frames = cols * cols
    fn = KINDS[kind][1]
    st = _setup(kind, seed, frames)
    S = cell * 2
    # the frame spans a little more than -1..1, so nothing drawn reaches the cell's border: a margin of about 6 % that
    # keeps the mip levels of one cell free of its neighbours (a toon cut would draw their faint bleed as a box)
    g = ((np.arange(S, dtype=np.float32) + 0.5) / S * 2 - 1) * MARGIN
    x, yd = np.meshgrid(g, g)
    y = -yd
    ramp = max(5.0 * S / 256.0, 1.5)
    sheet = np.zeros((cols * cell, cols * cell, 4), np.float32)
    for i in range(frames):
        t = i / (frames - 1) if kind != "fire_loop" else i / frames
        tone, mask = fn(t, x, y, st)
        alpha = np.clip(distance_transform_edt(mask) / ramp, 0, 1)
        a = alpha.reshape(cell, 2, cell, 2).mean((1, 3))
        v = (tone * alpha).reshape(cell, 2, cell, 2).sum((1, 3)) / np.maximum(alpha.reshape(cell, 2, cell, 2).sum((1, 3)), 1e-6)
        v = np.where(a > 1e-4, v, 0.0)
        edge = np.minimum(np.arange(cell), np.arange(cell)[::-1])
        a = a * np.clip(np.minimum(edge[:, None], edge[None, :]) / 3.0, 0, 1)  # the last 3 px stay empty
        r, c = divmod(i, cols)
        sheet[r * cell:(r + 1) * cell, c * cell:(c + 1) * cell] = np.dstack([v, v, v, a])
    return Image.fromarray(np.round(np.clip(sheet, 0, 1) * 255).astype(np.uint8), "RGBA")


def describe() -> dict[str, Any]:
    return {k: {"what": v[0], "anchor": v[2], "tags": list(v[3])} for k, v in KINDS.items()}

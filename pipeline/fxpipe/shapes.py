"""Particle shapes for the bundled library: 4 x 4 sheets of 16 variants or animation frames of one particle kind, in the
engine encoding (RGB = ramp value, A = alpha), in a realistic and a toon style.

Realistic particles lean on small round glowing dots; these give particle layers other silhouettes: hot sparks with a
white core, rendered 3D rock and debris chunks and shards (ice, glass, crystal) in 16 rotations (a tumble when the cells
play in order), flickering embers, curling wisps, tumbling leaves, petals and ash flakes, electric arcs, droplets,
splats and soft flares. Everything is drawn with numpy (the 3D shapes are sphere-traced convex solids with noise), so it
is free and the same for the same seed.

    python -m fxpipe shapes --shape rock --style realistic --seed 1 --out sheet.png [--cell 128]
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable, Optional

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

from .common import Array, FxPipeError

STYLES = ("realistic", "toon")
COLS = 4
LIGHT = np.array([-0.5, 0.7, 0.5])
LIGHT = LIGHT / np.linalg.norm(LIGHT)


@dataclass(frozen=True)
class Shape:
    what: str
    tags: tuple[str, ...]
    #: "variants": 16 different particles (pick one per particle); "frames": 16 frames of one particle (play in order)
    cells: str
    draw: Callable[[np.random.Generator, int, int, int], tuple[Array, Array]]  # (rng, index, cell, style) -> (v, a)


def _xy(n: int) -> tuple[Array, Array]:
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    return (x + 0.5) / n * 2 - 1, 1 - (y + 0.5) / n * 2  # x right, y up, -1..1


def _rot(ax: float, ay: float, az: float) -> Array:
    cx, sx, cy, sy, cz, sz = math.cos(ax), math.sin(ax), math.cos(ay), math.sin(ay), math.cos(az), math.sin(az)
    rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return rz @ ry @ rx


def _noise3(rng: np.random.Generator, n: int = 24) -> Array:
    return gaussian_filter(rng.standard_normal((n, n, n)), 2.0, mode="wrap").astype(np.float32)


# --- 3D solids: sphere tracing a convex polytope (max of plane distances) with a little noise --------------------------

def _solid(planes: Array, offsets: Array, scale: Array, noise: Optional[Array], rough: float, rot: Array, n: int,
           style: int, translucent: float = 0.0, base: float = 0.3, spread: float = 0.35) -> tuple[Array, Array]:
    x, y = _xy(n)
    ro = np.stack([x, y, np.full_like(x, 2.0)], -1).reshape(-1, 3)
    rd = np.array([0.0, 0.0, -1.0])
    inv = rot.T

    def sdf(p: Array) -> Array:
        q = (p @ inv.T) / scale
        d = (q @ planes.T - offsets).max(1)
        if noise is not None:
            g = (q * 0.5 + 0.5) * (noise.shape[0] - 1)
            d = d + rough * map_coordinates(noise, g.T, order=1, mode="wrap")
        return d * scale.min()

    t = np.zeros(len(ro))
    hit = np.zeros(len(ro), bool)
    for _ in range(64):
        p = ro + t[:, None] * rd
        d = sdf(p)
        hit |= d < 1e-3
        t = np.where(hit, t, t + np.maximum(d * 0.8, 2e-3))
        if (t > 4).all():
            break
    p = ro + t[:, None] * rd
    e = 2e-3
    nrm = np.stack([sdf(p + np.array([e, 0, 0])) - sdf(p - np.array([e, 0, 0])),
                    sdf(p + np.array([0, e, 0])) - sdf(p - np.array([0, e, 0])),
                    sdf(p + np.array([0, 0, e])) - sdf(p - np.array([0, 0, e]))], 1)
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-9
    ndl = np.clip(nrm @ LIGHT, 0, 1)
    spec = np.clip(nrm @ (LIGHT + np.array([0, 0, 1.0])) / np.linalg.norm(LIGHT + np.array([0, 0, 1.0])), 0, 1) ** 24
    rim = (1 - np.clip(nrm[:, 2], 0, 1)) ** 2
    a = hit.astype(np.float32).reshape(n, n)
    if style == 1:
        band = np.clip((ndl * 3).astype(int), 0, 2)
        v = np.array([base, base + spread * 0.5, base + spread])[band] + 0.35 * translucent * (spec > 0.5)
    else:
        v = base + spread * ndl + 0.12 * rim * translucent + (0.06 + 0.55 * translucent) * spec
    v = v.reshape(n, n).astype(np.float32)
    if translucent > 0 and style == 0:
        # see-through bodies: thinner in the middle of the face, edges and glints stay
        a = a * (1 - 0.45 * translucent * (1 - rim.reshape(n, n)))
    a = _aa(a, n)
    return np.clip(v, 0, 1), a


def _aa(a: Array, n: int) -> Array:
    return np.clip(gaussian_filter(a, 0.6), 0, 1).astype(np.float32)


def _random_planes(rng: np.random.Generator, k: int) -> tuple[Array, Array]:
    p = rng.standard_normal((k, 3))
    p /= np.linalg.norm(p, axis=1, keepdims=True)
    # a box around it, so a few random planes never leave the solid open to one side
    box = np.concatenate([np.eye(3), -np.eye(3)])
    return np.concatenate([p, box]), np.concatenate([rng.uniform(0.75, 1.0, k), np.full(6, 0.95)])


def _tumble(i: int, seed_axes: Array) -> Array:
    """16 frames of a full tumble around a slanted axis."""
    a = 2 * math.pi * i / 16
    return _rot(a * seed_axes[0], a * seed_axes[1], a * seed_axes[2])


def draw_rock(rng, i, n, style):
    r = np.random.default_rng(int(rng.integers(1 << 30)))  # same rock in every frame
    planes, off = _random_planes(r, 14)
    noise = _noise3(r)
    rot = _tumble(i, np.array([1.0, 0.6, 0.3]))
    return _solid(planes, off, np.array([0.55, 0.45, 0.5]), noise, 0.35, rot, n, style, base=0.06, spread=0.2)


def draw_debris(rng, i, n, style):
    # 16 different chunks (variants): flat slabs, wedges and splinters
    planes, off = _random_planes(rng, int(rng.integers(6, 11)))
    sc = np.array([rng.uniform(0.3, 0.5), rng.uniform(0.12, 0.28), rng.uniform(0.25, 0.45)])
    rot = _rot(*rng.uniform(0, 2 * np.pi, 3))
    return _solid(planes, off, sc, _noise3(rng), 0.2, rot, n, style, base=0.06, spread=0.2)


def _prism(sides: int, length: float, point: float) -> tuple[Array, Array]:
    pl, of = [], []
    for k in range(sides):
        a = 2 * math.pi * k / sides
        pl.append([math.cos(a), 0, math.sin(a)])
        of.append(0.35)
        # the pointed tip: faces leaning in at the top
        tip = np.array([math.cos(a), point, math.sin(a)])
        pl.append(list(tip / np.linalg.norm(tip)))
        of.append((0.35 + point * length) / np.linalg.norm(tip))
    pl.append([0, -1, 0])
    of.append(length * 0.6)
    return np.array(pl), np.array(of)


def draw_crystal(rng, i, n, style):
    r = np.random.default_rng(int(rng.integers(1 << 30)))
    planes, off = _prism(6, 1.0, 0.9)
    rot = _tumble(i, np.array([0.7, 1.0, 0.4]))
    return _solid(planes, off, np.array([0.38, 0.55, 0.38]), _noise3(r), 0.04, rot, n, style, translucent=0.8,
                  base=0.45, spread=0.4)


def draw_glass(rng, i, n, style):
    planes, off = _random_planes(rng, 5)
    planes = np.concatenate([planes * np.array([1, 1, 0.2]), [[0, 0, 1], [0, 0, -1]]])
    planes /= np.linalg.norm(planes, axis=1, keepdims=True)
    off = np.concatenate([off, [0.06, 0.06]])
    rot = _rot(*rng.uniform(0, 2 * np.pi, 3))
    return _solid(planes, off, np.array([0.5, 0.5, 0.5]), None, 0.0, rot, n, style, translucent=1.0, base=0.5,
                  spread=0.35)


def draw_ice(rng, i, n, style):
    planes, off = _random_planes(rng, 9)
    rot = _rot(*rng.uniform(0, 2 * np.pi, 3))
    sc = np.array([rng.uniform(0.35, 0.5), rng.uniform(0.28, 0.42), rng.uniform(0.3, 0.45)])
    return _solid(planes, off, sc, _noise3(rng), 0.08, rot, n, style, translucent=0.6, base=0.5, spread=0.38)


# --- flat shapes ------------------------------------------------------------------------------------------------------

def _finish(v: Array, a: Array, style: int, bands: tuple[float, ...] = (0.45, 0.7, 0.95)) -> tuple[Array, Array]:
    a = np.clip(a, 0, 1).astype(np.float32)
    v = np.clip(v, 0, 1).astype(np.float32)
    if style == 1:
        a = np.clip((gaussian_filter(a, 0.7) - 0.4) / 0.08, 0, 1)
        q = np.clip(((v - 0.3) / 0.7 * len(bands)).astype(int), 0, len(bands) - 1)
        v = np.array(bands, np.float32)[q]
    return v, a


def _stroke(n: int, pts: Array, width: Array, soft: float) -> tuple[Array, Array]:
    """Distance to a polyline with a width per point: (coverage, 0..1 along the line)."""
    x, y = _xy(n)
    best = np.full(x.shape, 1e9, np.float32)
    along = np.zeros(x.shape, np.float32)
    wid = np.zeros(x.shape, np.float32)
    seg = len(pts) - 1
    for k in range(seg):
        p0, p1 = pts[k], pts[k + 1]
        d = p1 - p0
        L2 = float(d @ d) + 1e-9
        t = np.clip(((x - p0[0]) * d[0] + (y - p0[1]) * d[1]) / L2, 0, 1)
        dist = np.hypot(x - p0[0] - t * d[0], y - p0[1] - t * d[1])
        closer = dist < best
        best = np.where(closer, dist, best)
        along = np.where(closer, (k + t) / seg, along)
        wid = np.where(closer, width[k] * (1 - t) + width[k + 1] * t, wid)
    cov = np.clip((wid - best) / soft + 0.5, 0, 1)
    return cov.astype(np.float32), along


def draw_spark(rng, i, n, style):
    # elongated hot spark: white core, softer coloured edge, a slight bend; head on the right
    L = rng.uniform(0.7, 0.95)
    bend = rng.uniform(-0.12, 0.12)
    s = np.linspace(0, 1, 12)
    pts = np.stack([-L + 2 * L * s, bend * np.sin(np.pi * s) + rng.uniform(-0.02, 0.02, 12) * (i % 3 == 0)], 1)
    w = 0.035 + 0.1 * s ** 1.5
    cov, along = _stroke(n, pts, w, 0.02)
    core, _ = _stroke(n, pts, w * 0.35, 0.015)
    if style == 1:
        return _finish(0.55 + 0.4 * core, cov, 1, (0.6, 0.8, 0.98))
    halo = gaussian_filter(cov, n * 0.03)
    v = 0.5 + 0.2 * along + 0.3 * core
    a = np.maximum(cov * (0.35 + 0.65 * along), halo * 0.5 * along)
    return _finish(v, a, 0)


def draw_ember(rng, i, n, style):
    # 16 frames of one ember flickering: an irregular hot blob whose glow breathes and shifts
    r = np.random.default_rng(int(rng.integers(1 << 30)))
    x, y = _xy(n)
    ph = r.uniform(0, 2 * np.pi, 5)
    ang = np.arctan2(y, x)
    t = 2 * np.pi * i / 16
    rad = 0.32 * (1 + 0.18 * np.sin(3 * ang + ph[0]) + 0.1 * np.sin(5 * ang + ph[1] + t))
    d = np.hypot(x * 1.15, y)
    body = np.clip((rad - d) / 0.05, 0, 1)
    flick = 0.75 + 0.25 * math.sin(t * 2 + ph[2]) * math.sin(t * 3 + ph[3])
    hot = np.clip(1 - d / (rad * 0.9 + 1e-6), 0, 1) ** 0.8 * flick
    glow = np.exp(-(d / (0.5 * flick + 0.15)) ** 2) * 0.45 * flick
    if style == 1:
        return _finish(0.5 + 0.48 * hot, body, 1, (0.55, 0.78, 0.98))
    return _finish(0.42 + 0.58 * hot, np.maximum(body * (0.6 + 0.4 * hot), glow), 0)


def draw_wisp(rng, i, n, style):
    # a curling tendril: a spiral that tightens, tapered at both ends
    turns = rng.uniform(0.6, 1.4) * rng.choice([-1, 1])
    s = np.linspace(0, 1, 40)
    a0 = rng.uniform(0, 2 * np.pi)
    r = 0.75 * (1 - rng.uniform(0.45, 0.8) * s) * (1 + 0.12 * np.sin(s * rng.uniform(4, 9) + a0))
    ang = a0 + turns * 2 * np.pi * s ** rng.uniform(0.7, 1.6)
    pts = np.stack([r * np.cos(ang) * 0.9, r * np.sin(ang) * 0.9 + 0.05], 1)
    w = 0.012 + 0.06 * np.sin(np.pi * s) ** 0.8
    cov, along = _stroke(n, pts, w, 0.02)
    if style == 1:
        return _finish(0.5 + 0.4 * along, cov, 1, (0.5, 0.72, 0.92))
    soft = gaussian_filter(cov, n * 0.012)
    return _finish(0.45 + 0.45 * along, np.maximum(cov * 0.85, soft * 0.6), 0)


def _flat_tumble(outline: Callable[[Array, Array], Array], i: int, n: int, axes: Array, base: float, spread: float,
                 style: int, vein: Optional[Callable[[Array, Array], Array]] = None) -> tuple[Array, Array]:
    """A flat shape (in its own u, v) tumbling in 3D, seen orthographically: frame i of 16."""
    rot = _tumble(i, axes)
    x, y = _xy(n)
    # the plane spanned by rot's first two columns; solve for (u, v) of the plane point under each pixel
    m = rot[:2, :2]
    det = m[0, 0] * m[1, 1] - m[0, 1] * m[1, 0]
    if abs(det) < 0.06:
        det = 0.06 * (1 if det >= 0 else -1)
    u = (m[1, 1] * x - m[0, 1] * y) / det
    v = (-m[1, 0] * x + m[0, 0] * y) / det
    a = outline(u, v)
    nrm = rot[:, 2]
    ndl = abs(float(nrm @ LIGHT))
    shade = base + spread * ndl
    val = np.full_like(x, shade)
    if vein is not None:
        val = val - 0.08 * vein(u, v)
    if style == 1:
        return _finish(val, a, 1, (base, base + spread * 0.5, base + spread))
    return _finish(val, _aa(a, n), 0)


def draw_leaf(rng, i, n, style):
    def outline(u, v):
        w = 0.36 * np.sin(np.clip((v + 0.85) / 1.6, 0, 1) * np.pi) ** 0.9
        return ((np.abs(u) < w) & (v > -0.85) & (v < 0.75)).astype(np.float32) + \
            ((np.abs(u) < 0.025) & (v <= -0.85) & (v > -0.98)).astype(np.float32)
    def vein(u, v):
        main = np.exp(-(u / 0.02) ** 2)
        side = np.exp(-((np.abs(u) * 0.8 - (v - 0.1) * 0.5) % 0.22 / 0.03) ** 2) * (np.abs(u) < 0.3)
        return main + 0.5 * side
    return _flat_tumble(outline, i, n, np.array([1.0, 0.45, 0.25]), 0.3, 0.35, style, vein)


def draw_petal(rng, i, n, style):
    def outline(u, v):
        t = np.clip((v + 0.7) / 1.4, 0, 1)
        w = 0.42 * np.sin(t * np.pi * 0.95) ** 0.6 * (1 - 0.25 * np.exp(-((u) / 0.08) ** 2) * (v > 0.55))
        return ((np.abs(u) < w) & (v > -0.7) & (v < 0.72)).astype(np.float32)
    return _flat_tumble(outline, i, n, np.array([0.6, 1.0, 0.4]), 0.5, 0.4, style)


def draw_ash(rng, i, n, style):
    r = np.random.default_rng(int(rng.integers(1 << 30)))
    k = int(r.integers(5, 9))
    angs = np.sort(r.uniform(0, 2 * np.pi, k))
    rads = r.uniform(0.35, 0.7, k)

    def outline(u, v):
        ang = np.arctan2(v, u) % (2 * np.pi)
        rr = np.interp(ang, np.concatenate([angs, angs[:1] + 2 * np.pi]), np.concatenate([rads, rads[:1]]),
                       period=2 * np.pi)
        return (np.hypot(u, v) < rr).astype(np.float32)
    v, a = _flat_tumble(outline, i, n, np.array([0.8, 0.7, 0.5]), 0.08, 0.22, style)
    # a glowing edge on some flakes (burning paper)
    if i % 2 == 0 and style == 0:
        edge = np.clip(a - gaussian_filter(a, 1.6) * 1.2, 0, 1)
        v = np.maximum(v, edge * 2.5 * 0.7)
    return v, a


def draw_arc(rng, i, n, style):
    # a branching electric arc across the cell, white core and glow
    pts = [np.array([-0.9, rng.uniform(-0.3, 0.3)])]
    end = np.array([0.9, rng.uniform(-0.3, 0.3)])
    k = 14
    for j in range(1, k):
        t = j / k
        base = pts[0] * (1 - t) + end * t
        pts.append(base + np.array([0, rng.normal(0, 0.12)]))
    pts.append(end)
    P = np.array(pts)
    cov, _ = _stroke(n, P, np.full(len(P), 0.018), 0.012)
    for _ in range(int(rng.integers(1, 4))):
        j = int(rng.integers(2, k - 2))
        b = [P[j]]
        d = np.array([rng.uniform(0.1, 0.25), rng.choice([-1, 1]) * rng.uniform(0.1, 0.3)])
        for _m in range(4):
            b.append(b[-1] + d + rng.normal(0, 0.06, 2))
        c2, _ = _stroke(n, np.array(b), np.linspace(0.013, 0.004, len(b)), 0.01)
        cov = np.maximum(cov, c2)
    if style == 1:
        return _finish(0.6 + 0.38 * cov, cov, 1, (0.62, 0.82, 0.99))
    glow = gaussian_filter(cov, n * 0.025)
    return _finish(0.55 + 0.45 * cov, np.maximum(cov, np.clip(glow * 2.2, 0, 0.75)), 0)


def draw_droplet(rng, i, n, style):
    # a falling drop: a teardrop stretched along its fall, a highlight and a darker rim
    x, y = _xy(n)
    st = rng.uniform(1.0, 2.2)
    yy = y * 1.0 + 0.1
    r0 = 0.32 / st ** 0.3
    w = np.where(yy < 0, r0 * np.sqrt(np.clip(1 - (yy / r0) ** 2, 0, 1)),
                 r0 * np.clip(1 - yy / (r0 * st * 1.6), 0, 1) ** 1.2)
    a = (np.abs(x) < w).astype(np.float32)
    nx = np.clip(x / (w + 1e-6), -1, 1)
    nz = np.sqrt(np.clip(1 - nx ** 2, 0, 1))
    ndl = np.clip(nx * LIGHT[0] + nz * LIGHT[2] + 0.3, 0, 1)
    spec = np.exp(-((x + r0 * 0.35) ** 2 + (yy + r0 * 0.25) ** 2) / (r0 * 0.12) ** 2)
    v = 0.4 + 0.3 * ndl + 0.3 * (1 - nz) ** 2 + 0.6 * spec
    if style == 1:
        return _finish(v, a, 1, (0.45, 0.68, 0.96))
    return _finish(v, _aa(a, n) * (0.75 + 0.25 * (1 - nz)), 0)


def draw_splat(rng, i, n, style):
    # a liquid splat on the ground (seen from above): a lobed pool with satellite drops
    x, y = _xy(n)
    ang = np.arctan2(y, x)
    d = np.hypot(x, y)
    lobes = sum(rng.uniform(0.02, 0.07) * np.sin(k * ang + rng.uniform(0, 6.3)) for k in (3, 5, 7, 11))
    a = (d < 0.42 + lobes).astype(np.float32)
    for _ in range(int(rng.integers(5, 11))):
        aa_ = rng.uniform(0, 2 * np.pi)
        rr = rng.uniform(0.5, 0.85)
        sz = rng.uniform(0.02, 0.06)
        cx, cy = rr * math.cos(aa_), rr * math.sin(aa_)
        a = np.maximum(a, (np.hypot(x - cx, y - cy) < sz).astype(np.float32))
        # a streak towards it
        t = np.clip((x * cx + y * cy) / (cx * cx + cy * cy), 0.6, 1.0)
        a = np.maximum(a, (np.hypot(x - t * cx, y - t * cy) < sz * 0.5 * (t - 0.5) * 2).astype(np.float32))
    soft = gaussian_filter(a, 2.0)
    edge = np.clip(1 - soft * 1.6, 0, 1) * a
    v = 0.4 + 0.3 * edge + 0.25 * np.clip(gaussian_filter(a, 4) - gaussian_filter(a, 1.2), 0, 1) * 4
    if style == 1:
        return _finish(v, a, 1, (0.42, 0.62, 0.9))
    return _finish(v, _aa(a, n) * 0.95, 0)


def draw_flare(rng, i, n, style):
    # soft flares: a glow with a few rays of different lengths and a faint ring on some
    x, y = _xy(n)
    d = np.hypot(x, y)
    ang = np.arctan2(y, x)
    rays = int(rng.choice([2, 4, 6, 8]))
    tw = rng.uniform(0, np.pi)
    ray = np.abs(np.cos((ang - tw) * rays / 2)) ** rng.uniform(40, 160) * np.exp(-d / rng.uniform(0.3, 0.7))
    core = np.exp(-(d / 0.09) ** 2)
    glow = np.exp(-(d / rng.uniform(0.25, 0.45)) ** 2) * 0.45
    ring = 0.0
    if i % 4 == 1:
        ring = np.exp(-((d - rng.uniform(0.5, 0.7)) / 0.03) ** 2) * 0.25
    a = np.clip(core + glow + ray * 0.8 + ring, 0, 1) * np.clip((1 - d) / 0.1, 0, 1)
    v = 0.55 + 0.45 * np.clip(core + ray * 0.5, 0, 1)
    if style == 1:
        return _finish(v, np.clip(core * 1.5 + ray * 1.2, 0, 1), 1, (0.65, 0.85, 1.0))
    return _finish(v, a, 0)


SHAPES: dict[str, Shape] = {
    "spark": Shape("elongated hot sparks with a white core and a coloured tail, head to the right; 16 variants, use as "
                   "streaks", ("spark", "streak", "hot", "ember", "shape"), "variants", draw_spark),
    "rock": Shape("a rendered 3D rock chunk in 16 rotations: play the cells in order for a tumble",
                  ("rock", "debris", "chunk", "tumble", "3d", "shape"), "frames", draw_rock),
    "debris": Shape("16 rendered 3D debris chunks: slabs, wedges and splinters", ("debris", "rubble", "chunk", "3d", "shape"),
                    "variants", draw_debris),
    "crystal": Shape("a rendered 3D crystal shard (pointed prism, see-through with glints) in 16 rotations",
                     ("shard", "crystal", "gem", "tumble", "3d", "shape"), "frames", draw_crystal),
    "glass": Shape("16 thin glass shards, see-through with bright edges and glints", ("shard", "glass", "shatter", "3d", "shape"),
                   "variants", draw_glass),
    "ice": Shape("16 rendered ice chunks, faceted and half see-through", ("shard", "ice", "frost", "chunk", "3d", "shape"),
                 "variants", draw_ice),
    "ember": Shape("one irregular ember flickering over 16 frames: its glow breathes and its outline shifts",
                   ("ember", "flicker", "glow", "fire", "shape"), "frames", draw_ember),
    "wisp": Shape("16 curling wisps and tendrils, tapered at both ends", ("wisp", "tendril", "curl", "magic", "smoke", "shape"),
                  "variants", draw_wisp),
    "leaf": Shape("a leaf with veins tumbling in 3D over 16 frames", ("leaf", "nature", "tumble", "wind", "shape"),
                  "frames", draw_leaf),
    "petal": Shape("a flower petal tumbling in 3D over 16 frames", ("petal", "flower", "nature", "tumble", "holy", "shape"),
                   "frames", draw_petal),
    "ash": Shape("16 ash flakes tumbling (every other one with a glowing burnt edge)", ("ash", "flake", "burnt", "fire", "shape"),
                 "frames", draw_ash),
    "arc": Shape("16 electric arcs with branches, white core and glow; cycle them for a flicker",
                 ("arc", "electric", "lightning", "zap", "shape"), "variants", draw_arc),
    "droplet": Shape("16 liquid drops stretched along their fall, with a highlight, falling down the cell",
                     ("droplet", "water", "liquid", "drop", "shape"), "variants", draw_droplet),
    "splat": Shape("16 liquid splats seen from above with satellite drops, for the ground", ("splat", "liquid", "ground", "water", "blood", "shape"),
                   "variants", draw_splat),
    "flare": Shape("16 soft flares: a glow with 2 to 8 rays, some with a faint ring", ("flare", "glint", "star", "glow", "shape"),
                   "variants", draw_flare),
}


def make_sheet(shape: str, style: str = "realistic", seed: int = 1, cell: int = 128) -> Image.Image:
    if shape not in SHAPES:
        raise FxPipeError(f'unknown shape "{shape}" (use one of {", ".join(SHAPES)})')
    if style not in STYLES:
        raise FxPipeError(f'unknown style "{style}" (use one of {", ".join(STYLES)})')
    if not (32 <= cell <= 512):
        raise FxPipeError("cell must be 32 to 512 px")
    s = SHAPES[shape]
    st = STYLES.index(style)
    rng = np.random.default_rng(seed * 1000 + list(SHAPES).index(shape))
    ss = 2 if cell <= 256 else 1  # draw at twice the size and scale down: clean edges
    out = np.zeros((COLS * cell, COLS * cell, 4), np.float32)
    frame_seed = int(rng.integers(1 << 30))
    for i in range(COLS * COLS):
        r = np.random.default_rng(frame_seed) if s.cells == "frames" else rng
        v, a = s.draw(r, i, cell * ss, st)
        if ss > 1:
            v = np.asarray(Image.fromarray(v.astype(np.float32), "F").resize((cell, cell), Image.LANCZOS))
            a = np.asarray(Image.fromarray(a.astype(np.float32), "F").resize((cell, cell), Image.LANCZOS))
        rr, cc = divmod(i, COLS)
        out[rr * cell:(rr + 1) * cell, cc * cell:(cc + 1) * cell] = np.dstack([v, v, v, a])
    return Image.fromarray(np.round(np.clip(out, 0, 1) * 255).astype(np.uint8), "RGBA")

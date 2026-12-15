#!/usr/bin/env python3
"""Ground textures of the look-aware stage backdrops (spec 93a), made procedurally (free, reproducible).

    python3 engine/tools/gen_stage_ground.py            # writes engine/tex/stage/ (kept out of the stock textures)

- stage_grit_albedo.png / stage_grit_normal.png (1024 px, tileable over 4 m): worn, irregular dark flagstones with
  gaps of packed earth and grit, pebbles and a few hairline cracks; the semi-real look's ground (backdrop `grit`).
  The albedo is dark (value 0.07 to 0.25) so the effect's own lights carry the scene. Roughness goes in its alpha.
- stage_soft_noise.png (512 px, tileable): three bands of soft value noise in R, G and B, used to break up the tiling
  of the grit ground and to paint the calm patches of the anime look's ground (backdrop `calm`).
Every texture tiles: the noise is filtered white noise on a torus (FFT) and the cells are periodic.
"""
import os
import sys

import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tex", "stage")


def band_noise(n, lo, hi, rng, power=1.0):
    """Tileable noise: white noise filtered to the frequency band lo..hi (cycles per tile), normalised to 0..1."""
    w = rng.standard_normal((n, n))
    f = np.fft.fftfreq(n) * n
    fx, fy = np.meshgrid(f, f)
    r = np.sqrt(fx * fx + fy * fy)
    filt = np.where((r >= lo) & (r <= hi), 1.0 / np.maximum(r, 1.0) ** power, 0.0)
    out = np.real(np.fft.ifft2(np.fft.fft2(w) * filt))
    out -= out.min()
    return out / max(out.max(), 1e-9)


def fbm(n, rng, base=2, octaves=6, gain=0.55):
    acc = np.zeros((n, n))
    amp = 1.0
    tot = 0.0
    f = base
    for _ in range(octaves):
        acc += amp * band_noise(n, f, f * 2, rng)
        tot += amp
        amp *= gain
        f *= 2
    return acc / tot


def voronoi(n, count, rng, jitter=1.0):
    """Periodic Voronoi: F1, F2 (in tile units) and the index of the nearest cell, per pixel."""
    g = int(np.ceil(np.sqrt(count)))
    pts = []
    for i in range(g):
        for j in range(g):
            pts.append(((i + 0.5 + (rng.random() - 0.5) * jitter) / g, (j + 0.5 + (rng.random() - 0.5) * jitter) / g))
    pts = np.array(pts)
    y, x = np.mgrid[0:n, 0:n] / n
    f1 = np.full((n, n), 9.0)
    f2 = np.full((n, n), 9.0)
    idx = np.zeros((n, n), dtype=np.int32)
    for k, (px, py) in enumerate(pts):
        dx = np.abs(x - px)
        dx = np.minimum(dx, 1.0 - dx)
        dy = np.abs(y - py)
        dy = np.minimum(dy, 1.0 - dy)
        d = np.sqrt(dx * dx + dy * dy)
        closer = d < f1
        f2 = np.where(closer, f1, np.minimum(f2, d))
        idx = np.where(closer, k, idx)
        f1 = np.where(closer, d, f1)
    return f1, f2, idx, len(pts)


def warp(a, n, rng, amount):
    """Domain warp by tileable noise (amount in pixels), so cell edges are not straight."""
    wx = (band_noise(n, 3, 10, rng) - 0.5) * 2 * amount
    wy = (band_noise(n, 3, 10, rng) - 0.5) * 2 * amount
    y, x = np.mgrid[0:n, 0:n]
    xs = (x + wx).astype(np.int32) % n
    ys = (y + wy).astype(np.int32) % n
    return a[ys, xs]


def normal_from_height(h, strength):
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * 0.5 * strength
    nz = np.ones_like(h)
    ln = np.sqrt(dx * dx + dy * dy + nz * nz)
    # OpenGL convention (Godot): +Y up in the image means the surface tilts towards -v
    nx, ny, nz = -dx / ln, dy / ln, nz / ln
    return np.stack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5], axis=-1)


def grit(n=1024, seed=93):
    rng = np.random.default_rng(seed)
    # flagstones: ~20 irregular slabs per 4 m tile, edges warped
    f1, f2, idx, count = voronoi(n, 20, rng, jitter=0.95)
    edge = warp(warp(f2 - f1, n, rng, 16), n, rng, 3)
    idx = warp(idx, n, rng, 16)
    chip = band_noise(n, 40, 160, rng)
    gap = 0.003 + 0.006 * band_noise(n, 4, 12, rng) + 0.012 * np.clip(chip - 0.62, 0, 1)
    slab = np.clip((edge - gap) / 0.018, 0.0, 1.0)  # 0 in the gaps, 1 on the slabs, a worn, chipped bevel between
    bevel = np.sqrt(slab)
    tone = rng.random(count)
    tilt_x = (rng.random(count) - 0.5) * 0.08
    tilt_y = (rng.random(count) - 0.5) * 0.08
    y, x = np.mgrid[0:n, 0:n] / n
    surf = fbm(n, rng, base=6, octaves=6, gain=0.6)
    fine = band_noise(n, 90, 300, rng)
    grain = band_noise(n, 200, 512, rng)
    pits = np.clip((band_noise(n, 60, 200, rng) - 0.7) * 4, 0, 1)
    stains = band_noise(n, 1, 5, rng)
    # pebbles and grit in the gaps and scattered on the slabs
    p1, _, _, _ = voronoi(n, 900, rng, jitter=1.0)
    pr = 0.0045 + 0.004 * band_noise(n, 30, 80, rng)
    pebble = np.clip(1.0 - p1 / pr, 0.0, 1.0) ** 0.6
    keep = band_noise(n, 20, 60, rng) > 0.55
    pebble = np.where(keep, pebble, 0.0)
    # hairline cracks inside a few slabs
    c1, c2, _, _ = voronoi(n, 40, rng, jitter=1.0)
    crack = warp(warp(np.clip(1.0 - (c2 - c1) / 0.0025, 0.0, 1.0), n, rng, 10), n, rng, 2)
    crack *= (band_noise(n, 2, 6, rng) > 0.62) * slab
    height = bevel * (0.55 + 0.12 * surf + tilt_x[idx] * (x - 0.5) + tilt_y[idx] * (y - 0.5)) + (0.05 * fine + 0.03 * grain - 0.05 * pits) * slab
    height = np.maximum(height, pebble * 0.35 * (1 - slab) + 0.15 * fine * (1 - slab) * 0.4)
    height -= crack * 0.08
    # colour: cool grey-brown slabs, darker warm earth in the gaps, stains, light dust on the slab edges
    slab_col = np.array([0.155, 0.150, 0.145])
    warm = np.array([0.17, 0.145, 0.12])
    earth = np.array([0.075, 0.062, 0.052])
    t = tone[idx][..., None]
    col = slab_col * (0.6 + 0.8 * t) * (1 - 0.3 * t) + warm * 0.45 * t
    col = col * (0.8 + 0.35 * surf[..., None]) * (0.85 + 0.3 * stains[..., None])
    col = col * (0.82 + 0.22 * fine[..., None]) * (0.85 + 0.3 * grain[..., None]) * (1 - 0.35 * pits[..., None])
    damp = np.clip((band_noise(n, 2, 8, rng) - 0.55) * 3, 0, 1)
    col = col * (1 - 0.3 * damp[..., None])
    s = slab[..., None]
    gap_col = earth * (0.7 + 0.4 * fine[..., None] + 0.4 * grain[..., None]) + np.array([0.06, 0.055, 0.05]) * pebble[..., None]
    col = col * s + gap_col * (1 - s)
    dust = np.clip(1.0 - np.abs(slab - 0.5) * 2, 0, 1) * 0.04
    col = col + dust[..., None]
    col = col * (1 - 0.3 * crack[..., None])
    rough = 0.82 + 0.1 * (1 - slab) + 0.06 * fine - 0.08 * slab * (1 - surf)
    alb = np.concatenate([np.clip(col, 0, 1), np.clip(rough, 0, 1)[..., None]], axis=-1)
    nrm = normal_from_height(height, strength=n / 64.0)
    return alb, nrm


def soft_noise(n=512, seed=17):
    rng = np.random.default_rng(seed)
    return np.stack([fbm(n, rng, base=1, octaves=3, gain=0.5), fbm(n, rng, base=3, octaves=3, gain=0.5),
        fbm(n, rng, base=10, octaves=4, gain=0.55)], axis=-1)


def save(a, name, mode):
    Image.fromarray(np.round(np.clip(a, 0, 1) * 255).astype(np.uint8), mode).save(os.path.join(OUT, name), optimize=True)
    print("wrote", name)


def main():
    alb, nrm = grit()
    # albedo stored in sRGB (the shader reads it as source_color); the darks get the gamma's precision
    rgb = np.clip(alb[..., :3], 0, 1) ** (1 / 2.2)
    save(np.concatenate([rgb, alb[..., 3:]], axis=-1), "stage_grit_albedo.png", "RGBA")
    save(nrm, "stage_grit_normal.png", "RGB")
    save(soft_noise(), "stage_soft_noise.png", "RGB")


if __name__ == "__main__":
    sys.exit(main())

"""Turn Blender flipbook renders (fx_bake_flipbook.py: shade_####.png + flame_####.png) into an FX Forge flipbook.

Forge encoding: RGB = ramp value, A = alpha, 8x8 grid of 256 px cells (2048 px sheet), frames row-major.
  smoke  -> value 0.04..0.33 from the lit shade, posterized into toon bands (cel look, not realistic soft smoke)
  flame  -> value 0.42..1.0 (deep colour .. white-hot), blended over the smoke where the flame is strong
  alpha  -> sharpened density coverage (toon edge) or flame
  fit    -> crops all frames to the union bbox of the content (one square crop for the whole sequence, so motion
            stays stable) and scales it to fill the cell like the procedural fb_* sheets
Usage: python fx_flipbook.py <render_dir> <out.png> [--grid 8] [--cell 256] [--bands 3] [--fit 0.04] [--preview out.webp]
"""
import argparse, glob, os
import numpy as np
from scipy.ndimage import gaussian_filter
from PIL import Image


def sm(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)


ap = argparse.ArgumentParser(); ap.add_argument("dir"); ap.add_argument("out")
ap.add_argument("--grid", type=int, default=8); ap.add_argument("--cell", type=int, default=256)
ap.add_argument("--bands", type=int, default=3, help="toon bands for the smoke shading (0 = smooth)")
ap.add_argument("--edge", type=float, nargs=2, default=(0.10, 0.32), help="density alpha smoothstep (toon edge)")
ap.add_argument("--fit", type=float, default=0.04, help="union-bbox crop margin (fraction of the crop); <0 = no crop")
ap.add_argument("--anchor", default="center", choices=["center", "bottom"], help="where the crop sits vertically when it is clamped")
ap.add_argument("--soften", type=float, default=1.6, help="gaussian sigma (px, at cell size) on density before the toon edge: kills render grain")
ap.add_argument("--soften_grow", type=float, default=2.5, help="soften sigma grows by this factor over the sequence")
ap.add_argument("--warp", type=float, default=1.0, help="time warp: >1 spends more cells on the start (short fire phases)")
ap.add_argument("--direct", action="store_true", help="renders already carry the encoding (fx_bake_stylized.py): only crop + pack")
ap.add_argument("--preview", default="")
a = ap.parse_args()

shades = sorted(glob.glob(os.path.join(a.dir, "shade_*.png")))
n = min(len(shades), a.grid * a.grid)
if not n:
    raise SystemExit("no shade_*.png in " + a.dir)
C = a.cell; sheet = np.zeros((a.grid * C, a.grid * C, 4), np.float32); prev = []


def raw(p):
    return np.asarray(Image.open(p).convert("RGBA"), np.float32) / 255 if os.path.exists(p) else None


frames = []
src = [int(round((len(shades) - 1) * (i / max(n - 1, 1)) ** a.warp)) for i in range(n)]
for i in range(n):
    s_ = raw(shades[src[i]]); f_ = raw(shades[src[i]].replace("shade_", "flame_"))
    frames.append((s_, f_ if f_ is not None else np.zeros_like(s_)))
H, W = frames[0][0].shape[:2]
box = (0, 0, W, H)
if a.fit >= 0:  # one square crop around the union of all frames' content
    cov = np.zeros((H, W), np.float32)
    for s_, f_ in frames:
        cov = np.maximum(cov, gaussian_filter(np.maximum(s_[..., 3], f_[..., :3].max(-1)), 2))
    ys, xs = np.where(cov > 0.12)
    if len(xs):
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        side = int(max(x1 - x0, y1 - y0) * (1 + 2 * a.fit)); side = min(side, max(W, H))
        cx = (x0 + x1) // 2; cy = (y0 + y1) // 2 if a.anchor == "center" else y1 - side // 2 + int(side * a.fit)
        bx = int(np.clip(cx - side // 2, 0, W - side)); by = int(np.clip(cy - side // 2, 0, H - side))
        box = (bx, by, bx + side, by + side)
        print("fit crop", box, f"({side}px of {W}x{H})")


def load(arr):
    im = arr[box[1]:box[3], box[0]:box[2]]
    if im.shape[:2] != (C, C):
        im = np.dstack([np.asarray(Image.fromarray(im[..., k]).resize((C, C), Image.LANCZOS)) for k in range(4)])
    return np.clip(im, 0, 1)


# global normalisation (per-frame normalising makes the shading pump)
# flame strength: the emission colour clips to white in the render, so the flame's absorption alpha
# (density-driven, graded) is the usable signal
fa = np.concatenate([f_[..., 3].ravel() for _, f_ in frames]); fa = fa[fa > 0.02]
Fmax = max(np.quantile(fa, 0.99), 1e-3) if len(fa) else 1.0
for i in range(n):
    s = load(frames[i][0]); f = load(frames[i][1])
    if a.direct:
        al = s[..., 3]; v = np.where(al > 1e-3, s[..., :3].mean(-1) / np.maximum(al, 1e-3), 0)
        r, c = divmod(i, a.grid)
        sheet[r * C:(r + 1) * C, c * C:(c + 1) * C] = np.dstack([v, v, v, al])
        continue
    if a.soften > 0:
        sg = a.soften * (1 + a.soften_grow * i / max(n - 1, 1))  # thinning smoke gets blobbier, not grainier
        s = np.dstack([gaussian_filter(s[..., k], sg) for k in range(4)])
        f = np.dstack([gaussian_filter(f[..., k], a.soften * 0.6) for k in range(4)])
    As = s[..., 3]
    L = np.where(As > 1e-3, s[..., :3].mean(-1) / np.maximum(As, 1e-3), 0)  # un-premultiply
    L = np.clip(L / max(np.quantile(L[As > 0.2], 0.98) if (As > 0.2).any() else 1, 1e-3), 0, 1)
    if a.bands > 1:  # posterize with soft steps
        k = a.bands - 1; x = L * k; Lq = (np.floor(x) + sm(0.35, 0.65, x - np.floor(x))) / k
    else:
        Lq = L
    F = np.clip(f[..., 3] / Fmax, 0, 1) ** 1.3  # hot core white, rim deep
    v_smoke = 0.04 + 0.29 * Lq
    v_fire = 0.42 + 0.58 * sm(0.05, 0.9, F)
    w = sm(0.06, 0.3, F)
    v = v_smoke * (1 - w) + v_fire * w
    al = np.maximum(sm(a.edge[0], a.edge[1], As), sm(0.03, 0.2, F))
    r, c = divmod(i, a.grid)
    sheet[r * C:(r + 1) * C, c * C:(c + 1) * C] = np.dstack([v, v, v, al])
    if a.preview:
        bg = np.array([0.30, 0.42, 0.22]); col = np.dstack([v, v, v])
        prev.append(Image.fromarray(((col * al[..., None] + bg * (1 - al[..., None])) * 255).astype(np.uint8)))

Image.fromarray((np.clip(sheet, 0, 1) * 255 + .5).astype(np.uint8), "RGBA").save(a.out)
print("wrote", a.out, f"{n} frames")
if prev:
    prev[0].save(a.preview, save_all=True, append_images=prev[1:], duration=33, loop=0)
    print("preview", a.preview)

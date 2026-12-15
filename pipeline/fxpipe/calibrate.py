"""Calibrate a converted texture against the texture it replaces (port of paint_pipeline.py's calibrate()).

Matches the target's value range and mean brightness (gamma), its content box (keeps the aspect and the centre) and,
when the painted shape is fuller, its covered area (shrinks up to 25%), so a painted texture is no brighter or heavier
than the original and drops into existing effects without retuning layer sizes or ramp positions.
"""
from __future__ import annotations

import numpy as np
from PIL import Image

from .common import Array


def stats(img: Array) -> dict[str, float]:
    m = img[..., 3] > 0.5
    v = img[..., 0][m] if m.any() else np.array([0.0, 1.0])
    ys, xs = np.nonzero(img[..., 3] > 0.05)
    h, w = img.shape[:2]
    return dict(
        vlo=float(np.quantile(v, 0.02)),
        vhi=float(np.quantile(v, 0.995)),
        fw=(xs.max() - xs.min() + 1) / w if len(xs) else 1,
        fh=(ys.max() - ys.min() + 1) / h if len(ys) else 1,
        cx=(xs.max() + xs.min()) / 2 / w if len(xs) else 0.5,
        cy=(ys.max() + ys.min()) / 2 / h if len(ys) else 0.5,
    )


def calibrate(img: Array, target: Array) -> Image.Image:
    """img and target as RGBA floats 0..1. Returns the calibrated picture (the input unchanged when it is empty)."""
    t = stats(target)
    s = stats(img)
    a_ = img[..., 3]
    v = img[..., 0]
    span = max(s["vhi"] - s["vlo"], 1e-3)
    u = np.clip((v - s["vlo"]) / span, 0, 1)
    tm, pm = target[..., 3] > 0.5, a_ > 0.5
    if tm.any() and pm.any() and t["vhi"] - t["vlo"] > 0.02:
        mt = np.clip(np.mean((target[..., 0][tm] - t["vlo"]) / (t["vhi"] - t["vlo"])), 0.05, 0.95)
        mp = np.clip(np.mean(u[pm]), 0.05, 0.95)
        u = u ** float(np.clip(np.log(mt) / np.log(mp), 0.4, 3.0))
    v = np.clip(t["vlo"] + u * (t["vhi"] - t["vlo"]), 0, 1)
    out = np.dstack([v, v, v, a_])
    H, W = target.shape[:2]
    ys, xs = np.nonzero(a_ > 0.05)
    if not len(xs):  # nothing to place: the lab script left the file as it was
        return Image.fromarray((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")
    crop = out[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    k = min(t["fw"] * W / crop.shape[1], t["fh"] * H / crop.shape[0])
    t_area = float(target[..., 3].sum())
    p_area = float(crop[..., 3].sum()) * k * k
    if p_area > t_area * 1.1:
        k *= max(0.75, np.sqrt(t_area * 1.1 / p_area))
    nw, nh = max(1, int(crop.shape[1] * k)), max(1, int(crop.shape[0] * k))
    im = Image.fromarray((crop * 255 + 0.5).astype(np.uint8), "RGBA").resize((nw, nh), Image.LANCZOS)
    side = max(W, H, 512) if W == H else W  # painted square textures get at least 512 px
    sc = side / W
    im = im.resize((max(1, int(nw * sc)), max(1, int(nh * sc))), Image.LANCZOS)
    canvas = Image.new("RGBA", (int(W * sc), int(H * sc)), (0, 0, 0, 0))
    canvas.paste(im, (int(t["cx"] * W * sc - im.width / 2), int(t["cy"] * H * sc - im.height / 2)))
    return canvas

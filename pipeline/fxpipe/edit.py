"""Free local edits of an engine texture (RGB = ramp value, A = alpha): thicker, thinner, softer, harder, contrast,
levels, warp, erode, crop, tileable, polar wrap, flip, rotate, scale. The edits run in order; the result keeps the
encoding, and the size of the input except for polar (a square). Used by the app's edit_texture tool.

Each edit is a dict with "op" and its numbers, for example {"op": "thinner", "px": 3}. Seeded edits (warp, erode)
give the same picture for the same seed.
"""
from __future__ import annotations

from typing import Any, Callable

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, grey_dilation, grey_erosion, map_coordinates

from .common import Array, FxPipeError, as_array, sm, to_image

#: op -> (number name, min, max, default); the app checks the same ranges (app/shared editTextureInput)
LIMITS: dict[str, dict[str, tuple[float, float, float]]] = {
    "thicker": {"px": (1, 32, 2)},
    "thinner": {"px": (1, 32, 2)},
    "soften": {"px": (0.5, 32, 2)},
    "harden": {"amount": (1, 8, 2)},
    "contrast": {"amount": (0.2, 4, 1.5)},
    "levels": {"vlo": (0, 1, 0), "vhi": (0, 1, 1)},
    "warp": {"amount": (1, 64, 6), "scale": (4, 256, 32), "seed": (0, 99999, 1)},
    "erode": {"amount": (0, 1, 0.3), "scale": (2, 256, 16), "seed": (0, 99999, 1)},
    "crop": {"margin": (0, 0.4, 0.06)},
    "tileable": {},
    "polar": {"inner": (0, 0.9, 0.35)},
    "flip": {"axis": (0, 1, 0)},
    "rotate": {"deg": (-360, 360, 90)},
    "scale": {"factor": (0.25, 4, 1)},
}


def _num(e: dict[str, Any], name: str) -> float:
    lo, hi, default = LIMITS[e["op"]][name]
    v = e.get(name, default)
    if name == "axis" and isinstance(v, str):
        v = {"x": 0, "y": 1}.get(v, -1)
    try:
        f = float(v)
    except (TypeError, ValueError) as err:
        raise FxPipeError(f'{e["op"]}: {name} must be a number') from err
    if not lo <= f <= hi:
        raise FxPipeError(f'{e["op"]}: {name} must be between {lo:g} and {hi:g}')
    return f


def _noise(h: int, w: int, scale: float, seed: int) -> Array:
    """Smooth value noise 0..1 with features about `scale` pixels wide."""
    rng = np.random.default_rng(seed)
    n = gaussian_filter(rng.random((h, w)).astype(np.float32), scale / 3, mode="wrap")
    n -= n.min()
    return (n / max(float(n.max()), 1e-6)).astype(np.float32)


def _split(t: Array) -> tuple[Array, Array]:
    return t[..., 0].copy(), t[..., 3].copy()


def _join(v: Array, a: Array) -> Array:
    v = np.clip(v, 0, 1)
    return np.stack([v, v, v, np.clip(a, 0, 1)], -1).astype(np.float32)


def _resample(t: Array, ys: Array, xs: Array, wrap: bool = False) -> Array:
    """Samples value (weighted by alpha, so edges do not darken) and alpha at float coordinates."""
    v, a = _split(t)
    mode = "wrap" if wrap else "constant"
    aa = map_coordinates(a, [ys, xs], order=1, mode=mode, cval=0.0)
    va = map_coordinates(v * a, [ys, xs], order=1, mode=mode, cval=0.0)
    return _join(np.where(aa > 1e-4, va / np.maximum(aa, 1e-4), 0), aa)


def _thicker(t: Array, e: dict[str, Any]) -> Array:
    px = int(round(_num(e, "px")))
    v, a = _split(t)
    yy, xx = np.mgrid[-px:px + 1, -px:px + 1]
    disk = (xx * xx + yy * yy) <= px * px + 0.5
    return _join(grey_dilation(v * (a > 0.02), footprint=disk), grey_dilation(a, footprint=disk))


def _thinner(t: Array, e: dict[str, Any]) -> Array:
    px = int(round(_num(e, "px")))
    v, a = _split(t)
    yy, xx = np.mgrid[-px:px + 1, -px:px + 1]
    disk = (xx * xx + yy * yy) <= px * px + 0.5
    return _join(v, grey_erosion(a, footprint=disk))


def _soften(t: Array, e: dict[str, Any]) -> Array:
    s = _num(e, "px") / 2
    v, a = _split(t)
    aa = gaussian_filter(a, s)
    return _join(gaussian_filter(v * a, s) / np.maximum(aa, 1e-4), aa)


def _harden(t: Array, e: dict[str, Any]) -> Array:
    k = _num(e, "amount")
    v, a = _split(t)
    return _join(v, 0.5 + (a - 0.5) * k)


def _contrast(t: Array, e: dict[str, Any]) -> Array:
    k = _num(e, "amount")
    v, a = _split(t)
    seen = a > 0.05
    mid = float(np.average(v[seen], weights=a[seen])) if seen.any() else 0.5
    return _join(mid + (v - mid) * k, a)


def _levels(t: Array, e: dict[str, Any]) -> Array:
    lo, hi = _num(e, "vlo"), _num(e, "vhi")
    if lo >= hi:
        raise FxPipeError("levels: vlo must be below vhi")
    v, a = _split(t)
    seen = a > 0.05
    vmin, vmax = (float(v[seen].min()), float(v[seen].max())) if seen.any() else (0.0, 1.0)
    return _join(lo + (hi - lo) * (v - vmin) / max(vmax - vmin, 1e-4), a)


def _warp(t: Array, e: dict[str, Any]) -> Array:
    amt, scale, seed = _num(e, "amount"), _num(e, "scale"), int(_num(e, "seed"))
    h, w = t.shape[:2]
    dx = (_noise(h, w, scale, seed) - 0.5) * 2 * amt
    dy = (_noise(h, w, scale, seed + 7919) - 0.5) * 2 * amt
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    return _resample(t, yy + dy, xx + dx)


def _erode(t: Array, e: dict[str, Any]) -> Array:
    amt, scale, seed = _num(e, "amount"), _num(e, "scale"), int(_num(e, "seed"))
    v, a = _split(t)
    if amt <= 0:
        return t
    n = _noise(*a.shape, scale, seed)
    # evened out so `amount` is about the share of a solid shape that breaks away; faint parts go first
    n = (np.argsort(np.argsort(n, axis=None)).reshape(n.shape) / max(n.size - 1, 1)).astype(np.float32)
    keep = sm(amt - 0.04, amt + 0.04, n * (0.6 + 0.4 * a))
    return _join(v, a * keep)


def _crop(t: Array, e: dict[str, Any]) -> Array:
    margin = _num(e, "margin")
    h, w = t.shape[:2]
    ys, xs = np.nonzero(t[..., 3] > 0.03)
    if len(ys) == 0:
        raise FxPipeError("crop: the texture is empty")
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    part = t[y0:y1, x0:x1]
    ph, pw = part.shape[:2]
    fit = min(w * (1 - 2 * margin) / pw, h * (1 - 2 * margin) / ph)
    im = to_image(part).resize((max(1, round(pw * fit)), max(1, round(ph * fit))), Image.LANCZOS)
    canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    canvas.paste(im, ((w - im.width) // 2, (h - im.height) // 2))
    return as_array(canvas)


def _tileable(t: Array, _e: dict[str, Any]) -> Array:
    """Blends the picture with itself shifted by half: the edges come from the middle, so they meet when tiled."""
    h, w = t.shape[:2]
    sh = np.roll(np.roll(t, h // 2, 0), w // 2, 1)
    wy = 1 - np.abs(np.linspace(-1, 1, h, dtype=np.float32))
    wx = 1 - np.abs(np.linspace(-1, 1, w, dtype=np.float32))
    m = np.clip(np.minimum(wy[:, None], wx[None, :]) * 2.5, 0, 1)[..., None]
    return (t * m + sh * (1 - m)).astype(np.float32)


def _polar(t: Array, e: dict[str, Any]) -> Array:
    """A horizontal strip wrapped into a ring: left to right goes once around, top is the outer edge."""
    inner = _num(e, "inner")
    h, w = t.shape[:2]
    s = min(1024, max(h, w))
    yy, xx = np.mgrid[0:s, 0:s].astype(np.float32)
    cx = cy = (s - 1) / 2
    r = np.hypot(xx - cx, yy - cy) / (s / 2)
    ang = (np.arctan2(yy - cy, xx - cx) / (2 * np.pi)) % 1.0
    src_x = ang * (w - 1)
    src_y = (1 - (r - inner) / max(1 - inner, 1e-3)) * (h - 1)
    out = _resample(t, src_y, src_x)
    out[..., 3] *= ((r >= inner) & (r <= 1)).astype(np.float32)
    return out


def _flip(t: Array, e: dict[str, Any]) -> Array:
    return t[:, ::-1].copy() if _num(e, "axis") == 0 else t[::-1].copy()


def _rotate(t: Array, e: dict[str, Any]) -> Array:
    deg = _num(e, "deg")
    h, w = t.shape[:2]
    rad = np.deg2rad(deg)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    cx, cy = (w - 1) / 2, (h - 1) / 2
    c, s = np.cos(rad), np.sin(rad)
    xs = c * (xx - cx) + s * (yy - cy) + cx
    ys = -s * (xx - cx) + c * (yy - cy) + cy
    return _resample(t, ys, xs)


def _scale(t: Array, e: dict[str, Any]) -> Array:
    f = _num(e, "factor")
    h, w = t.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    cx, cy = (w - 1) / 2, (h - 1) / 2
    return _resample(t, (yy - cy) / f + cy, (xx - cx) / f + cx)


OPS: dict[str, Callable[[Array, dict[str, Any]], Array]] = {
    "thicker": _thicker, "thinner": _thinner, "soften": _soften, "harden": _harden, "contrast": _contrast,
    "levels": _levels, "warp": _warp, "erode": _erode, "crop": _crop, "tileable": _tileable, "polar": _polar,
    "flip": _flip, "rotate": _rotate, "scale": _scale,
}


def edit_texture(img: Image.Image, edits: list[dict[str, Any]]) -> Image.Image:
    """Applies the edits in order to an engine texture."""
    if not edits:
        raise FxPipeError("no edits given")
    if len(edits) > 12:
        raise FxPipeError("at most 12 edits at once")
    t = as_array(img)
    for e in edits:
        op = e.get("op") if isinstance(e, dict) else None
        if op not in OPS:
            raise FxPipeError(f'unknown edit "{op}" (use one of {", ".join(OPS)})')
        unknown = set(e) - {"op"} - set(LIMITS[op])
        if unknown:
            raise FxPipeError(f'{op}: unknown field {sorted(unknown)[0]}')
        t = OPS[op](t, e)
    return to_image(t)

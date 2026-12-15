"""Slash arcs: a painted crescent on black becomes a swept billboard (prep_crescent.py) or a straight strip (unwrap_arc.py).

Both fit the arc's circle: least squares (Kasa) on the brightest pixels, which sit on the leading (outer) edge, then
refined on the outer boundary (per angle bin the farthest content pixel).
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

from .common import LUMA, Array, FxPipeError, sm, to_image


def _fit_outer_circle(lum: Array, cx: float, cy: float, R: float) -> tuple[float, float, float]:
    yy0, xx0 = np.nonzero(lum > 0.06)
    for _ in range(4):
        an = np.arctan2(yy0 - cy, xx0 - cx)
        rr0 = np.hypot(yy0 - cy, xx0 - cx)
        bins = ((an + np.pi) / (2 * np.pi) * 180).astype(int) % 180
        px, py = [], []
        for k in range(180):
            sel = np.nonzero((bins == k) & (rr0 < R * 1.4))[0]
            if len(sel) > 20:
                j = sel[np.argmax(rr0[sel])]
                px.append(xx0[j])
                py.append(yy0[j])
        if len(px) < 3:
            raise FxPipeError("no arc found: the picture needs a bright crescent on black")
        pxa, pya = np.array(px, float), np.array(py, float)
        cx, cy, c = np.linalg.lstsq(np.c_[2 * pxa, 2 * pya, np.ones(len(pxa))], pxa ** 2 + pya ** 2, rcond=None)[0]
        R = np.sqrt(c + cx ** 2 + cy ** 2)
    return float(cx), float(cy), float(R)


def _first_fit(lum: Array, edge: float) -> tuple[float, float, float]:
    if not (lum > 0.05).any():
        raise FxPipeError("the picture is empty: no arc on the black background")
    thr = np.quantile(lum[lum > 0.05], edge)
    ys, xs = np.nonzero(lum > thr)
    A = np.c_[2 * xs, 2 * ys, np.ones(len(xs))]
    cx, cy, c = np.linalg.lstsq(A, xs ** 2 + ys ** 2, rcond=None)[0]
    return float(cx), float(cy), float(np.sqrt(c + cx ** 2 + cy ** 2))


@dataclass
class CrescentResult:
    image: Image.Image
    #: arc extent in the shader's polar coordinates: fract(atan(v-0.5, u-0.5)/TAU + 0.5), u right, v down
    info: dict[str, object]


def prep_crescent(im: Image.Image, size: int = 512, vlo: float = 0.42, vhi: float = 1.0) -> CrescentResult:
    """Re-centres the picture on the arc's circle centre in a square texture, so the uber shader's polar sweep (reveal
    by angle around the quad centre) follows the stroke, and reports start angle, span, which end is the head and the
    radius. Same numbers as the lab's prep_crescent.py."""
    rgb = np.asarray(im.convert("RGB"), np.float32) / 255
    lum = gaussian_filter(rgb @ LUMA, 1.0)
    b = 8
    border = np.r_[lum[:b].ravel(), lum[-b:].ravel(), lum[:, :b].ravel(), lum[:, -b:].ravel()]
    black = float(np.median(border))  # dark-grey backgrounds -> subtract the measured black level
    lum = np.clip((lum - black) / max(1 - black, 1e-3), 0, 1)
    cx, cy, R = _first_fit(lum, 0.8)
    yy0, xx0 = np.nonzero(lum > 0.06)
    cx, cy, R = _fit_outer_circle(lum, cx, cy, R)
    # square crop centred on the circle centre, big enough for all content
    rr = np.hypot(yy0 - cy, xx0 - cx)
    half = min(np.quantile(rr, 0.995) * 1.05, R * 1.6)
    N = size
    g = (np.arange(N) + 0.5) / N * 2 - 1
    X = cx + g[None, :] * half
    Y = cy + g[:, None] * half
    L = map_coordinates(lum, [np.broadcast_to(Y, (N, N)), np.broadcast_to(X, (N, N))], order=1, mode="constant")
    alpha = sm(0.04, 0.3, L)
    val = vlo + (vhi - vlo) * np.clip(
        gaussian_filter(np.clip(L / np.maximum(alpha, 1e-3), 0, 1) * (alpha > 0.01), 0.5), 0, 1
    )
    img = to_image(np.dstack([val, val, val, alpha]))
    v_, u_ = np.nonzero(alpha > 0.3)
    if not len(v_):
        raise FxPipeError("no arc found: the picture needs a bright crescent on black")
    pa = (np.arctan2((v_ + 0.5) / N - 0.5, (u_ + 0.5) / N - 0.5) / (2 * np.pi) + 0.5) % 1.0
    hist, _ = np.histogram(pa, bins=360, range=(0, 1))
    idx = np.nonzero(hist > 0.04 * hist.max())[0]
    gaps = np.diff(np.r_[idx, idx[0] + 360])
    i = int(np.argmax(gaps))
    start = idx[(i + 1) % len(idx)] / 360
    span = (360 - gaps[i] + 1) / 360
    # which end is the head: the end with more bright (white edge) mass
    w = (val > 0.9) & (alpha > 0.5)
    pw = pa[w[v_, u_]] if w.any() else pa
    rel = ((pw - start) % 1.0) / max(span, 1e-3)
    head_at_end = bool(np.mean(rel > 0.5) >= 0.5)
    info: dict[str, object] = dict(
        start=round(float(start), 4), span=round(float(span), 4), head_at_end=head_at_end,
        radius_uv=round(float(R / half / 2), 3),
    )
    return CrescentResult(img, info)


def unwrap_arc(
    im: Image.Image,
    size: tuple[int, int] = (1024, 256),
    *,
    flip: bool = False,
    rin: float = 0.45,
    rout: float = 1.06,
    vlo: float = 0.42,
    vhi: float = 1.0,
    edge: float = 0.8,
) -> CrescentResult:
    """Unwraps a crescent into a slash strip (U = tail..head, V = 0 outer edge .. 1 inner), with both ends faded so a
    swept strip never hard-cuts. Same numbers as the lab's unwrap_arc.py."""
    rgb = np.asarray(im.convert("RGB"), np.float32) / 255
    lum = gaussian_filter(rgb @ LUMA, 1.0)
    cx, cy, R = _first_fit(lum, edge)
    cx, cy, R = _fit_outer_circle(lum, cx, cy, R)
    m = lum > 0.06
    yy, xx = np.nonzero(m)
    ang = np.arctan2(yy - cy, xx - cx)
    rr = np.hypot(yy - cy, xx - cx)
    ang = ang[(rr > R * rin) & (rr < R * rout)]
    if not len(ang):
        raise FxPipeError("no arc found: the picture needs a bright crescent on black")
    # the largest empty angular gap; the arc spans the rest (sparse wisps and specks are ignored)
    hist, edges = np.histogram(ang, bins=360, range=(-np.pi, np.pi))
    idx = np.nonzero(hist > 0.04 * hist.max())[0]
    gaps = np.diff(np.r_[idx, idx[0] + 360])
    i = int(np.argmax(gaps))
    a0 = edges[idx[(i + 1) % len(idx)]]
    span = (360 - gaps[i] + 1) / 360 * 2 * np.pi
    W, H = size
    u = np.linspace(0, 1, W)
    v = np.linspace(0, 1, H)
    th = a0 + span * (1 - u if flip else u)
    rad = R * rout - (R * rout - R * rin) * v
    TH, RA = np.meshgrid(th, rad)
    L = map_coordinates(lum, [cy + RA * np.sin(TH), cx + RA * np.cos(TH)], order=1, mode="constant")
    alpha = sm(0.04, 0.3, L)
    val = np.clip(L / np.maximum(alpha, 1e-3), 0, 1) * (alpha > 0.01)
    val = vlo + (vhi - vlo) * np.clip(gaussian_filter(val, 0.5), 0, 1)
    alpha *= sm(0.0, 0.03, u)[None, :] * sm(1.0, 0.97, u)[None, :]
    info: dict[str, object] = dict(
        centre=[round(cx, 1), round(cy, 1)], radius=round(R, 1), start_deg=round(float(np.degrees(a0)), 1),
        span_deg=round(float(np.degrees(span)), 1),
    )
    return CrescentResult(to_image(np.dstack([val, val, val, alpha])), info)

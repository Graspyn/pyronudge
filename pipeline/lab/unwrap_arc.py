"""Unwrap a generated crescent/slash image (on black) into an FX Forge slash strip (U = tail..head, V = 0 outer edge
.. 1 inner), so the arc machinery (sweep-in, taper, face-camera arcs) can use painted art.
Circle fit: least squares (Kasa) on the brightest pixels, which sit on the leading (outer) edge.
Usage: python unwrap_arc.py in.jpg out.png [--size 1024x256] [--flip] [--rin 0.45] [--rout 1.06] [--vlo 0.42 --vhi 1.0]"""
import argparse, numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates, gaussian_filter, label

def sm(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)

ap = argparse.ArgumentParser(); ap.add_argument("inp"); ap.add_argument("out")
ap.add_argument("--size", default="1024x256"); ap.add_argument("--flip", action="store_true")
ap.add_argument("--rin", type=float, default=0.45); ap.add_argument("--rout", type=float, default=1.06)
ap.add_argument("--vlo", type=float, default=0.42); ap.add_argument("--vhi", type=float, default=1.0)
ap.add_argument("--edge", type=float, default=0.8, help="luminance percentile-ish threshold for the edge fit (0..1)")
a = ap.parse_args()
rgb = np.asarray(Image.open(a.inp).convert("RGB"), np.float32) / 255
lum = rgb @ np.array([0.2126, 0.7152, 0.0722])
lum = gaussian_filter(lum, 1.0)
thr = np.quantile(lum[lum > 0.05], a.edge) if (lum > 0.05).any() else 0.8
ys, xs = np.nonzero(lum > thr)
A = np.c_[2 * xs, 2 * ys, np.ones(len(xs))]; b = xs ** 2 + ys ** 2
cx, cy, c = np.linalg.lstsq(A, b, rcond=None)[0]; R = np.sqrt(c + cx ** 2 + cy ** 2)
# refine on the OUTER boundary: per angle bin take the farthest content pixel, refit the circle, repeat
m = lum > 0.06
yy0, xx0 = np.nonzero(m)
for _ in range(4):
    an = np.arctan2(yy0 - cy, xx0 - cx); rr0 = np.hypot(yy0 - cy, xx0 - cx)
    bins = ((an + np.pi) / (2 * np.pi) * 180).astype(int) % 180
    px, py = [], []
    for k in range(180):
        sel = np.nonzero((bins == k) & (rr0 < R * 1.4))[0]
        if len(sel) > 20:
            j = sel[np.argmax(rr0[sel])]; px.append(xx0[j]); py.append(yy0[j])
    px, py = np.array(px, float), np.array(py, float)
    A2 = np.c_[2 * px, 2 * py, np.ones(len(px))]
    cx, cy, c = np.linalg.lstsq(A2, px ** 2 + py ** 2, rcond=None)[0]; R = np.sqrt(c + cx ** 2 + cy ** 2)
# angular extent of the content
yy, xx = np.nonzero(m)
ang = np.arctan2(yy - cy, xx - cx); rr = np.hypot(yy - cy, xx - cx)
keep = (rr > R * a.rin) & (rr < R * a.rout)
ang = ang[keep]
# find the largest empty angular gap; the arc spans the rest
hist, edges = np.histogram(ang, bins=360, range=(-np.pi, np.pi))
occ = hist > 0.04 * hist.max()                     # ignore sparse wisps/specks when finding the extent
idx = np.nonzero(occ)[0]
gaps = np.diff(np.r_[idx, idx[0] + 360]); i = int(np.argmax(gaps))
a0 = edges[idx[(i + 1) % len(idx)]]; span = (360 - gaps[i] + 1) / 360 * 2 * np.pi
W, H = (int(v) for v in a.size.split("x"))
u = np.linspace(0, 1, W); v = np.linspace(0, 1, H)
th = a0 + span * (1 - u if a.flip else u)
rad = R * a.rout - (R * a.rout - R * a.rin) * v
TH, RA = np.meshgrid(th, rad)
X = cx + RA * np.cos(TH); Y = cy + RA * np.sin(TH)
L = map_coordinates(lum, [Y, X], order=1, mode="constant")
alpha = sm(0.04, 0.3, L)
val = np.clip(L / np.maximum(alpha, 1e-3), 0, 1) * (alpha > 0.01)
val = a.vlo + (a.vhi - a.vlo) * np.clip(gaussian_filter(val, 0.5), 0, 1)
# soften the strip ends so a scrolled/swept strip never hard-cuts (pro tip: fade both ends)
alpha *= sm(0.0, 0.03, u)[None, :] * sm(1.0, 0.97, u)[None, :]
out = np.dstack([val, val, val, alpha])
Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA").save(a.out)
print(f"circle c=({cx:.0f},{cy:.0f}) R={R:.0f} start={np.degrees(a0):.0f} span={np.degrees(span):.0f} -> {a.out}")

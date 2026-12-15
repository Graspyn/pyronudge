"""Prepare a generated crescent/slash image (on black) as a billboard slash sprite for FX Forge.
Fits the arc's circle (outer boundary), re-centres the image on that circle centre in a square texture so the
uber shader's polar sweep (reveal by angle around the quad centre) follows the stroke, and reports the arc's
start angle and span (in the shader's convention: fract(atan(v-0.5, u-0.5)/TAU + 0.5), u right, v down).
Output encoding: RGB = ramp value (vlo..vhi), A = alpha.
Usage: python prep_crescent.py in.jpg out.png [--size 512] [--vlo 0.42 --vhi 1.0]"""
import argparse, json, numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

def sm(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)

ap = argparse.ArgumentParser(); ap.add_argument("inp"); ap.add_argument("out")
ap.add_argument("--size", type=int, default=512); ap.add_argument("--vlo", type=float, default=0.42); ap.add_argument("--vhi", type=float, default=1.0)
a = ap.parse_args()
rgb = np.asarray(Image.open(a.inp).convert("RGB"), np.float32) / 255
lum = gaussian_filter(rgb @ np.array([0.2126, 0.7152, 0.0722]), 1.0)
b = 8; border = np.r_[lum[:b].ravel(), lum[-b:].ravel(), lum[:, :b].ravel(), lum[:, -b:].ravel()]
black = float(np.median(border))  # dark-grey backgrounds (local Flux) -> subtract the measured black level
lum = np.clip((lum - black) / max(1 - black, 1e-3), 0, 1)
thr = np.quantile(lum[lum > 0.05], 0.8)
ys, xs = np.nonzero(lum > thr)
A = np.c_[2 * xs, 2 * ys, np.ones(len(xs))]
cx, cy, c = np.linalg.lstsq(A, xs ** 2 + ys ** 2, rcond=None)[0]; R = np.sqrt(c + cx ** 2 + cy ** 2)
yy0, xx0 = np.nonzero(lum > 0.06)
for _ in range(4):
    an = np.arctan2(yy0 - cy, xx0 - cx); rr0 = np.hypot(yy0 - cy, xx0 - cx)
    bins = ((an + np.pi) / (2 * np.pi) * 180).astype(int) % 180
    px, py = [], []
    for k in range(180):
        sel = np.nonzero((bins == k) & (rr0 < R * 1.4))[0]
        if len(sel) > 20:
            j = sel[np.argmax(rr0[sel])]; px.append(xx0[j]); py.append(yy0[j])
    px, py = np.array(px, float), np.array(py, float)
    cx, cy, c = np.linalg.lstsq(np.c_[2 * px, 2 * py, np.ones(len(px))], px ** 2 + py ** 2, rcond=None)[0]
    R = np.sqrt(c + cx ** 2 + cy ** 2)
# square crop centred on the circle centre, big enough for all content
rr = np.hypot(yy0 - cy, xx0 - cx); half = min(np.quantile(rr, 0.995) * 1.05, R * 1.6)
N = a.size
g = (np.arange(N) + 0.5) / N * 2 - 1
X = cx + g[None, :] * half; Y = cy + g[:, None] * half
L = map_coordinates(lum, [np.broadcast_to(Y, (N, N)), np.broadcast_to(X, (N, N))], order=1, mode="constant")
alpha = sm(0.04, 0.3, L)
val = a.vlo + (a.vhi - a.vlo) * np.clip(gaussian_filter(np.clip(L / np.maximum(alpha, 1e-3), 0, 1) * (alpha > 0.01), 0.5), 0, 1)
Image.fromarray((np.clip(np.dstack([val, val, val, alpha]), 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA").save(a.out)
# arc extent in shader polar coords
v_, u_ = np.nonzero(alpha > 0.3)
pa = (np.arctan2((v_ + 0.5) / N - 0.5, (u_ + 0.5) / N - 0.5) / (2 * np.pi) + 0.5) % 1.0
hist, _ = np.histogram(pa, bins=360, range=(0, 1)); idx = np.nonzero(hist > 0.04 * hist.max())[0]
gaps = np.diff(np.r_[idx, idx[0] + 360]); i = int(np.argmax(gaps))
start = idx[(i + 1) % len(idx)] / 360; span = (360 - gaps[i] + 1) / 360
# which end is the head: the end with more bright (white edge) mass
w = (val > 0.9) & (alpha > 0.5); pw = pa[w[v_, u_]] if w.any() else pa
rel = ((pw - start) % 1.0) / max(span, 1e-3)
head_at_end = bool(np.mean(rel > 0.5) >= 0.5)
info = dict(start=round(float(start), 4), span=round(float(span), 4), head_at_end=head_at_end, radius_uv=round(float(R / half / 2), 3))
json.dump(info, open(a.out.rsplit(".", 1)[0] + ".json", "w"))
print(a.out, info)

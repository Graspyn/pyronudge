"""Convert a generated image (Gemini via API or agy) into an FX Forge texture.

FX Forge encoding: RGB = ramp value (greyscale, the palette is applied in the shader), A = alpha.
Generated art is requested in GREYSCALE on a flat background:
  --bg black    glowy elements (slashes, impacts, flares, trails, magic circles): alpha and value from luminance
  --bg magenta  opaque elements (smoke, cracks, debris): alpha from the distance to #FF00FF, value from luminance
  --bg auto     guess from the border pixels

Value mapping: luminance 0..1 is remapped to --vlo..--vhi (ramp positions). Palette ramp stops:
  0.00-0.33 smoke shades, 0.42 deep colour, 0.62 saturated, 0.82 light, 1.0 white-hot.
  Typical: slashes/impacts/flares --vlo 0.42 --vhi 1.0 ; smoke --vlo 0.0 --vhi 0.36 ; cracks --vlo 0.0 --vhi 0.6

Usage:
  python to_texture.py in.jpg out.png --bg black --size 1024x256 [--vlo 0.42 --vhi 1.0] [--crop] [--rotate 0]
"""
import argparse, numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter


def sm(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)


ap = argparse.ArgumentParser()
ap.add_argument("inp"); ap.add_argument("out")
ap.add_argument("--bg", default="auto", choices=["auto", "black", "magenta"])
ap.add_argument("--size", default="512x512")
ap.add_argument("--vlo", type=float, default=None); ap.add_argument("--vhi", type=float, default=None)
ap.add_argument("--alpha_lo", type=float, default=0.04, help="black bg: luminance where alpha starts")
ap.add_argument("--alpha_hi", type=float, default=0.30, help="black bg: luminance where alpha is full")
ap.add_argument("--crop", action="store_true", help="crop to the content bounding box (+4%% margin) before resizing")
ap.add_argument("--rotate", type=float, default=0.0)
a = ap.parse_args()

im = Image.open(a.inp).convert("RGB")
if a.rotate:
    im = im.rotate(a.rotate, resample=Image.BICUBIC, expand=True)
rgb = np.asarray(im, np.float32) / 255.0
lum = rgb[..., 0] * 0.2126 + rgb[..., 1] * 0.7152 + rgb[..., 2] * 0.0722

bg = a.bg
# v2: the background is measured from the border (models paint "magenta" as hot pink and "black" as dark grey)
border = np.concatenate([rgb[:8].reshape(-1, 3), rgb[-8:].reshape(-1, 3), rgb[:, :8].reshape(-1, 3), rgb[:, -8:].reshape(-1, 3)])
bgc = np.median(border, 0)
if bg == "auto":
    bg = "magenta" if (bgc[0] > 0.5 and bgc[0] - bgc[1] > 0.3) else "black"

if bg == "black":
    bl = float(bgc @ np.array([0.2126, 0.7152, 0.0722]))           # measured black level (grey backgrounds)
    lum = np.clip((lum - bl) / max(1 - bl, 1e-3), 0, 1)
    alpha = sm(a.alpha_lo, a.alpha_hi, lum)
    # remove the alpha pre-multiplication the black background baked in: value = brightness of the visible part
    val_src = np.clip(lum / np.maximum(alpha, 1e-3), 0, 1) * (alpha > 0.01)
    val_src = np.clip(gaussian_filter(val_src, 0.5), 0, 1)
    vlo = 0.42 if a.vlo is None else a.vlo; vhi = 1.0 if a.vhi is None else a.vhi
else:
    key = bgc                                                  # measured key colour (pink, magenta, ...)
    d = np.linalg.norm(rgb - key, axis=-1) / np.sqrt(3)       # 0 = background colour
    # chroma of the pixel in the key's hue direction: grey art has none, background/spill has a lot
    kc = key - key.mean(); kc /= max(np.linalg.norm(kc), 1e-3)
    chroma = np.clip(((rgb - rgb.mean(-1, keepdims=True)) @ kc) / max(np.linalg.norm(key - key.mean()), 1e-3), 0, 1)
    alpha = (1 - sm(0.35, 0.75, chroma)) * sm(0.04, 0.16, d)
    # despill: replace magenta tint with grey of the same luminance
    val_src = lum.copy()
    vlo = 0.0 if a.vlo is None else a.vlo; vhi = 0.36 if a.vhi is None else a.vhi
    lo, hi = np.percentile(val_src[alpha > 0.5], [1, 99]) if (alpha > 0.5).any() else (0, 1)
    val_src = np.clip((val_src - lo) / max(hi - lo, 1e-3), 0, 1)

val = vlo + (vhi - vlo) * val_src
out = np.dstack([val, val, val, alpha])

if a.crop:
    ys, xs = np.where(alpha > 0.05)
    if len(ys):
        h, w = alpha.shape; mg = int(0.04 * max(h, w))
        out = out[max(0, ys.min() - mg):min(h, ys.max() + mg), max(0, xs.min() - mg):min(w, xs.max() + mg)]

W, H = (int(v) for v in a.size.lower().split("x"))
img = Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA").resize((W, H), Image.LANCZOS)
img.save(a.out)
print(f"wrote {a.out} {W}x{H} bg={bg} value {vlo:.2f}..{vhi:.2f}")

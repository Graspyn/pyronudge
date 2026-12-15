"""Raw generated picture -> engine texture (port of the lab's to_texture.py and the per-kind settings of paint_pipeline.py).

Engine encoding: RGB = ramp value (greyscale, the palette is applied in the shader), A = alpha. Pictures are asked for in
greyscale on a flat background:
  black    glowy elements (slashes, impacts, flares, trails, magic circles): alpha and value from luminance
  magenta  opaque elements (smoke, cracks, debris): alpha from the distance to the key colour, value from luminance
  auto     guessed from the border pixels

Value mapping: the picture's 0..1 is remapped to vlo..vhi (ramp positions). Ramp stops: 0.00-0.33 smoke shades,
0.42 deep colour, 0.62 saturated, 0.82 light, 1.0 white-hot.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal, Optional

import numpy as np
from PIL import Image
from scipy.ndimage import binary_fill_holes, gaussian_filter

from .common import LUMA, Array, FxPipeError, sm, to_image

Background = Literal["auto", "black", "magenta"]
TextureKind = Literal["glow", "strip", "smoke", "opaque", "decal", "crescent"]


@dataclass(frozen=True)
class KindSettings:
    """What a texture kind is painted on and how it is converted when nothing else is asked."""

    bg: Background
    size: tuple[int, int]
    vlo: float
    vhi: float
    crop: bool = False
    #: fal image size asked for when generating this kind
    image_size: str = "square_hd"


#: Defaults per kind. The value ranges are the README's typical ones (slash / glow 0.42..1, toon smoke 0..0.36,
#: ground crack 0..0.6).
KINDS: dict[str, KindSettings] = {
    "glow": KindSettings("black", (512, 512), 0.42, 1.0),
    "strip": KindSettings("black", (1024, 256), 0.42, 1.0, crop=True, image_size="landscape_16_9"),
    "smoke": KindSettings("magenta", (512, 512), 0.0, 0.36),
    "opaque": KindSettings("magenta", (512, 512), 0.0, 0.6),
    "decal": KindSettings("magenta", (1024, 1024), 0.0, 0.6),
    "crescent": KindSettings("black", (512, 512), 0.42, 1.0),
}


@dataclass
class TextureResult:
    image: Image.Image
    bg: str
    vlo: float
    vhi: float
    info: dict[str, object] = field(default_factory=dict)


def border_colour(rgb: Array, b: int = 8) -> Array:
    """Median colour of the outer b pixels: models paint "black" as dark grey and "magenta" as hot pink."""
    border = np.concatenate(
        [rgb[:b].reshape(-1, 3), rgb[-b:].reshape(-1, 3), rgb[:, :b].reshape(-1, 3), rgb[:, -b:].reshape(-1, 3)]
    )
    return np.median(border, 0)


def guess_bg(bgc: Array) -> Literal["black", "magenta"]:
    return "magenta" if (bgc[0] > 0.5 and bgc[0] - bgc[1] > 0.3) else "black"


def to_texture(
    im: Image.Image,
    *,
    bg: Background = "auto",
    size: tuple[int, int] = (512, 512),
    vlo: Optional[float] = None,
    vhi: Optional[float] = None,
    alpha_lo: float = 0.04,
    alpha_hi: float = 0.30,
    crop: bool = False,
    rotate: float = 0.0,
) -> TextureResult:
    """Converts one picture. Same numbers as the lab's to_texture.py."""
    im = im.convert("RGB")
    if rotate:
        im = im.rotate(rotate, resample=Image.BICUBIC, expand=True)
    rgb = np.asarray(im, np.float32) / 255.0
    lum = rgb[..., 0] * 0.2126 + rgb[..., 1] * 0.7152 + rgb[..., 2] * 0.0722

    bgc = border_colour(rgb)
    mode = guess_bg(bgc) if bg == "auto" else bg

    if mode == "black":
        bl = float(bgc @ LUMA)  # measured black level (grey backgrounds)
        lum = np.clip((lum - bl) / max(1 - bl, 1e-3), 0, 1)
        alpha = sm(alpha_lo, alpha_hi, lum)
        # remove the alpha pre-multiplication the black background baked in: value = brightness of the visible part
        val_src = np.clip(lum / np.maximum(alpha, 1e-3), 0, 1) * (alpha > 0.01)
        val_src = np.clip(gaussian_filter(val_src, 0.5), 0, 1)
        lo_v = 0.42 if vlo is None else vlo
        hi_v = 1.0 if vhi is None else vhi
    elif mode == "magenta":
        key = bgc  # measured key colour (pink, magenta, ...)
        d = np.linalg.norm(rgb - key, axis=-1) / np.sqrt(3)  # 0 = background colour
        # chroma of the pixel in the key's hue direction: grey art has none, background and spill have a lot
        kc = key - key.mean()
        kc /= max(np.linalg.norm(kc), 1e-3)
        chroma = np.clip(((rgb - rgb.mean(-1, keepdims=True)) @ kc) / max(np.linalg.norm(key - key.mean()), 1e-3), 0, 1)
        alpha = (1 - sm(0.35, 0.75, chroma)) * sm(0.04, 0.16, d)
        val_src = lum.copy()
        lo_v = 0.0 if vlo is None else vlo
        hi_v = 0.36 if vhi is None else vhi
        lo, hi = np.percentile(val_src[alpha > 0.5], [1, 99]) if (alpha > 0.5).any() else (0, 1)
        val_src = np.clip((val_src - lo) / max(hi - lo, 1e-3), 0, 1)
    else:
        raise FxPipeError(f'bg must be auto, black or magenta, not "{bg}"')

    val = lo_v + (hi_v - lo_v) * val_src
    out = np.dstack([val, val, val, alpha])

    if crop:
        ys, xs = np.where(alpha > 0.05)
        if len(ys):
            h, w = alpha.shape
            mg = int(0.04 * max(h, w))
            out = out[max(0, ys.min() - mg):min(h, ys.max() + mg), max(0, xs.min() - mg):min(w, xs.max() + mg)]

    W, H = size
    img = to_image(out).resize((W, H), Image.LANCZOS)
    coverage = float((np.asarray(img)[..., 3] > 12).mean())
    return TextureResult(img, mode, float(lo_v), float(hi_v), {"coverage": round(coverage, 4)})


def check_texture(im: Image.Image, kind: str) -> dict[str, object]:
    """Whether a generated picture really is a texture of its kind: one element in greys on a flat background of the
    kind's colour, clear of the edges. Answers the issues found (prompts.TEX_FIXES names) and the measured numbers, so
    the caller can ask once more with the fix sentences. Measured on the raw picture, before keying and cropping."""
    s = KINDS[kind]
    rgb = np.asarray(im.convert("RGB"), np.float32) / 255.0
    h, w = rgb.shape[:2]
    b = max(4, int(0.015 * min(h, w)))
    sides = {"top": rgb[:b], "bottom": rgb[-b:], "left": rgb[:, :b], "right": rgb[:, -b:]}
    meds = np.array([np.median(v.reshape(-1, 3), 0) for v in sides.values()])
    bgc = np.median(meds, 0)
    issues: list[str] = []
    # the background: the kind's colour (models paint black as dark grey: that is fine), the same on all four sides
    wrong = float(bgc @ LUMA) > 0.22 if s.bg == "black" else guess_bg(bgc) != "magenta"
    uneven = float(np.max(np.linalg.norm(meds - bgc, axis=-1))) / np.sqrt(3)
    if wrong or uneven > 0.12:
        issues.append("background")
    dist = np.linalg.norm(rgb - bgc, axis=-1) / np.sqrt(3)
    content = dist > 0.2
    # the element must stay clear of the edges; a strip may run out at its ends, a decal may fill the square
    if kind != "decal":
        names = ("top", "bottom") if kind == "strip" else tuple(sides)
        band = {"top": content[:b], "bottom": content[-b:], "left": content[:, :b], "right": content[:, -b:]}
        touch = max(float(band[n].mean()) for n in names)
    else:
        touch = 0.0
    if touch > 0.04 and "background" not in issues:
        issues.append("edge")
    share = float(content.mean())
    sat = rgb.max(-1) - rgb.min(-1)
    colour = float(sat[content].mean()) if content.any() else 0.0
    if colour > 0.18:
        issues.append("colour")
    if share < 0.01:
        issues.append("empty")
    elif share > 0.6 and kind not in ("decal", "strip"):
        issues.append("full")
    return {
        "issues": issues,
        "measured": {"background": [round(float(v), 3) for v in bgc], "uneven": round(float(uneven), 3), "touch": round(touch, 3),
                     "share": round(share, 3), "colour": round(colour, 3)},
    }


def fill_solid(img: Image.Image) -> Image.Image:
    """Fills enclosed see-through holes (grey cores on black come out half transparent). paint_pipeline's "solid"."""
    a = np.asarray(img.convert("RGBA"), np.float32) / 255
    al = a[..., 3]
    hole = gaussian_filter((binary_fill_holes(al > 0.5) & (al < 0.98)).astype(np.float32), 1.0)
    a = a.copy()
    a[..., 3] = np.maximum(al, hole)
    return to_image(a)


def frame_motif(img: Image.Image, side_px: int = 512) -> Image.Image:
    """A new motif with no texture to match: crop to its content and centre it in a square with a 6% margin."""
    bb = img.split()[3].point(lambda x: 255 if x > 12 else 0).getbbox()
    if not bb:
        return img
    c = img.crop(bb)
    side = int(max(c.size) * 1.12)
    sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    sq.paste(c, ((side - c.width) // 2, (side - c.height) // 2))
    return sq.resize((side_px, side_px), Image.LANCZOS)


def has_content(img: Image.Image, min_share: float = 0.002) -> bool:
    """False when (almost) nothing survived the keying: the picture had no element on its background."""
    return bool((np.asarray(img.convert("RGBA"))[..., 3] > 12).mean() >= min_share)

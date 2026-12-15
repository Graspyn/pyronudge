"""Previews: a texture or flipbook coloured with a palette ramp on a plate, the animated WebP of a flipbook, and the
raw-next-to-result sheets used to judge a batch."""
from __future__ import annotations

from typing import Sequence

import numpy as np
from PIL import Image, ImageDraw

from .common import Array

#: The fire ramp the lab previews use: ramp position -> colour.
FIRE_RAMP: list[tuple[float, tuple[float, float, float]]] = [
    (0.0, (0.10, 0.08, 0.09)), (0.33, (0.38, 0.33, 0.33)), (0.42, (0.55, 0.12, 0.05)), (0.62, (0.95, 0.40, 0.08)),
    (0.82, (1.0, 0.80, 0.30)), (1.0, (1.0, 1.0, 0.92)),
]
DARK_PLATE = (0.16, 0.2, 0.26)
BRIGHT_PLATE = (0.80, 0.78, 0.70)


def colourize(value: Array, alpha: Array, plate: tuple[float, float, float] = DARK_PLATE) -> Array:
    """Ramp value + alpha -> RGB on a plate."""
    pos = np.array([p for p, _ in FIRE_RAMP], np.float32)
    col = np.array([c for _, c in FIRE_RAMP], np.float32)
    rgb = np.stack([np.interp(value, pos, col[:, k]) for k in range(3)], -1)
    a = alpha[..., None]
    return rgb * a + np.array(plate, np.float32) * (1 - a)


def _rgb(arr: Array) -> Image.Image:
    return Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8))


def flipbook_strip(cells: Sequence[Array], n: int = 16) -> Image.Image:
    """n cells spread over the animation, two rows, fire palette on a dark plate (the lab's _preview.png)."""
    N = len(cells)
    pv = [colourize(cells[i][..., 0], cells[i][..., 1]) for i in np.linspace(0, N - 1, n).astype(int)]
    half = n // 2
    return _rgb(np.concatenate([np.concatenate(pv[r * half:(r + 1) * half], 1) for r in range(2)], 0))


def flipbook_webp(cells: Sequence[Array], size: int = 160, frames: int = 32, ms: int = 33) -> list[Image.Image]:
    """Frames for a small looping animated WebP (fire palette, dark plate)."""
    N = len(cells)
    out = []
    for i in np.linspace(0, N - 1, frames).astype(int):
        out.append(_rgb(colourize(cells[i][..., 0], cells[i][..., 1])).resize((size, size), Image.LANCZOS))
    return out


def save_webp(frames: list[Image.Image], path: str, ms: int = 33) -> None:
    frames[0].save(path, "WEBP", save_all=True, append_images=frames[1:], duration=ms, loop=0, quality=80, method=4)


def texture_on_plates(tex: Image.Image, size: int = 256) -> Image.Image:
    """The texture coloured with the fire ramp, on a dark and on a bright plate, side by side."""
    t = tex.convert("RGBA")
    t.thumbnail((size, size), Image.LANCZOS)
    a = np.asarray(t, np.float32) / 255
    tiles = []
    for plate in (DARK_PLATE, BRIGHT_PLATE):
        canvas = np.ones((size, size, 3), np.float32) * np.array(plate, np.float32)
        y0, x0 = (size - a.shape[0]) // 2, (size - a.shape[1]) // 2
        canvas[y0:y0 + a.shape[0], x0:x0 + a.shape[1]] = colourize(a[..., 0], a[..., 3], plate)
        tiles.append(canvas)
    return _rgb(np.concatenate(tiles, 1))


def compare_sheet(rows: Sequence[tuple[str, Image.Image, Image.Image]], size: int = 256) -> Image.Image:
    """One row per texture: raw picture | result on a dark plate | result on a bright plate, with a caption."""
    W = size * 3
    sheet = Image.new("RGB", (W, (size + 20) * len(rows)), (28, 28, 40))
    d = ImageDraw.Draw(sheet)
    for r, (caption, raw, tex) in enumerate(rows):
        y = r * (size + 20)
        rr = raw.convert("RGB")
        rr.thumbnail((size, size), Image.LANCZOS)
        sheet.paste(rr, ((size - rr.width) // 2, y + (size - rr.height) // 2))
        sheet.paste(texture_on_plates(tex, size), (size, y))
        d.text((4, y + size + 4), caption, fill=(220, 220, 220))
    return sheet

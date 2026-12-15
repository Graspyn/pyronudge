"""Shared helpers: smoothstep, luminance, loading and saving the engine texture encoding (RGB = ramp value, A = alpha)."""
from __future__ import annotations

from pathlib import Path
from typing import Union

import numpy as np
from numpy.typing import NDArray
from PIL import Image

Array = NDArray[np.float32]
PathLike = Union[str, Path]

#: Rec. 709 luminance weights, as in the lab scripts.
LUMA = np.array([0.2126, 0.7152, 0.0722])


class FxPipeError(Exception):
    """A picture the pipeline cannot work with (no content, no grid, unknown kind). The message is for people."""


def sm(e0: float, e1: float, v: NDArray) -> NDArray:
    """Smoothstep from e0 to e1 (e1 may be smaller than e0 for a falling edge)."""
    t = np.clip((v - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def load_rgb(path: PathLike) -> Image.Image:
    try:
        return Image.open(path).convert("RGB")
    except (OSError, ValueError) as e:
        raise FxPipeError(f"{Path(path).name} could not be read as a picture") from e


def load_rgba(path: PathLike) -> Array:
    """An RGBA picture as floats 0..1."""
    return np.asarray(Image.open(path).convert("RGBA"), np.float32) / 255


def as_array(img: Image.Image) -> Array:
    """An RGBA picture as floats 0..1."""
    return np.asarray(img.convert("RGBA"), np.float32) / 255


def to_image(rgba: NDArray) -> Image.Image:
    """Floats 0..1 (H x W x 4) to an 8-bit RGBA picture, rounded like the lab scripts."""
    return Image.fromarray((np.clip(rgba, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")


def parse_size(size: str) -> tuple[int, int]:
    """"1024x256" -> (1024, 256)."""
    try:
        w, h = (int(v) for v in size.lower().split("x"))
    except ValueError as e:
        raise FxPipeError(f'size must look like 512x512, not "{size}"') from e
    if not (8 <= w <= 4096 and 8 <= h <= 4096):
        raise FxPipeError("size must be between 8 and 4096 pixels per side")
    return w, h


def parse_grid(grid: str) -> tuple[int, int]:
    """"4x5" -> (4, 5): columns, rows."""
    try:
        c, r = (int(v) for v in grid.lower().split("x"))
    except ValueError as e:
        raise FxPipeError(f'grid must look like 4x4, not "{grid}"') from e
    if not (1 <= c <= 16 and 1 <= r <= 16):
        raise FxPipeError("grid must have 1 to 16 columns and rows")
    return c, r

"""Flipbook cases the lab script got wrong."""
from __future__ import annotations

from PIL import Image, ImageDraw

from fxpipe.flipbook import FlipbookOptions, make_flipbook


def framed_grid(cols: int, rows: int, size: int = 1024, margin: int = 90) -> Image.Image:
    """A grid drawn as a framed box with faint lines and a wide empty margin, the way an image model often draws it.
    The frames grow, then shrink, with a stray spark in some cells."""
    im = Image.new("RGB", (size, size), (0, 0, 0))
    d = ImageDraw.Draw(im)
    cw, ch = (size - 2 * margin) / cols, (size - 2 * margin) / rows
    for c in range(cols + 1):
        x = round(margin + c * cw)
        d.line([(x, margin), (x, size - margin)], fill=(40, 40, 40), width=2)
    for r in range(rows + 1):
        y = round(margin + r * ch)
        d.line([(margin, y), (size - margin, y)], fill=(40, 40, 40), width=2)
    n = cols * rows
    for i in range(n):
        r, c = divmod(i, cols)
        cx, cy = margin + (c + 0.5) * cw, margin + (r + 0.5) * ch
        rad = cw * 0.38 * (0.3 + 0.7 * (1 - abs(i - n / 3) / n))
        g = int(255 * (1 - 0.6 * i / n))
        d.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], fill=(g, g, g))
        if i % 3 == 0:
            d.ellipse([cx + cw * 0.3, cy - ch * 0.35, cx + cw * 0.34, cy - ch * 0.31], fill=(200, 200, 200))
    return im


def test_grid_inside_a_framed_box_with_margin() -> None:
    r = make_flipbook(framed_grid(4, 4), FlipbookOptions(kind="magic"))
    assert r.meta["grid_found"].startswith("4x4")
    assert r.meta["frames_drawn"] == 16


def test_uneven_layout_from_lines() -> None:
    r = make_flipbook(framed_grid(5, 3), FlipbookOptions(kind="magic"))
    assert r.meta["grid_found"].startswith("5x3")


def test_real_sheet_in_a_framed_box() -> None:
    """A real 4 x 4 sheet from the sheet model: faint grid lines in a box with a wide margin (the lab found 2 x 2)."""
    from pathlib import Path

    raw = Image.open(Path(__file__).parent / "fixtures" / "raw" / "sheet_framed.jpg")
    r = make_flipbook(raw, FlipbookOptions(kind="burst"))
    assert r.meta["grid_found"] in ("4x4 (lines)", "4x3 (lines)")
    assert r.meta["frames_drawn"] >= 12

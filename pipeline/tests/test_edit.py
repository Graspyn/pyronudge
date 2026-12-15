"""Free local texture edits (edit_texture): each edit does what its name says, the same seed gives the same picture."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from fxpipe.common import FxPipeError, as_array
from fxpipe.edit import LIMITS, OPS, edit_texture

HERE = Path(__file__).parent


def blob(w: int = 128, h: int = 128) -> Image.Image:
    """A soft round shape, off centre, values brighter in the middle."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    r = np.hypot(xx - w * 0.45, yy - h * 0.5) / (min(w, h) * 0.25)
    a = np.clip(1.2 - r, 0, 1)
    v = np.clip(1 - r * 0.6, 0, 1)
    return Image.fromarray((np.stack([v, v, v, a], -1) * 255).astype(np.uint8), "RGBA")


def alpha(img: Image.Image) -> np.ndarray:
    return as_array(img)[..., 3]


def test_every_op_runs_and_keeps_the_encoding() -> None:
    assert set(OPS) == set(LIMITS)
    for op in OPS:
        out = edit_texture(blob(), [{"op": op}])
        t = as_array(out)
        assert out.mode == "RGBA"
        assert np.allclose(t[..., 0], t[..., 1]) and np.allclose(t[..., 1], t[..., 2]), op
        assert out.size == ((128, 128) if op != "polar" else (128, 128)), op


def test_thicker_thinner_soften_erode() -> None:
    a0 = alpha(blob()).sum()
    assert alpha(edit_texture(blob(), [{"op": "thicker", "px": 4}])).sum() > a0 * 1.1
    assert alpha(edit_texture(blob(), [{"op": "thinner", "px": 4}])).sum() < a0 * 0.9
    assert abs(alpha(edit_texture(blob(), [{"op": "soften", "px": 4}])).sum() - a0) < a0 * 0.05
    assert alpha(edit_texture(blob(), [{"op": "erode", "amount": 0.5}])).sum() < a0 * 0.8
    assert np.array_equal(alpha(edit_texture(blob(), [{"op": "erode", "amount": 0}])), alpha(blob()))


def test_seeds_repeat() -> None:
    a = as_array(edit_texture(blob(), [{"op": "warp", "amount": 8, "seed": 3}]))
    b = as_array(edit_texture(blob(), [{"op": "warp", "amount": 8, "seed": 3}]))
    c = as_array(edit_texture(blob(), [{"op": "warp", "amount": 8, "seed": 4}]))
    assert np.array_equal(a, b) and not np.array_equal(a, c)


def test_crop_fills_and_flip_mirrors() -> None:
    small = edit_texture(blob(), [{"op": "scale", "factor": 0.5}])
    filled = edit_texture(small, [{"op": "crop", "margin": 0.05}])
    assert (alpha(filled) > 0.1).sum() > (alpha(small) > 0.1).sum() * 2
    flipped = as_array(edit_texture(blob(), [{"op": "flip", "axis": "x"}]))
    assert np.allclose(flipped, as_array(blob())[:, ::-1], atol=1 / 255)


def test_tileable_edges_meet() -> None:
    t = as_array(edit_texture(blob(), [{"op": "tileable"}]))[..., 3]
    before = abs(alpha(blob())[:, 0] - alpha(blob())[:, -1]).mean() + abs(alpha(blob())[0] - alpha(blob())[-1]).mean()
    after = abs(t[:, 0] - t[:, -1]).mean() + abs(t[0] - t[-1]).mean()
    assert after <= before + 0.02 and abs(t[:, 0] - t[:, -1]).max() < 0.15


def test_polar_makes_a_ring() -> None:
    strip = Image.new("RGBA", (256, 64), (255, 255, 255, 255))
    ring = alpha(edit_texture(strip, [{"op": "polar", "inner": 0.5}]))
    s = ring.shape[0]
    assert ring.shape == (256, 256)
    assert ring[s // 2, s // 2] == 0 and ring[s // 2, int(s * 0.87)] > 0.9 and ring[0, 0] == 0


@pytest.mark.parametrize("edits,msg", [
    ([], "no edits"),
    ([{"op": "melt"}], "unknown edit"),
    ([{"op": "thinner", "px": 99}], "between"),
    ([{"op": "thinner", "size": 2}], "unknown field"),
    ([{"op": "levels", "vlo": 0.8, "vhi": 0.2}], "below"),
    ([{"op": "soften"}] * 13, "at most 12"),
])
def test_refused(edits: list, msg: str) -> None:
    with pytest.raises(FxPipeError, match=msg):
        edit_texture(blob(), edits)


def test_cli(tmp_path: Path) -> None:
    src = tmp_path / "in.png"
    blob().save(src)
    out = tmp_path / "out.png"
    r = subprocess.run([sys.executable, "-m", "fxpipe", "edit", str(src), str(out), "--edits", '[{"op": "thinner", "px": 2}]'],
                       cwd=HERE.parent, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout)["edits"] == 1 and Image.open(out).size == (128, 128)
    r = subprocess.run([sys.executable, "-m", "fxpipe", "edit", str(src), str(out), "--edits", '[{"op": "thinner", "px": 32}, {"op": "thinner", "px": 32}]'],
                       cwd=HERE.parent, capture_output=True, text=True)
    assert r.returncode == 2 and "nothing is left" in r.stderr

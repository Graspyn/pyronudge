"""Cel flipbooks (celfb.py, spec 93b) and the cel style of the simulated sheets: small cells, so the tests stay quick."""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from fxpipe import celfb, library, sim3d
from fxpipe.cli import main
from fxpipe.common import FxPipeError

ROOT = Path(__file__).resolve().parents[2]


def share_on_tones(a: np.ndarray, n: int = 4) -> float:
    """The share of the opaque pixels within 12 values of the sheet's n most common values."""
    v = a[..., 0][a[..., 3] > 250].astype(int)
    vals, cnt = np.unique(v, return_counts=True)
    top = vals[np.argsort(-cnt)[:n]]
    return float((np.abs(v[:, None] - top[None, :]).min(1) <= 12).mean())


def cells(a: np.ndarray, cols: int, cell: int) -> list[np.ndarray]:
    return [a[(i // cols) * cell:(i // cols + 1) * cell, (i % cols) * cell:(i % cols + 1) * cell] for i in range(cols * cols)]


@pytest.mark.parametrize("kind", sorted(celfb.KINDS))
def test_every_kind_draws_hard_tones_inside_its_cells(kind: str) -> None:
    im = celfb.make(kind, seed=1, cell=48, cols=3)
    a = np.asarray(im)
    assert im.size == (144, 144) and im.mode == "RGBA"
    assert (a[..., 0] == a[..., 1]).all() and (a[..., 1] == a[..., 2]).all()  # grey value, the palette colours it
    drawn = [c for c in cells(a, 3, 48) if (c[..., 3] > 200).any()]
    assert len(drawn) >= 5  # most frames show something
    for c in cells(a, 3, 48):
        border = np.concatenate([c[:2].ravel(), c[-2:].ravel(), c[:, :2].ravel(), c[:, -2:].ravel()])
        assert border.reshape(-1, 4)[:, 3].max() == 0  # nothing touches the cell's border (no mip bleed between cells)
    assert share_on_tones(a) > 0.65  # a few hard tones (blended only along the lines between them), not a gradient


def test_frames_change_and_seeds_differ() -> None:
    a = np.asarray(celfb.make("fire_burst", seed=1, cell=48, cols=3), np.int16)
    b = np.asarray(celfb.make("fire_burst", seed=2, cell=48, cols=3), np.int16)
    assert np.array_equal(a, np.asarray(celfb.make("fire_burst", seed=1, cell=48, cols=3), np.int16))
    assert np.abs(a - b).mean() > 1
    c = cells(a, 3, 48)
    assert np.abs(c[1] - c[4]).mean() > 1  # it moves


def test_unknown_kind_and_bad_sizes_are_refused() -> None:
    with pytest.raises(FxPipeError, match="unknown cel flipbook"):
        celfb.make("lava_lamp")
    with pytest.raises(FxPipeError, match="cell must be"):
        celfb.make("fire_burst", cell=16)


def test_cli_writes_a_sheet(tmp_path: Path) -> None:
    out = tmp_path / "f.png"
    assert main(["celfb", "--kind", "wind_swirl", "--cell", "40", "--cols", "2", "--out", str(out)]) == 0
    assert out.exists()


def test_sim_cel_style_has_few_values() -> None:
    r = sim3d.simulate("smoke_puff", 1, "cel", grid=32, frames=16, cell=64, params={"steps": 36, "emit_steps": 3})
    a = np.asarray(r.sheet)
    assert (a[..., 3] > 250).any()
    assert share_on_tones(a) > 0.85


def test_the_bundled_cel_sheets_and_silhouette_exist() -> None:
    names = [k for k in celfb.KINDS] + ["smoke_puff"]
    for k in names:
        assert (ROOT / "engine/tex" / f"lib_cel_{k}.png").exists(), k
    assert (ROOT / "engine/tex/lib_creature_silhouette.png").exists()
    v, a = library.RECIPES["creature_silhouette"](np.random.default_rng(1), {"size": 64})
    assert a.max() > 0.9 and a[-1].max() < 0.1  # fades out at the bottom

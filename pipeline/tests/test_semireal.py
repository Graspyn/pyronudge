"""The semi-real look's pipeline (spec 92b): six-way light sheets, looping and top-view simulations, the fine detail
pass and the packed ground decals. Small grids, so the tests stay quick."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from fxpipe import decals, library, sim3d

ROOT = Path(__file__).resolve().parents[2]
QUICK = {"steps": 36, "emit_steps": 3}


def quick(kind: str, upres: int = 1, **params: float) -> sim3d.SimResult:
    return sim3d.simulate(kind, 1, "realistic", grid=32, frames=16, cell=64, params={**QUICK, **params}, upres=upres)


def cells(img: Image.Image, n: int = 16) -> list[np.ndarray]:
    a = np.asarray(img, np.float32) / 255
    c = a.shape[0] // 8
    return [a[(i // 8) * c:(i // 8 + 1) * c, (i % 8) * c:(i % 8 + 1) * c] for i in range(n)]


def test_six_way_sheets_light_the_side_that_faces_the_light() -> None:
    r = quick("smoke_puff", density=12.0)
    assert r.six_a is not None and r.six_b is not None
    assert r.six_a.size == r.six_b.size == (8 * 32, 8 * 32)  # half the cell, like the other companions
    a = np.asarray(r.six_a, np.float32) / 255
    b = np.asarray(r.six_b, np.float32) / 255
    covered = b[..., 3] > 0.6
    # thick smoke: lit from the camera's side it is bright, lit from behind only its thin edges show the light
    assert a[..., 2][covered].mean() > b[..., 2][covered].mean() + 0.1
    assert a[..., 3].max() == 0  # smoke does not glow by itself


def test_fire_glows_from_the_sheet() -> None:
    r = quick("fire_burst", steps=40)
    em = np.asarray(r.six_a, np.float32)[..., 3] / 255
    assert em.max() > 0.5


def test_loops_end_where_they_start() -> None:
    r = sim3d.simulate("smoke_column", 1, "realistic", grid=32, frames=16, cell=64, params={"steps": 60})
    assert r.info["loop"]
    f = [c[..., 3] for c in cells(r.sheet)]
    wrap = np.abs(f[-1] - f[0]).mean()
    half = np.abs(f[8] - f[0]).mean()
    assert wrap < half


def test_dust_ring_is_seen_from_above() -> None:
    r = quick("dust_ring", ring=0.25)
    assert r.info["view"] == "top"
    c = cells(r.sheet)[3][..., 3]
    n = c.shape[0]
    centre = c[n // 2 - 2:n // 2 + 2, n // 2 - 2:n // 2 + 2].mean()
    assert c.max() > 0.5 and centre < c.max() * 0.8  # a ring, open in the middle


def test_spray_and_plasma_draw() -> None:
    for kind in ("ichor_burst", "plasma"):
        a = np.asarray(sim3d.simulate(kind, 1, "realistic", grid=32, frames=16, cell=64, params={"steps": 40}).sheet)
        assert a[..., 3].max() > 150, kind


def test_upres_renders_finer_and_detail_changes_the_picture() -> None:
    plain = quick("smoke_puff")
    fine = quick("smoke_puff", upres=2, detail=1.0)
    assert fine.info["upres"] == 2 and plain.info["upres"] == 1
    assert not (np.asarray(plain.sheet) == np.asarray(fine.sheet)).all()


def test_new_parameters_keep_the_older_kinds_as_they_were() -> None:
    p = sim3d.resolve_params("explosion")
    assert p["soot"] == 0.9 and p["ring"] == 0 and p["loop"] == 0 and p["detail"] == 0


@pytest.mark.parametrize("kind", sorted(decals.KINDS))
def test_every_decal_is_packed(kind: str) -> None:
    im = decals.make(kind, 1, 256)
    a = np.asarray(im, np.float32) / 255
    assert im.mode == "RGBA" and im.size == (256, 256)
    assert a[..., 3].max() > 0.9 and a[..., 3][0, 0] < 0.1  # covered in the middle, open at the corner
    glows = a[..., 1][a[..., 3] > 0.5].min() < 0.2
    assert glows == (kind != "blood_pool")


def test_library_decal_and_six_way_entries(tmp_path: Path) -> None:
    m = tmp_path / "library.json"
    m.write_text(json.dumps({"format": "fx-library", "version": 1, "entries": [
        {"name": "lib_lit_x", "kind": "flipbook", "description": "a puff", "tags": ["smoke", "puff"],
         "styles": ["realistic"], "companions": ["motion", "sixway"],
         "source": {"tool": "sim3d", "kind": "smoke_puff", "seed": 1, "grid": 32, "params": QUICK}},
        {"name": "lib_decal_x", "kind": "texture", "description": "a crack", "tags": ["crack", "ground"],
         "styles": ["realistic"], "source": {"tool": "decal", "kind": "molten", "seed": 1, "size": 128}},
    ]}))
    library.build(m, tmp_path)
    for f in ("lib_lit_x.png", "lib_lit_x_mv.png", "lib_lit_x_6a.png", "lib_lit_x_6b.png", "lib_decal_x.png"):
        assert (tmp_path / f).exists(), f


def test_bundled_lit_set_and_decals_exist() -> None:
    entries = library.check_manifest(json.loads((ROOT / "effects/library/library.json").read_text()))
    lit = [e for e in entries if e["name"].startswith("lib_lit_")]
    dec = [e for e in entries if e["source"]["tool"] == "decal"]
    assert len(lit) == 12 and len(dec) == 5
    for e in lit:
        for suffix in ("", "_mv", "_6a", "_6b"):
            assert (ROOT / "engine/tex" / f'{e["name"]}{suffix}.png').exists(), (e["name"], suffix)
    for e in dec:
        assert (ROOT / "engine/tex" / f'{e["name"]}.png').exists(), e["name"]

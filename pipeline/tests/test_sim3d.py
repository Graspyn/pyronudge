"""Simulated flipbooks (sim3d.py) and particle shape sheets (shapes.py): small grids and few steps, so the tests stay quick."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from fxpipe import library, shapes, sim3d
from fxpipe.cli import main
from fxpipe.common import FxPipeError

ROOT = Path(__file__).resolve().parents[2]
QUICK = {"steps": 36, "emit_steps": 3}


def quick(kind: str, style: str = "realistic", seed: int = 1, **params: float) -> sim3d.SimResult:
    return sim3d.simulate(kind, seed, style, grid=32, frames=16, cell=64, params={**QUICK, **params})


@pytest.mark.parametrize("kind", sorted(sim3d.KINDS))
def test_every_kind_makes_a_sheet_and_its_companions(kind: str) -> None:
    # a looping kind emits for its whole run: the quick settings' short emission would leave it nearly empty
    r = quick(kind, emit_steps=36) if sim3d.resolve_params(kind)["loop"] else quick(kind)
    a = np.asarray(r.sheet)
    assert r.sheet.size == (8 * 64, 8 * 64) and r.sheet.mode == "RGBA"
    assert (a[..., 0] == a[..., 1]).all() and (a[..., 1] == a[..., 2]).all()  # grey value, the palette colours it
    assert a[..., 3].max() > 200  # something is drawn
    assert r.normals.size == r.motion.size == (8 * 32, 8 * 32)  # companions at half the cell size
    n = np.asarray(r.normals, np.float32)[..., :3] / 127.5 - 1
    covered = np.asarray(r.normals)[..., 3] > 128
    assert np.allclose(np.linalg.norm(n[covered], axis=-1), 1, atol=0.08)  # unit normals
    assert r.info["anchor"] == sim3d.KINDS[kind].anchor and r.info["motion_range"] == sim3d.MV_RANGE


def test_same_input_same_sheet_and_seeds_differ() -> None:
    a = np.asarray(quick("smoke_puff").sheet)
    b = np.asarray(quick("smoke_puff").sheet)
    c = np.asarray(quick("smoke_puff", seed=2).sheet)
    assert (a == b).all() and not (a == c).all()


def test_motion_points_where_the_gas_goes() -> None:
    # a puff pushed outward from the centre: on the right half the motion points right, on the left half left
    r = quick("smoke_puff", speed=2.0, up=0.0, buoyancy=0.0, turbulence=0.0)
    mv = np.asarray(r.motion, np.float32)[..., :2] / 255 * 2 - 1
    al = np.asarray(r.normals)[..., 3] > 128
    cell = 32
    f = mv[0:cell, cell:2 * cell]  # frame 1, early: still pushing out
    m = al[0:cell, cell:2 * cell]
    left, right = f[:, : cell // 2][m[:, : cell // 2]], f[:, cell // 2:][m[:, cell // 2:]]
    assert right[:, 0].mean() > 0.05 and left[:, 0].mean() < -0.05


def test_fire_glows_then_turns_to_smoke() -> None:
    r = quick("fire_body", steps=60)
    a = np.asarray(r.sheet, np.float32) / 255
    cells = [a[(i // 8) * 64:(i // 8 + 1) * 64, (i % 8) * 64:(i % 8 + 1) * 64] for i in range(16)]
    hot = [c[..., 0][c[..., 3] > 0.5].mean() for c in cells if (c[..., 3] > 0.5).any()]
    assert hot[1] > 0.45 > hot[-1]  # fire values early, smoke values late


def test_toon_has_few_values_and_hard_edges() -> None:
    r = quick("smoke_puff", style="toon")
    a = np.asarray(r.sheet)
    on = a[..., 3] > 250
    assert len(np.unique(a[..., 0][on])) <= 8
    mid = ((a[..., 3] > 20) & (a[..., 3] < 235)).sum()
    assert mid < 0.15 * on.sum()


def test_parameters_are_checked() -> None:
    with pytest.raises(FxPipeError, match="unknown sim kind"):
        sim3d.resolve_params("nope")
    with pytest.raises(FxPipeError, match='"expand" is 9, its range is 0 to 6'):
        sim3d.resolve_params("explosion", {"expand": 9})
    with pytest.raises(FxPipeError, match="unknown sim parameter"):
        sim3d.resolve_params("explosion", {"lumps": 3})
    with pytest.raises(FxPipeError, match="unknown style"):
        sim3d.simulate("explosion", style="watercolour", grid=32)
    d = sim3d.describe()
    assert set(d["kinds"]) == set(sim3d.KINDS) and all(p["what"] for p in d["params"].values())


def test_cli_writes_the_sheet_and_companions(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "puff.png"
    assert main(["sim3d", "--kind", "smoke_puff", "--grid", "32", "--frames", "16", "--cell", "64", "--out", str(out),
                 "--params", json.dumps(QUICK), "--preview", str(tmp_path / "strip.png")]) == 0
    info = json.loads(capsys.readouterr().out)
    assert Path(info["normals"]).exists() and Path(info["motion"]).exists() and (tmp_path / "strip.png").exists()
    assert main(["sim3d", "--describe"]) == 0


@pytest.mark.parametrize("shape", sorted(shapes.SHAPES))
@pytest.mark.parametrize("style", shapes.STYLES)
def test_every_shape_draws_16_cells(shape: str, style: str) -> None:
    im = shapes.make_sheet(shape, style, 1, 32)
    a = np.asarray(im)
    assert im.size == (128, 128)
    assert (a[..., 0] == a[..., 1]).all()
    for i in range(16):
        c = a[(i // 4) * 32:(i // 4 + 1) * 32, (i % 4) * 32:(i % 4 + 1) * 32, 3]
        assert c.max() > 100, f"{shape} cell {i} is empty"


def test_unknown_shape_is_refused() -> None:
    with pytest.raises(FxPipeError, match="unknown shape"):
        shapes.make_sheet("teapot")


def test_library_sim_and_shape_entries(tmp_path: Path) -> None:
    m = tmp_path / "library.json"
    m.write_text(json.dumps({"format": "fx-library", "version": 1, "entries": [
        {"name": "lib_sim_x", "kind": "flipbook", "description": "a puff", "tags": ["smoke", "puff"], "styles": ["realistic"],
         "companions": ["normals", "motion"],
         "source": {"tool": "sim3d", "kind": "smoke_puff", "seed": 1, "grid": 32, "params": QUICK}},
        {"name": "lib_shape_x", "kind": "texture", "description": "sparks", "tags": ["spark", "shape"], "styles": ["realistic"],
         "grid": [4, 4], "source": {"tool": "shapes", "shape": "spark", "seed": 1, "cell": 32}},
    ]}))
    r = library.build(m, tmp_path)
    assert {x["name"] for x in r["made"]} == {"lib_sim_x", "lib_shape_x"}
    for f in ("lib_sim_x.png", "lib_sim_x_n.png", "lib_sim_x_mv.png", "lib_shape_x.png"):
        assert (tmp_path / f).exists()
    assert Image.open(tmp_path / "lib_shape_x.png").size == (128, 128)
    bad = {"name": "lib_y", "kind": "texture", "description": "x", "tags": ["a", "b"], "styles": ["realistic"],
           "companions": ["motion"], "source": {"tool": "procedural", "recipe": "ring_shock"}}
    with pytest.raises(FxPipeError, match="companions"):
        library.check_manifest({"format": "fx-library", "entries": [bad]})


def test_bundled_sim_and_shape_files_exist() -> None:
    entries = library.check_manifest(json.loads((ROOT / "effects/library/library.json").read_text()))
    for e in entries:
        if e["source"]["tool"] not in ("sim3d", "shapes"):
            continue
        assert (ROOT / "engine/tex" / f'{e["name"]}.png').exists(), e["name"]
        for c in e.get("companions", []):
            assert (ROOT / "engine/tex" / f'{e["name"]}{library.COMPANIONS[c]}.png').exists(), (e["name"], c)

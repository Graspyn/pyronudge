"""3D flipbooks (bake3d). The parameter checks, the packer and the command without Blender always run; the bakes run
only where bpy is installed (pip install -r pipeline/requirements-3d.txt) and are skipped elsewhere."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from fxpipe import bake3d
from fxpipe.cli import main
from fxpipe.common import FxPipeError

HERE = Path(__file__).parent
FIX = HERE / "fixtures" / "bake3d"
needs_bpy = pytest.mark.skipif(not bake3d.available(), reason="bpy is not installed (pipeline/requirements-3d.txt)")


def run(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run([sys.executable, "-m", "fxpipe", *args], cwd=HERE.parent, capture_output=True, text=True)


def close_enough(a: Image.Image | Path, b: Image.Image | Path) -> float:
    """Share of pixels whose channels all differ by at most 2 of 255 (renders are not bit-exact across machines)."""
    x = np.asarray(Image.open(a) if isinstance(a, Path) else a, np.int16)
    y = np.asarray(Image.open(b) if isinstance(b, Path) else b, np.int16)
    assert x.shape == y.shape, f"size {x.shape} vs {y.shape}"
    return float((np.abs(x - y).max(-1) <= 2).mean())


# ---------------------------------------------------------------- without Blender

def test_describe_lists_every_kind_and_parameter() -> None:
    d = bake3d.describe()
    assert [k["kind"] for k in d["kinds"]] == ["burst", "puff", "pop", "cloud", "dust", "ring", "column"]
    names = [p["name"] for p in d["params"]]
    assert names == list(bake3d.PARAMS)
    for p in d["params"]:
        assert p["min"] < p["max"] and len(p["what"]) > 20
    for k in d["kinds"]:
        assert set(k["defaults"]) == set(names)
        for n, v in k["defaults"].items():
            spec = bake3d.PARAMS[n]
            assert spec.lo <= v <= spec.hi, (k["kind"], n)
    by = {k["kind"]: k for k in d["kinds"]}
    assert by["dust"]["anchor"] == by["column"]["anchor"] == "bottom" and by["burst"]["anchor"] == "center"
    assert by["ring"]["ground"] is True and not any(k["ground"] for n, k in by.items() if n != "ring")
    assert d["available"] == bake3d.available()
    assert ("hint" in d) == (not d["available"])


def test_describe_command_works_without_blender() -> None:
    r = run("bake3d", "--describe")
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout)["params"][0]["name"] == "lumps"


def test_lab_table_is_the_defaults() -> None:
    p = bake3d.resolve_params("burst")
    assert p == dict(lumps=9, core=0.62, lump_min=0.32, lump_max=0.5, spread=0.62, grow=0.2, heat=0.5, breakup=0.42,
                     rise=0.7, swell=1.25, push=0.35)
    assert bake3d.resolve_params("ring")["push"] == 2.2 and bake3d.resolve_params("dust")["push"] == 0.7


@pytest.mark.parametrize("over,msg", [
    ({"lumps": 40}, "lumps is 40, outside its range of 1 to 32"),
    ({"spread": -1}, "spread is -1, outside its range of 0 to 2"),
    ({"lumps": 2.5}, "lumps must be a whole number from 1 to 32"),
    ({"heat": "hot"}, "heat must be a number from 0 to 1"),
    ({"wobble": 1}, 'unknown parameter "wobble"'),
    ({"lump_min": 0.6, "lump_max": 0.3}, "lump_min (0.6) must not be larger than lump_max (0.3)"),
])
def test_bad_parameters_are_refused_with_their_range(over: dict, msg: str) -> None:
    with pytest.raises(FxPipeError) as e:
        bake3d.resolve_params("burst", over)
    assert msg in str(e.value)


def test_overrides_and_option_ranges() -> None:
    assert bake3d.resolve_params("puff", {"lumps": 4, "rise": 1})["lumps"] == 4
    with pytest.raises(FxPipeError, match="unknown 3D flipbook kind"):
        bake3d.resolve_params("tornado")
    with pytest.raises(FxPipeError, match="cell is 4, outside its range of 16 to 512"):
        bake3d.check_options(bake3d.Bake3dOptions(cell=4))
    assert bake3d.check_options(bake3d.Bake3dOptions(kind="dust"))[2] == "bottom"
    assert bake3d.check_options(bake3d.Bake3dOptions(kind="dust", anchor="center"))[2] == "center"


def test_without_bpy_the_command_exits_3(tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
                                         capsys: pytest.CaptureFixture[str]) -> None:
    monkeypatch.setattr(bake3d, "available", lambda: False)
    assert main(["bake3d", "--kind", "burst", "--out", str(tmp_path / "x.png")]) == 3
    assert json.loads(capsys.readouterr().err) == {"error": bake3d.INSTALL_HINT}
    assert main(["bake3d", "--describe"]) == 0
    assert json.loads(capsys.readouterr().out)["available"] is False


def test_bad_params_on_the_command_line(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    if not bake3d.available():
        pytest.skip("checked after the bpy check")
    assert main(["bake3d", "--out", str(tmp_path / "x.png"), "--params", '{"grow": 5}']) == 2
    assert "grow is 5, outside its range of 0.02 to 0.8" in capsys.readouterr().err
    assert main(["bake3d", "--out", str(tmp_path / "x.png"), "--params", str(tmp_path / "missing.json")]) == 2


def test_nothing_else_imports_bpy() -> None:
    for f in (HERE.parent / "fxpipe").glob("*.py"):
        if f.name != "_bake3d_worker.py":
            assert "import bpy" not in f.read_text(), f.name


def test_pack_crops_to_the_union_and_fills_the_grid(tmp_path: Path) -> None:
    """Synthetic frames carrying the encoding: a disc that grows, premultiplied like the renders."""
    paths = []
    for i in range(8):
        a = np.zeros((200, 200, 4), np.float32)
        yy, xx = np.mgrid[:200, :200]
        disc = ((yy - 120) ** 2 + (xx - 80) ** 2) < (10 + 5 * i) ** 2
        a[disc] = (0.5, 0.5, 0.5, 1.0)
        p = tmp_path / f"shade_{i:04d}.png"
        Image.fromarray((a * 255).astype(np.uint8), "RGBA").save(p)
        paths.append(p)
    sheet, cells = bake3d.pack(paths, grid=4, cell=32)
    assert sheet.size == (128, 128) and len(cells) == 8
    s = np.asarray(sheet)
    assert s[..., 3][96:, :].max() == 0  # cells 9..16 stay empty
    last = cells[-1]
    assert last[..., 1].mean() > 0.5  # the largest disc fills its cell (union crop)
    assert abs(float(last[..., 0][last[..., 1] > 0.9].mean()) - 0.5) < 0.02  # value un-premultiplied
    sheet2, cells2 = bake3d.pack(paths, grid=2, cell=32)  # fewer cells than frames: sampled, first and last kept
    assert len(cells2) == 4 and np.allclose(cells2[-1], cells[-1])


# ---------------------------------------------------------------- with Blender

@needs_bpy
@pytest.mark.parametrize("kind", ["burst", "puff"])
def test_parity_with_the_lab_scripts(kind: str, tmp_path: Path) -> None:
    """Default parameters, seed 1: the sheet the unchanged lab scripts made (fx_bake_stylized.py --res 512, then
    fx_flipbook.py --direct --cell 128). Running it twice is the same-input-same-result check as well."""
    out = tmp_path / "s.png"
    r = run("bake3d", "--kind", kind, "--seed", "1", "--cell", "128", "--out", str(out))
    assert r.returncode == 0, r.stderr
    meta = json.loads(r.stdout)
    assert {k: meta[k] for k in ("kind", "seed", "frames", "grid", "cell", "anchor")} == dict(
        kind=kind, seed=1, frames=64, grid=8, cell=128, anchor="center")
    assert meta["params"] == bake3d.resolve_params(kind) and meta["seconds"] > 0
    assert close_enough(out, FIX / f"lab_{kind}_seed1_cell128.png") >= 0.995


def small(tmp_path: Path, kind: str, name: str, *extra: str) -> tuple[dict, Path]:
    out = tmp_path / f"{name}.png"
    r = run("bake3d", "--kind", kind, "--frames", "16", "--res", "192", "--grid", "4", "--cell", "64", "--out", str(out),
            *extra)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout), out


@needs_bpy
def test_every_kind_bakes(tmp_path: Path) -> None:
    for kind in bake3d.KINDS:
        meta, out = small(tmp_path, kind, kind, *(["--preview", str(tmp_path / "p.png")] if kind == "ring" else []))
        a = np.asarray(Image.open(out))
        assert a.shape == (256, 256, 4) and a[..., 3].max() == 255, kind
        assert (a[..., 0] == a[..., 1]).all()  # greyscale value ramp
        assert meta["ground"] is (kind == "ring")
        assert meta["anchor"] == ("bottom" if kind in ("dust", "column") else "center")
    assert Image.open(tmp_path / "p.png").size == (8 * 64, 2 * 64)


@needs_bpy
def test_a_changed_parameter_changes_the_sheet(tmp_path: Path) -> None:
    _, four = small(tmp_path, "burst", "four", "--params", '{"lumps": 4}')
    _, twelve = small(tmp_path, "burst", "twelve", "--params", '{"lumps": 12}')
    _, again = small(tmp_path, "burst", "again", "--params", '{"lumps": 12}')
    assert 1 - close_enough(four, twelve) > 0.05
    assert close_enough(twelve, again) >= 0.995


@needs_bpy
def test_a_runaway_bake_is_stopped_at_the_timeout(tmp_path: Path) -> None:
    r = run("bake3d", "--frames", "5000", "--timeout", "4", "--out", str(tmp_path / "x.png"))
    assert r.returncode == 2
    assert "longer than 4 seconds and was stopped" in json.loads(r.stderr)["error"]
    assert not (tmp_path / "x.png").exists()

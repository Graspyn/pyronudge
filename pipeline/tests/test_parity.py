"""The package gives the same pictures as the lab scripts it replaces (within 1 grey level), for the committed raw
pictures in fixtures/raw. Each case runs the old script as it was used and the new package on the same file."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from fxpipe import arc, flipbook, texture
from fxpipe.calibrate import calibrate
from fxpipe.common import as_array, load_rgba

HERE = Path(__file__).parent
LAB = HERE.parent / "lab"
RAW = HERE / "fixtures" / "raw"


def lab(script: str, *args: str) -> None:
    subprocess.run([sys.executable, str(LAB / script), *args], check=True, capture_output=True, text=True)


def assert_same(old: Path | Image.Image, new: Image.Image, tol: int = 1) -> None:
    a = np.asarray((Image.open(old) if isinstance(old, Path) else old).convert("RGBA"), np.int16)
    b = np.asarray(new.convert("RGBA"), np.int16)
    assert a.shape == b.shape, f"size {a.shape} vs {b.shape}"
    diff = int(np.abs(a - b).max())
    assert diff <= tol, f"max difference {diff} grey levels"


TEXTURE_CASES = [
    # fixture, lab arguments, package arguments
    ("glow_impact.jpg", ["--bg", "black", "--size", "512x512"], dict(bg="black", size=(512, 512))),
    ("strip_slash.jpg", ["--bg", "black", "--crop", "--size", "1024x256", "--vlo", "0.42", "--vhi", "1.0"],
     dict(bg="black", size=(1024, 256), crop=True, vlo=0.42, vhi=1.0)),
    ("smoke_puff.jpg", ["--bg", "magenta", "--size", "512x512", "--vlo", "0.0", "--vhi", "0.36"],
     dict(bg="magenta", size=(512, 512), vlo=0.0, vhi=0.36)),
    ("decal_frost.jpg", ["--bg", "auto", "--size", "1024x1024", "--vlo", "0.0", "--vhi", "0.6"],
     dict(bg="auto", size=(1024, 1024), vlo=0.0, vhi=0.6)),
    ("glow_impact.jpg", ["--bg", "auto", "--size", "256x256", "--rotate", "30", "--alpha_lo", "0.1"],
     dict(bg="auto", size=(256, 256), rotate=30.0, alpha_lo=0.1)),
]


@pytest.mark.parametrize("name,lab_args,kw", TEXTURE_CASES)
def test_to_texture(tmp_path: Path, name: str, lab_args: list[str], kw: dict) -> None:
    old = tmp_path / "old.png"
    lab("to_texture.py", str(RAW / name), str(old), *lab_args)
    new = texture.to_texture(Image.open(RAW / name), **kw).image
    assert_same(old, new)


def test_prep_crescent(tmp_path: Path) -> None:
    old = tmp_path / "old.png"
    lab("prep_crescent.py", str(RAW / "crescent_slash.jpg"), str(old), "--size", "512")
    r = arc.prep_crescent(Image.open(RAW / "crescent_slash.jpg"), 512)
    assert_same(old, r.image)
    assert json.loads((tmp_path / "old.json").read_text()) == r.info


def test_unwrap_arc(tmp_path: Path) -> None:
    old = tmp_path / "old.png"
    lab("unwrap_arc.py", str(RAW / "crescent_slash.jpg"), str(old), "--size", "1024x256", "--flip")
    r = arc.unwrap_arc(Image.open(RAW / "crescent_slash.jpg"), (1024, 256), flip=True)
    assert_same(old, r.image)


def test_paint_pipeline_calibrate_and_solid(tmp_path: Path) -> None:
    """paint_pipeline.py with --skip_gen converts, fills holes and calibrates against the texture it replaces."""
    forge = tmp_path / "forge"
    (forge / "tex").mkdir(parents=True)
    target = HERE.parent.parent / "engine" / "tex" / "impact0.png"
    if not target.exists():
        target = sorted((HERE.parent.parent / "engine" / "tex").glob("*.png"))[0]
    shutil.copy(target, forge / "tex" / "tgt.png")
    work = tmp_path / "batch"
    (work / "raw").mkdir(parents=True)
    shutil.copy(RAW / "glow_impact.jpg", work / "raw" / "pt_x.jpg")
    (work / "manifest.json").write_text(json.dumps([{"target": "tgt", "name": "pt_x", "kind": "glow", "solid": True,
                                                     "prompt": "-"}]))
    lab("paint_pipeline.py", str(work / "manifest.json"), "--forge", str(forge), "--skip_gen")

    conv = texture.to_texture(Image.open(RAW / "glow_impact.jpg"), bg="black", size=(512, 512), vlo=0.0, vhi=1.0)
    img = texture.fill_solid(conv.image)
    new = calibrate(as_array(img), load_rgba(forge / "tex" / "tgt.png"))
    assert_same(forge / "tex" / "pt_x.png", new)


def test_paint_pipeline_new_motif(tmp_path: Path) -> None:
    """A target with no texture yet: cropped to its content and centred in a 512 px square."""
    forge = tmp_path / "forge"
    (forge / "tex").mkdir(parents=True)
    work = tmp_path / "batch"
    (work / "raw").mkdir(parents=True)
    shutil.copy(RAW / "smoke_puff.jpg", work / "raw" / "pt_y.jpg")
    (work / "manifest.json").write_text(json.dumps([{"target": "newthing", "name": "pt_y", "kind": "smoke", "prompt": "-"}]))
    lab("paint_pipeline.py", str(work / "manifest.json"), "--forge", str(forge), "--skip_gen")
    conv = texture.to_texture(Image.open(RAW / "smoke_puff.jpg"), bg="magenta", size=(512, 512), vlo=0.0, vhi=1.0)
    assert_same(forge / "tex" / "pt_y.png", texture.frame_motif(conv.image))


FLIP_CASES = [
    ("sheet_burst.jpg", ["--kind", "burst"], dict(kind="burst", mode="sheet")),
    ("sheet_burst.jpg", ["--kind", "magic", "--grid", "4x5", "--inbetween", "blend", "--bands", "3"],
     dict(kind="magic", mode="sheet", grid="4x5", inbetween="blend", bands=3)),
    ("still_puff.jpg", ["--kind", "puff", "--mode", "animate", "--seed", "5"], dict(kind="puff", mode="animate", seed=5)),
    ("still_puff.jpg", ["--kind", "burst", "--mode", "animate", "--seed", "2", "--frames", "36"],
     dict(kind="burst", mode="animate", seed=2, frames=36)),
]


@pytest.mark.parametrize("name,lab_args,kw", FLIP_CASES)
def test_flipbook(tmp_path: Path, name: str, lab_args: list[str], kw: dict) -> None:
    lab("ai_flipbook.py", "fb", "--image", str(RAW / name), "--out_dir", str(tmp_path), *lab_args)
    r = flipbook.make_flipbook(Image.open(RAW / name), flipbook.FlipbookOptions(**kw))
    assert_same(tmp_path / "fb.png", r.sheet)
    old_meta = json.loads((tmp_path / "fb.json").read_text())
    for k, v in r.meta.items():
        if k in old_meta:
            assert old_meta[k] == pytest.approx(v), k

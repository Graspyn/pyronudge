"""The bundled asset library (spec 80a): procedural recipes, the manifest checks and the build command. Bakes are not
run here (test_bake3d.py covers them)."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from fxpipe import bake3d, library
from fxpipe.cli import main
from fxpipe.common import FxPipeError

ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.parametrize("recipe", sorted(library.RECIPES))
def test_every_recipe_draws_in_the_engine_encoding(recipe: str) -> None:
    im = library.draw(recipe, 1, {"size": 64, "w": 96, "h": 32})
    a = np.asarray(im)
    assert im.mode == "RGBA"
    assert (a[..., 0] == a[..., 1]).all() and (a[..., 1] == a[..., 2]).all()  # grey value, the palette colours it
    assert a[..., 3].max() > 128  # something is drawn
    # and something is see-through, except tileable surfaces (noise, the skin of a tendril tube)
    assert a[..., 3].min() < 64 or recipe.startswith("noise") or recipe == "tentacle_skin"


def test_recipes_are_reproducible_and_seeds_differ() -> None:
    a = np.asarray(library.draw("bolt_strip", 3, {"w": 128, "h": 32}))
    b = np.asarray(library.draw("bolt_strip", 3, {"w": 128, "h": 32}))
    c = np.asarray(library.draw("bolt_strip", 4, {"w": 128, "h": 32}))
    assert (a == b).all() and not (a == c).all()


def test_tileable_noise_wraps() -> None:
    a = np.asarray(library.draw("noise_smoke", 1, {"size": 128}), np.float32)[..., 3]
    seam = np.abs(a[:, 0] - a[:, -1]).mean()
    inside = np.abs(a[:, 63] - a[:, 64]).mean()
    assert seam < inside * 3 + 2


def test_unknown_recipe_is_refused() -> None:
    with pytest.raises(FxPipeError, match="unknown library recipe"):
        library.draw("nope")


def entry(**kw: object) -> dict[str, object]:
    e: dict[str, object] = {"name": "lib_a", "kind": "texture", "description": "a ring", "tags": ["ring", "ground"],
                            "styles": ["realistic"], "source": {"tool": "procedural", "recipe": "ring_shock"}}
    e.update(kw)
    return e


@pytest.mark.parametrize("bad,msg", [
    (entry(name="ring"), "start with lib_"),
    (entry(name="lib_Ring"), "lower-case"),
    (entry(kind="sound"), "kind must be"),
    (entry(source={"tool": "draw"}), "source.tool"),
    (entry(description=""), "needs a description"),
    (entry(tags=["one"]), "2 to 8 tags"),
])
def test_manifest_checks(bad: dict[str, object], msg: str) -> None:
    with pytest.raises(FxPipeError, match=msg):
        library.check_manifest({"format": "fx-library", "entries": [bad]})
    with pytest.raises(FxPipeError, match="listed twice"):
        library.check_manifest({"format": "fx-library", "entries": [entry(), entry()]})


def test_build_draws_missing_files_and_keeps_others(tmp_path: Path) -> None:
    m = tmp_path / "library.json"
    m.write_text(json.dumps({"format": "fx-library", "version": 1, "entries": [
        entry(name="lib_ring", source={"tool": "procedural", "recipe": "ring_shock", "options": {"size": 64}}),
        entry(name="lib_spark", source={"tool": "procedural", "recipe": "spark_dot", "seed": 2, "options": {"size": 32}}),
    ]}))
    assert main(["library", "--manifest", str(m), "--tex", str(tmp_path)]) == 0
    assert Image.open(tmp_path / "lib_ring.png").size == (64, 64)
    before = (tmp_path / "lib_spark.png").stat().st_mtime_ns
    r = library.build(m, tmp_path)
    assert r["made"] == [] and r["kept"] == 2
    assert (tmp_path / "lib_spark.png").stat().st_mtime_ns == before
    assert len(library.build(m, tmp_path, only="lib_ring", force=True)["made"]) == 1


def test_a_painted_entry_needs_its_file(tmp_path: Path) -> None:
    m = tmp_path / "library.json"
    m.write_text(json.dumps({"format": "fx-library", "version": 1, "entries": [entry(name="lib_p", source={"tool": "paint"})]}))
    with pytest.raises(FxPipeError, match="is painted"):
        library.build(m, tmp_path)


def test_the_repository_manifest_is_valid_and_every_file_is_there() -> None:
    m = json.loads((ROOT / "effects/library/library.json").read_text())
    entries = library.check_manifest(m)
    for e in entries:
        f = ROOT / "engine/tex" / f'{e["name"]}.png'
        assert f.exists(), e["name"]
        if e["kind"] == "flipbook":
            assert Image.open(f).size[0] % e.get("grid", [8, 8])[0] == 0  # whole cells (8 x 8, or 6 x 6 for the cel sheets)
        if e["source"]["tool"] == "procedural":
            assert e["source"]["recipe"] in library.RECIPES
        if e["source"]["tool"] == "bake3d":
            bake3d.resolve_params(e["source"]["kind"], e["source"].get("params"))


def test_soft_is_optional_and_checked() -> None:
    assert "soft" not in bake3d.resolve_params("puff")  # older bakes keep their exact params
    assert bake3d.resolve_params("puff", {"soft": 1})["soft"] == 1.0
    with pytest.raises(FxPipeError, match="soft is 2"):
        bake3d.resolve_params("puff", {"soft": 2})

"""The command line the app calls: JSON on stdout, {"error"} on stderr with exit code 2."""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from fxpipe import prompts
from fxpipe.cli import main

HERE = Path(__file__).parent
RAW = HERE / "fixtures" / "raw"


def run(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run([sys.executable, "-m", "fxpipe", *args], cwd=HERE.parent, capture_output=True, text=True)


@pytest.mark.parametrize("kind,fixture,size", [
    ("glow", "glow_impact.jpg", (512, 512)),
    ("strip", "strip_slash.jpg", (1024, 256)),
    ("smoke", "smoke_puff.jpg", (512, 512)),
    ("opaque", "smoke_puff.jpg", (512, 512)),
    ("decal", "decal_frost.jpg", (1024, 1024)),
    ("crescent", "crescent_slash.jpg", (512, 512)),
])
def test_texture_kinds(tmp_path: Path, kind: str, fixture: str, size: tuple[int, int]) -> None:
    out = tmp_path / "t.png"
    r = run("texture", str(RAW / fixture), str(out), "--kind", kind, "--preview", str(tmp_path / "p.png"))
    assert r.returncode == 0, r.stderr
    info = json.loads(r.stdout)
    assert info["kind"] == kind and (info["width"], info["height"]) == size
    im = Image.open(out)
    assert im.mode == "RGBA" and im.size == size
    # engine encoding: greyscale value
    r_, g, b, _ = im.split()
    assert r_.tobytes() == g.tobytes() == b.tobytes()
    assert Image.open(tmp_path / "p.png").size == (512, 256)
    # good pictures pass the texture check
    assert info["check"]["issues"] == []
    if kind == "crescent":
        assert set(info["arc"]) == {"start", "span", "head_at_end", "radius_uv"}


def test_texture_value_range_and_size(tmp_path: Path) -> None:
    out = tmp_path / "t.png"
    r = run("texture", str(RAW / "glow_impact.jpg"), str(out), "--vlo", "0.2", "--vhi", "0.5")
    info = json.loads(r.stdout)
    assert (info["vlo"], info["vhi"]) == (0.2, 0.5)
    r = run("texture", str(RAW / "glow_impact.jpg"), str(tmp_path / "s.png"), "--size", "128x64")
    assert Image.open(tmp_path / "s.png").size == (128, 64)
    a = np.asarray(Image.open(out))
    vals = a[..., 0][a[..., 3] > 200]
    assert vals.min() >= 0.2 * 255 - 2 and vals.max() <= 0.5 * 255 + 2


def test_empty_picture_is_an_error(tmp_path: Path) -> None:
    Image.new("RGB", (256, 256), (0, 0, 0)).save(tmp_path / "black.png")
    r = run("texture", str(tmp_path / "black.png"), str(tmp_path / "t.png"))
    assert r.returncode == 2
    assert "nothing was left" in json.loads(r.stderr)["error"]
    r = run("flipbook", str(tmp_path / "black.png"), str(tmp_path / "fb"))
    assert r.returncode == 2 and "empty" in json.loads(r.stderr)["error"]


def test_bad_arguments(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["texture", str(RAW / "glow_impact.jpg"), str(tmp_path / "t.png"), "--kind", "nope"]) == 2
    assert "unknown texture kind" in capsys.readouterr().err
    assert main(["texture", str(RAW / "glow_impact.jpg"), str(tmp_path / "t.png"), "--vlo", "0.8", "--vhi", "0.2"]) == 2
    assert main(["texture", str(RAW / "glow_impact.jpg"), str(tmp_path / "t.png"), "--size", "big"]) == 2
    assert main(["flipbook", str(RAW / "sheet_burst.jpg"), str(tmp_path), "--grid", "0x9"]) == 2


def test_flipbook_files(tmp_path: Path) -> None:
    r = run("flipbook", str(RAW / "sheet_burst.jpg"), str(tmp_path), "--name", "fb1", "--kind", "burst")
    assert r.returncode == 0, r.stderr
    meta = json.loads(r.stdout)
    assert meta["grid"] == [8, 8] and meta["cells"] == 64 and meta["mode"] == "sheet"
    assert Image.open(tmp_path / "fb1.png").size == (2048, 2048)
    webp = Image.open(tmp_path / "fb1_preview.webp")
    assert webp.format == "WEBP" and getattr(webp, "n_frames", 1) == 32 and webp.size == (160, 160)
    assert json.loads((tmp_path / "fb1.json").read_text())["name"] == "fb1"


def test_prompt_and_kinds() -> None:
    r = run("prompt", "texture", "a big hit", "--kind", "glow")
    p = json.loads(r.stdout)
    assert p["prompt"].startswith("a big hit.") and "no rock" in p["prompt"] and "#000000" in p["prompt"]
    p = json.loads(run("prompt", "texture", "a fast Sword slash trail", "--kind", "strip").stdout)
    assert p["prompt"].startswith("a fast slash trail.") and p["image_size"] == "landscape_16_9"
    p = json.loads(run("prompt", "texture", "", "--kind", "smoke").stdout)
    assert "magenta" in p["prompt"] and "smoke puff" in p["prompt"]
    p = json.loads(run("prompt", "flipbook", "--kind", "burst", "--layout", "4x5", "--variation", "--seed", "3").stdout)
    assert "exactly 4 columns and 5 rows" in p["prompt"] and p["prompt"].endswith("(variation 3)")
    p = json.loads(run("prompt", "flipbook", "a green slime blob", "--kind", "puff", "--mode", "animate").stdout)
    assert p["prompt"].startswith("A single a green slime blob")
    kinds = json.loads(run("kinds").stdout)
    assert [k["kind"] for k in kinds["texture"]] == ["glow", "strip", "smoke", "opaque", "decal", "crescent"]
    assert {k["kind"] for k in kinds["flipbook"]} == {"burst", "puff", "flame", "magic", "splash"}


def test_texture_looks_and_fixes() -> None:
    p = json.loads(run("prompt", "texture", "a big hit", "--kind", "glow", "--look", "realistic").stdout)["prompt"]
    assert "volumetric" in p and "GREYSCALE ONLY" in p and "#000000" in p
    p = json.loads(run("prompt", "texture", "a big hit", "--kind", "glow", "--look", "cel").stdout)["prompt"]
    assert "flat grey tones" in p
    p = json.loads(run("prompt", "texture", "a big hit", "--kind", "glow", "--fix", "edge,background").stdout)["prompt"]
    assert p.startswith("a big hit. Leave clear empty space") and "one flat, perfectly even colour" in p
    assert run("prompt", "texture", "x", "--kind", "glow", "--fix", "nope").returncode != 0


def test_texture_check_finds_what_is_wrong() -> None:
    from PIL import ImageDraw
    import numpy as np
    from fxpipe.texture import check_texture

    def disc(box: tuple[int, int, int, int], fill: tuple[int, int, int], bg: tuple[int, int, int] = (0, 0, 0)) -> Image.Image:
        im = Image.new("RGB", (512, 512), bg)
        ImageDraw.Draw(im).ellipse(box, fill=fill)
        return im

    assert check_texture(disc((150, 150, 360, 360), (240, 240, 240)), "glow")["issues"] == []
    assert check_texture(disc((150, 150, 360, 360), (255, 120, 0)), "glow")["issues"] == ["colour"]
    assert check_texture(disc((-50, 100, 300, 400), (230, 230, 230)), "glow")["issues"] == ["edge"]
    assert check_texture(disc((150, 150, 360, 360), (255, 255, 255), bg=(90, 90, 110)), "glow")["issues"] == ["background"]
    ramp = np.tile(np.linspace(0, 200, 512).astype(np.uint8), (512, 1))
    assert check_texture(Image.fromarray(np.dstack([ramp] * 3)), "glow")["issues"] == ["background"]
    assert check_texture(disc((-200, -200, 712, 712), (240, 240, 240)), "smoke")["issues"][0] == "background"
    assert check_texture(disc((20, 20, 492, 492), (240, 240, 240)), "glow")["issues"] == ["full"]
    # a strip may run out at its ends; a decal may fill the square
    assert check_texture(disc((-40, 200, 552, 300), (240, 240, 240)), "strip")["issues"] == []
    assert "edge" not in check_texture(disc((-40, -40, 552, 552), (60, 60, 60), bg=(255, 0, 255)), "decal")["issues"]


def test_brief_per_kind() -> None:
    """The form an outside image model must paint (spec A: bring your own image model)."""
    for kind in ("glow", "strip", "smoke", "opaque", "decal", "crescent"):
        b = json.loads(run("brief", "--kind", kind).stdout)
        assert b["for"] == "texture" and b["kind"] == kind and b["tileable"] is False
        assert "{subject}" in b["prompt_template"] and "prompt" not in b
        assert b["background"]["colour"] == ("#000000" if b["background"]["name"] == "black" else "#FF00FF")
        assert not NAMES.search(json.dumps(b))
    b = json.loads(run("brief", "a fast Sword slash", "--kind", "strip").stdout)
    assert b["canvas"]["aspect"] == "16:9" and b["converts_to"]["size"] == "1024x256"
    assert b["prompt"].startswith("a fast slash.") and "sword" not in b["prompt"].lower()
    b = json.loads(run("brief", "--kind", "smoke").stdout)
    assert b["background"]["name"] == "magenta" and b["converts_to"]["vhi"] == 0.36
    b = json.loads(run("brief", "ice shards burst outwards", "--kind", "burst", "--layout", "4x5").stdout)
    assert b["for"] == "flipbook" and b["grid"] == {"cols": 4, "rows": 5} and "{story}" in b["prompt_template"]
    assert "exactly 4 columns and 5 rows" in b["prompt"] and "ice shards burst outwards" in b["prompt"]
    b = json.loads(run("brief", "--kind", "magic", "--mode", "animate").stdout)
    assert b["grid"] is None and b["mode"] == "animate"
    r = run("brief", "--kind", "lava")
    assert r.returncode == 2 and "unknown kind" in r.stderr


# Names of other games, studios and films must not be in the prompts (the lab texts named some). The list is stored
# as hashes in scripts/names/denylist.json (shared with npm run check:names), so this file does not name them.
DENYLIST = json.loads((HERE.parents[1] / "scripts" / "names" / "denylist.json").read_text())


def find_names(text: str) -> list[str]:
    phrases, heads, n_max = set(DENYLIST["phrases"]), set(DENYLIST["heads"]), DENYLIST["maxWords"]
    words = re.split(r"[^a-z0-9]+", unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower())
    words = [w for w in words if w]
    h = lambda s: hashlib.sha256(s.encode()).hexdigest()
    found = []
    for i, w in enumerate(words):
        if h(w) not in heads:
            continue
        for n in range(1, n_max + 1):
            part = words[i:i + n]
            if len(part) == n and (h(" ".join(part)) in phrases or h("".join(part)) in phrases):
                found.append(" ".join(part))
    return found


class _Names:
    def search(self, text: str) -> bool:
        return bool(find_names(text)) or bool(re.search(r"arcane \(|can it code", text, re.I))


NAMES = _Names()


def test_no_names_in_prompts_or_package() -> None:
    assert not NAMES.search(json.dumps(prompts.load_prompts()))
    for f in (HERE.parent / "fxpipe").glob("*.py"):
        assert not NAMES.search(f.read_text()), f.name

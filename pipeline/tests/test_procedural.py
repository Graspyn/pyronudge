"""The free local raw pictures (spec 95b): one element on the kind's flat background, nothing on the borders, the same
for the same seed, and the converter turns every texture kind into an engine texture."""
import numpy as np
import pytest

from fxpipe import procedural
from fxpipe.common import FxPipeError


@pytest.mark.parametrize("kind", procedural.KINDS)
def test_one_element_on_a_flat_background(kind):
    im = np.asarray(procedural.paint(kind, 3, "a star shard crack", size=256))
    bg = (255, 0, 255) if kind in procedural.MAGENTA_KINDS else (0, 0, 0)
    edges = np.concatenate([im[:4].reshape(-1, 3), im[-4:].reshape(-1, 3), im[:, :4].reshape(-1, 3), im[:, -4:].reshape(-1, 3)])
    assert (edges == bg).all()
    assert (im != bg).any(axis=2).mean() > 0.01


def test_same_seed_same_picture():
    a = np.asarray(procedural.paint("glow", 5, "spark", size=128))
    b = np.asarray(procedural.paint("glow", 5, "spark", size=128))
    c = np.asarray(procedural.paint("glow", 6, "spark", size=128))
    assert (a == b).all() and (a != c).any()


@pytest.mark.parametrize("kind", ["glow", "strip", "smoke", "opaque", "decal", "crescent"])
def test_converts_to_a_texture(kind, tmp_path):
    raw = tmp_path / "raw.png"
    procedural.paint(kind, 1, "", size=512).save(raw)
    from fxpipe.cli import main
    assert main(["texture", str(raw), str(tmp_path / "t.png"), "--kind", kind]) == 0


def test_unknown_kind():
    with pytest.raises(FxPipeError):
        procedural.paint("nope", 1)

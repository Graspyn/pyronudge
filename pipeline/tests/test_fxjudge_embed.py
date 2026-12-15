"""The judge's embeddings (spec 60): the basic features always, CLIP only where it is installed."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from fxjudge import embed

HERE = Path(__file__).parent


def frame(path: Path, kind: str, seed: int = 0) -> str:
    """A 128 px frame on the dark plate: a flat hard-edged disc (stylized) or a soft noisy glow (realistic)."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:128, 0:128]
    r = np.hypot(x - 64 - rng.integers(-6, 6), y - 64 - rng.integers(-6, 6))
    img = np.zeros((128, 128, 3), np.float32)
    if kind == "stylized":
        hue = np.array([1.0, 0.55, 0.05]) if seed % 2 else np.array([0.2, 0.6, 1.0])
        img[r < 34 + rng.integers(-4, 4)] = hue
        img[(r >= 34) & (r < 38)] = 0.05
    else:
        glow = np.exp(-(r / (26 + rng.integers(-3, 3))) ** 2)[..., None]
        img = glow * np.array([0.85, 0.7, 0.55]) + rng.normal(0, 0.04, (128, 128, 3)) * glow
    Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)).save(path)
    return str(path)


def test_basic_vectors_are_unit_and_separate_styles(tmp_path: Path) -> None:
    e = embed.BasicEmbedder()
    sty = e.images([frame(tmp_path / f"s{i}.png", "stylized", i) for i in range(6)])
    rea = e.images([frame(tmp_path / f"r{i}.png", "realistic", i) for i in range(6)])
    assert sty.shape == (6, embed.BASIC_DIM)
    assert np.allclose(np.linalg.norm(sty, axis=1), 1)
    # a style is nearer to itself than to the other style
    within = (sty @ sty.T).mean() + (rea @ rea.T).mean()
    across = 2 * (sty @ rea.T).mean()
    assert within > across


def test_basic_has_no_text_side() -> None:
    with pytest.raises(RuntimeError):
        embed.BasicEmbedder().texts(["a fire burst"])


def test_cli_embed_and_describe(tmp_path: Path) -> None:
    imgs = [frame(tmp_path / f"f{i}.png", "stylized", i) for i in range(2)]
    req = json.dumps({"images": imgs, "texts": ["a comic slash"]})
    r = subprocess.run([sys.executable, "-m", "fxjudge", "embed", "--backend", "basic"], input=req, cwd=HERE.parent,
                       capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    out = json.loads(r.stdout)
    assert out["model"] == embed.BASIC_NAME and out["dim"] == embed.BASIC_DIM
    assert len(out["images"]) == 2 and len(out["images"][0]) == embed.BASIC_DIM
    assert out["texts"] is None
    d = subprocess.run([sys.executable, "-m", "fxjudge", "describe", "--model-dir", str(tmp_path / "none")],
                       cwd=HERE.parent, capture_output=True, text=True)
    info = json.loads(d.stdout)
    assert info["name"] == embed.BASIC_NAME and info["available"] is True and "CLIP is off" in info["note"]


def test_cli_clip_without_model_says_why(tmp_path: Path) -> None:
    r = subprocess.run([sys.executable, "-m", "fxjudge", "embed", "--backend", "clip", "--model-dir", str(tmp_path)],
                       input='{"images": []}', cwd=HERE.parent, capture_output=True, text=True)
    assert r.returncode == 2
    assert "error" in json.loads(r.stderr)


def test_clip_preprocessing_shape() -> None:
    px = embed.clip_pixels(np.random.default_rng(0).random((90, 160, 3)))
    assert px.shape == (3, 224, 224)


@pytest.mark.skipif(embed.clip_available(Path("models/clip")) is not None, reason="CLIP model not installed")
def test_clip_text_and_pictures_share_a_space(tmp_path: Path) -> None:  # pragma: no cover - needs the model files
    e = embed.ClipEmbedder(Path("models/clip"))
    v = e.images([frame(tmp_path / "a.png", "stylized", 1)])
    t = e.texts(["an orange disc", "a photo of a dog"])
    assert v.shape == (1, 512) and t.shape == (2, 512)
    assert float(v[0] @ t[0]) > float(v[0] @ t[1])

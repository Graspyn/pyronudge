"""Frame and text embeddings for the judge (spec 60).

Two backends:

- ``clip``: OpenAI CLIP ViT-B/32 (MIT licence), the ONNX export of ``Xenova/clip-vit-base-patch32`` run with
  onnxruntime on the CPU. 512 numbers per picture and per text, in the same space, so a render can be compared with the
  prompt and the reference pictures. Needs ``pipeline/requirements-judge.txt`` and the model files (``fetch``).
- ``basic``: 48 measured numbers per picture (colour, brightness, saturation, edges, coverage), no model, no text.
  Weaker, but it works everywhere, so the judge can learn something on a machine without the model. Vectors of the two
  backends are never mixed: every vector is stored with the name of the model that made it.

Every vector is L2-normalised.
"""
from __future__ import annotations

import json
import os
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, Protocol, Sequence

import numpy as np
from PIL import Image

CLIP_NAME = "clip-vit-b32"
CLIP_REPO = "Xenova/clip-vit-base-patch32"
CLIP_LICENCE = "MIT (OpenAI CLIP weights, ONNX export by Xenova)"
CLIP_FILES = {
    "vision.onnx": "onnx/vision_model_quantized.onnx",
    "text.onnx": "onnx/text_model_quantized.onnx",
    "tokenizer.json": "tokenizer.json",
}
CLIP_MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
CLIP_STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)
CLIP_SIZE = 224
CLIP_CONTEXT = 77

BASIC_NAME = "basic-v1"
BASIC_DIM = 48


class Embedder(Protocol):
    name: str
    dim: int
    has_text: bool

    def images(self, paths: Sequence[str]) -> np.ndarray: ...

    def texts(self, texts: Sequence[str]) -> np.ndarray: ...


def _unit(v: np.ndarray) -> np.ndarray:
    v = np.asarray(v, dtype=np.float64)
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, 1e-12)


def _rgb(path: str) -> np.ndarray:
    """A picture as float RGB 0..1; transparent parts over black (the dark plate)."""
    im = Image.open(path)
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        bg = Image.new("RGBA", im.size, (0, 0, 0, 255))
        im = Image.alpha_composite(bg, im)
    return np.asarray(im.convert("RGB"), dtype=np.float32) / 255.0


# ------------------------------------------------------------------------------------------------ basic


def basic_features(rgb: np.ndarray) -> np.ndarray:
    """48 numbers that describe a frame without a model: what colours, how bright, how saturated, how hard the edges,
    how much of the frame is covered and how spread out. Flat bright colours with hard edges (stylized) and soft
    low-saturation gradients (realistic) land in different places."""
    h, w, _ = rgb.shape
    mx = rgb.max(axis=2)
    mn = rgb.min(axis=2)
    val = mx
    sat = np.where(mx > 1e-6, (mx - mn) / np.maximum(mx, 1e-6), 0.0)
    # hue in 0..1
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    d = np.maximum(mx - mn, 1e-6)
    hue = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) / 6.0
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    # the plate is the darkest part; "covered" is what the effect lights up
    plate = float(np.percentile(lum, 10))
    covered = lum > plate + 0.06
    cover = float(covered.mean())
    wgt = sat * val * covered
    hue_hist = np.histogram(hue, bins=12, range=(0, 1), weights=wgt)[0]
    hue_hist = hue_hist / max(hue_hist.sum(), 1e-6)
    val_hist = np.histogram(val[covered] if covered.any() else val, bins=8, range=(0, 1))[0].astype(np.float64)
    val_hist = val_hist / max(val_hist.sum(), 1e-6)
    sat_c = sat[covered] if covered.any() else sat
    gy, gx = np.gradient(lum)
    grad = np.hypot(gx, gy)
    g_c = grad[covered] if covered.any() else grad
    edge_hist = np.histogram(np.clip(g_c * 8, 0, 1), bins=6, range=(0, 1))[0].astype(np.float64)
    edge_hist = edge_hist / max(edge_hist.sum(), 1e-6)
    # how many distinct colours (flat shading has few): share of the covered pixels in the 8 most common quantised colours
    q = (rgb[covered] * 7).round().astype(np.int32) if covered.any() else (rgb.reshape(-1, 3) * 7).round().astype(np.int32)
    codes = q[:, 0] * 64 + q[:, 1] * 8 + q[:, 2]
    counts = np.bincount(codes, minlength=512).astype(np.float64)
    top8 = float(np.sort(counts)[-8:].sum() / max(counts.sum(), 1))
    ys, xs = np.nonzero(covered)
    if len(xs):
        cx, cy = xs.mean() / w, ys.mean() / h
        sx, sy = xs.std() / w, ys.std() / h
    else:
        cx = cy = 0.5
        sx = sy = 0.0
    lum_c = lum[covered] if covered.any() else lum
    stats = np.array([
        cover, float(lum_c.mean()), float(lum_c.std()), float(sat_c.mean()), float(sat_c.std()),
        float(g_c.mean() * 4), float(g_c.std() * 4), top8, cx, cy, sx * 2, sy * 2, float((val > 0.95).mean()),
        float((sat_c > 0.8).mean()) if sat_c.size else 0.0, float(np.abs(gx).mean() / max(np.abs(gy).mean(), 1e-6) / 4),
        float(rgb[covered].mean()) if covered.any() else 0.0,
        float(r[covered].mean() - b[covered].mean()) if covered.any() else 0.0,
        float(g[covered].mean() - (r[covered].mean() + b[covered].mean()) / 2) if covered.any() else 0.0,
        float(np.percentile(lum_c, 90)) if lum_c.size else 0.0, float(np.percentile(lum_c, 50)) if lum_c.size else 0.0,
        float(np.percentile(g_c, 90) * 4) if g_c.size else 0.0, float(plate),
    ])
    v = np.concatenate([hue_hist, val_hist, edge_hist, stats])
    assert v.shape[0] == BASIC_DIM, v.shape
    return v


@dataclass
class BasicEmbedder:
    name: str = BASIC_NAME
    dim: int = BASIC_DIM
    has_text: bool = False

    def images(self, paths: Sequence[str]) -> np.ndarray:
        if not paths:
            return np.zeros((0, self.dim))
        return _unit(np.stack([basic_features(_rgb(p)) for p in paths]))

    def texts(self, texts: Sequence[str]) -> np.ndarray:
        raise RuntimeError("the basic embedder has no text side")


# ------------------------------------------------------------------------------------------------ clip


def clip_available(model_dir: Path) -> Optional[str]:
    """None when CLIP can run, else why not, in plain words."""
    try:
        import onnxruntime  # noqa: F401
        import tokenizers  # noqa: F401
    except ImportError:
        return "onnxruntime and tokenizers are not installed (pip install -r pipeline/requirements-judge.txt)"
    missing = [f for f in CLIP_FILES if not (model_dir / f).exists()]
    if missing:
        return f"the model files are not in {model_dir} (python -m fxjudge fetch --model-dir {model_dir})"
    return None


def clip_pixels(rgb: np.ndarray) -> np.ndarray:
    """CLIP's preprocessing: shortest side to 224 (bicubic), centre crop, normalised, channels first."""
    im = Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8))
    w, h = im.size
    s = CLIP_SIZE / min(w, h)
    im = im.resize((max(CLIP_SIZE, round(w * s)), max(CLIP_SIZE, round(h * s))), Image.BICUBIC)
    w, h = im.size
    left, top = (w - CLIP_SIZE) // 2, (h - CLIP_SIZE) // 2
    im = im.crop((left, top, left + CLIP_SIZE, top + CLIP_SIZE))
    a = (np.asarray(im, dtype=np.float32) / 255.0 - CLIP_MEAN) / CLIP_STD
    return a.transpose(2, 0, 1)


class ClipEmbedder:
    name = CLIP_NAME
    dim = 512
    has_text = True

    def __init__(self, model_dir: Path) -> None:
        import onnxruntime as ort
        from tokenizers import Tokenizer

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = max(1, min(4, os.cpu_count() or 1))
        self._vision = ort.InferenceSession(str(model_dir / "vision.onnx"), opts, providers=["CPUExecutionProvider"])
        self._text = ort.InferenceSession(str(model_dir / "text.onnx"), opts, providers=["CPUExecutionProvider"])
        self._tok = Tokenizer.from_file(str(model_dir / "tokenizer.json"))

    @staticmethod
    def _output(session, outs) -> np.ndarray:  # type: ignore[no-untyped-def]
        names = [o.name for o in session.get_outputs()]
        pick = next((i for i, n in enumerate(names) if n.endswith("embeds")), 0)
        return np.asarray(outs[pick])

    def images(self, paths: Sequence[str]) -> np.ndarray:
        if not paths:
            return np.zeros((0, self.dim))
        px = np.stack([clip_pixels(_rgb(p)) for p in paths]).astype(np.float32)
        feed = {self._vision.get_inputs()[0].name: px}
        return _unit(self._output(self._vision, self._vision.run(None, feed)))

    def texts(self, texts: Sequence[str]) -> np.ndarray:
        out = []
        names = {i.name for i in self._text.get_inputs()}
        for t in texts:
            ids = self._tok.encode(t).ids[:CLIP_CONTEXT]
            arr = np.array([ids], dtype=np.int64)
            feed = {"input_ids": arr}
            if "attention_mask" in names:
                feed["attention_mask"] = np.ones_like(arr)
            out.append(self._output(self._text, self._text.run(None, feed))[0])
        return _unit(np.stack(out)) if out else np.zeros((0, self.dim))


def fetch_clip(model_dir: Path, base: str = "https://huggingface.co") -> list[str]:
    """Downloads the CLIP files once (about 150 MB). Files already there are kept."""
    model_dir.mkdir(parents=True, exist_ok=True)
    got = []
    for local, remote in CLIP_FILES.items():
        dest = model_dir / local
        if dest.exists() and dest.stat().st_size > 0:
            continue
        url = f"{base}/{CLIP_REPO}/resolve/main/{remote}"
        tmp = dest.with_suffix(dest.suffix + ".part")
        with urllib.request.urlopen(url, timeout=60) as res, open(tmp, "wb") as f:
            while True:
                chunk = res.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
        tmp.replace(dest)
        got.append(local)
    (model_dir / "MODEL.json").write_text(json.dumps({"name": CLIP_NAME, "repo": CLIP_REPO, "licence": CLIP_LICENCE}))
    return got


def make_embedder(backend: str, model_dir: Path) -> Embedder:
    """`auto` takes CLIP when it can run, else the basic features."""
    if backend == "basic":
        return BasicEmbedder()
    why = clip_available(model_dir)
    if backend == "clip":
        if why:
            raise RuntimeError(why)
        return ClipEmbedder(model_dir)
    if backend == "auto":
        return BasicEmbedder() if why else ClipEmbedder(model_dir)
    raise RuntimeError(f'unknown backend "{backend}" (use auto, clip or basic)')


def describe(backend: str, model_dir: Path) -> dict:
    why = clip_available(model_dir)
    if backend == "basic" or (backend == "auto" and why):
        note = "measured colour and edge features, no text" + (f"; CLIP is off: {why}" if why else "")
        return {"name": BASIC_NAME, "dim": BASIC_DIM, "text": False, "available": True, "note": note}
    if why:
        return {"name": CLIP_NAME, "dim": 512, "text": True, "available": False, "note": why}
    return {"name": CLIP_NAME, "dim": 512, "text": True, "available": True, "note": CLIP_LICENCE}

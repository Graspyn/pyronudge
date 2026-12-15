"""The judge model (spec 60): small heads on frozen embeddings, trained on the CPU in minutes.

- quality, one head per style family: how well made an effect is within its own style
- match: how well an effect fits its request (asked style, prompt, references)
- style detector: which style family a render (or a set of reference pictures) looks like

Each head is an ensemble of K small logistic models trained on bootstrap resamples; the score is their mean and the
uncertainty their spread. Picks and other pairs train pairwise (Bradley-Terry: P(a beats b) = sigmoid(s(a) - s(b))),
ratings and use train plain logistic regression on the outcome. Everything is numpy.

The attribution rule decides what each signal teaches: a negative signal on an effect whose style is not the asked one
only counts against match, never against quality; the detector's doubt about the effect's style weighs it down.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Optional

import numpy as np

DEFAULTS: dict[str, Any] = {
    "ensemble": 5,
    "l2": 0.02,
    "steps": 250,
    "lr": 0.05,
    "user_cap": 0.05,
    "per_style_tolerance": 0.02,
    "min_per_style": 10,
    "open_threshold": 0.65,
    "open_min_pairs": 30,
    "detector_sure": 0.8,
    "disagree_z": -2.0,
    "disagree_weight": 0.2,
    "disagree_min": 10,
    "seed": 7,
}

NEGATIVE = 0.5  # outcomes below this are "bad"


def _sigmoid(z: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(z, -30, 30)))


def _unit(v: np.ndarray) -> np.ndarray:
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, 1e-12)


# ------------------------------------------------------------------------------------------------ features


def render_features(frames: np.ndarray) -> np.ndarray:
    """One render (5 x d frame vectors) as one vector: the mean frame and how much the frames differ (motion)."""
    f = np.asarray(frames, dtype=np.float64)
    return np.concatenate([_unit(f.mean(axis=0)), f.std(axis=0)])


MOTION_FRAMES = 16
"""Evenly spaced frames of the looping clip (spec 60, judge in motion)."""
TEMPORAL = 18
"""Temporal numbers of a clip: 16 points of its brightness curve, the peak time relative to impact, the fade time."""


def motion_size(d: int) -> int:
    return 1 + 2 * d + TEMPORAL


def motion_features(motion: Optional[np.ndarray], temporal: Optional[np.ndarray], d: int) -> np.ndarray:
    """What the clip adds: whether there is one, how much each embedding number varies over the 16 frames, how much it
    changes from frame to frame, and the temporal numbers. All zero without a clip, so renders with and without one
    train together."""
    if motion is None or motion.shape != (MOTION_FRAMES, d):
        return np.zeros(motion_size(d))
    m = np.asarray(motion, dtype=np.float64)
    t = np.zeros(TEMPORAL) if temporal is None or np.asarray(temporal).shape != (TEMPORAL,) else np.asarray(temporal, dtype=np.float64)
    return np.concatenate([[1.0], m.std(axis=0), np.abs(np.diff(m, axis=0)).mean(axis=0), t])


def look(frames: np.ndarray) -> np.ndarray:
    """The look of a render for the style detector: the mean frame, unit length."""
    return _unit(np.asarray(frames, dtype=np.float64).mean(axis=0))


def match_features(r_look: np.ndarray, prompt: Optional[np.ndarray], refs: Optional[np.ndarray], asked: Optional[str],
                   got: str, styles: list[str]) -> np.ndarray:
    """What match sees: the render's look against the prompt and the references (element products and cosines), and
    the asked style against the style it got (one-hot pair, so 'asked realistic, got stylized' is its own feature)."""
    d = r_look.shape[0]
    zero = np.zeros(d)
    p = _unit(prompt) if prompt is not None and prompt.shape[0] == d else None
    q = _unit(refs) if refs is not None and refs.shape[0] == d else None
    n = len(styles)
    pair = np.zeros(n * n + 1)
    if asked in styles and got in styles:
        pair[styles.index(asked) * n + styles.index(got)] = 1.0
    else:
        pair[-1] = 1.0
    same = 1.0 if (asked is not None and asked == got) else 0.0
    return np.concatenate([
        r_look * p if p is not None else zero,
        r_look * q if q is not None else zero,
        [float(r_look @ p) if p is not None else 0.0, float(r_look @ q) if q is not None else 0.0,
         1.0 if p is not None else 0.0, 1.0 if q is not None else 0.0, same, 1.0 - same],
        pair,
    ])


# ------------------------------------------------------------------------------------------------ one head


@dataclass
class Head:
    """An ensemble of logistic scorers s(x) = w.x + b."""
    w: np.ndarray  # K x D
    b: np.ndarray  # K

    def raw(self, x: np.ndarray) -> np.ndarray:
        return x @ self.w.T + self.b  # N x K

    def score(self, x: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        s = _sigmoid(self.raw(np.atleast_2d(x)))
        return s.mean(axis=1), s.std(axis=1)

    def to_json(self) -> dict[str, Any]:
        return {"w": np.round(self.w, 6).tolist(), "b": np.round(self.b, 6).tolist()}

    @staticmethod
    def from_json(o: dict[str, Any]) -> "Head":
        return Head(np.asarray(o["w"], dtype=np.float64), np.asarray(o["b"], dtype=np.float64))


@dataclass
class Data:
    """Training rows for one head: pairs (xa, xb, y, weight) and singles (x, y, weight)."""
    pa: list[np.ndarray] = field(default_factory=list)
    pb: list[np.ndarray] = field(default_factory=list)
    py: list[float] = field(default_factory=list)
    pw: list[float] = field(default_factory=list)
    sx: list[np.ndarray] = field(default_factory=list)
    sy: list[float] = field(default_factory=list)
    sw: list[float] = field(default_factory=list)

    def pair(self, a: np.ndarray, b: np.ndarray, y: float, w: float) -> None:
        if w > 0:
            self.pa.append(a), self.pb.append(b), self.py.append(y), self.pw.append(w)

    def single(self, x: np.ndarray, y: float, w: float) -> None:
        if w > 0:
            self.sx.append(x), self.sy.append(y), self.sw.append(w)

    @property
    def size(self) -> int:
        return len(self.py) + len(self.sy)


def fit_head(data: Data, dim: int, cfg: dict[str, Any], rng: np.random.Generator) -> Head:
    """K bootstrap fits (Poisson weights) of the pairwise plus pointwise logistic loss, Adam, L2."""
    k = int(cfg["ensemble"])
    pa = np.array(data.pa).reshape(-1, dim)
    pb = np.array(data.pb).reshape(-1, dim)
    py, pw = np.array(data.py), np.array(data.pw)
    sx = np.array(data.sx).reshape(-1, dim)
    sy, sw = np.array(data.sy), np.array(data.sw)
    total = max(pw.sum() + sw.sum(), 1e-9)
    ws, bs = [], []
    for _ in range(k):
        bp = pw * rng.poisson(1.0, len(pw)) if k > 1 else pw
        bsw = sw * rng.poisson(1.0, len(sw)) if k > 1 else sw
        w = np.zeros(dim)
        b = 0.0
        m_w, v_w, m_b, v_b = np.zeros(dim), np.zeros(dim), 0.0, 0.0
        diff = pa - pb
        for t in range(1, int(cfg["steps"]) + 1):
            g_w = cfg["l2"] * w
            g_b = 0.0
            if len(py):
                e = (_sigmoid(diff @ w) - py) * bp
                g_w = g_w + diff.T @ e / total
            if len(sy):
                e = (_sigmoid(sx @ w + b) - sy) * bsw
                g_w = g_w + sx.T @ e / total
                g_b = float(e.sum() / total)
            m_w = 0.9 * m_w + 0.1 * g_w
            v_w = 0.999 * v_w + 0.001 * g_w * g_w
            m_b = 0.9 * m_b + 0.1 * g_b
            v_b = 0.999 * v_b + 0.001 * g_b * g_b
            c1, c2 = 1 - 0.9 ** t, 1 - 0.999 ** t
            w = w - cfg["lr"] * (m_w / c1) / (np.sqrt(v_w / c2) + 1e-8)
            b = b - cfg["lr"] * (m_b / c1) / (math.sqrt(v_b / c2) + 1e-8)
        ws.append(w)
        bs.append(b)
    return Head(np.array(ws), np.array(bs))


def fit_detector(x: np.ndarray, labels: list[str], cfg: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Softmax regression from a render's look to its style family. None when fewer than two families are known."""
    classes = sorted(set(labels))
    if len(classes) < 2:
        return {"classes": classes, "W": [[0.0] * x.shape[1]] if classes else [], "b": [0.0] if classes else []}
    y = np.array([classes.index(s) for s in labels])
    n, d = x.shape
    c = len(classes)
    counts = np.bincount(y, minlength=c).astype(np.float64)
    sample_w = (n / (c * counts))[y]  # balanced: a rare style is not drowned out
    W = np.zeros((c, d))
    b = np.zeros(c)
    onehot = np.eye(c)[y]
    for _ in range(300):
        z = x @ W.T + b
        z -= z.max(axis=1, keepdims=True)
        p = np.exp(z)
        p /= p.sum(axis=1, keepdims=True)
        e = (p - onehot) * sample_w[:, None] / n
        W -= 1.0 * (e.T @ x + cfg["l2"] * W)
        b -= 1.0 * e.sum(axis=0)
    return {"classes": classes, "W": np.round(W, 6).tolist(), "b": np.round(b, 6).tolist()}


def detect(detector: Optional[dict[str, Any]], x: np.ndarray) -> dict[str, float]:
    """Probability per style family; one known family is certain."""
    if not detector or not detector["classes"]:
        return {}
    classes = detector["classes"]
    if len(classes) == 1:
        return {classes[0]: 1.0}
    z = np.asarray(detector["W"]) @ x + np.asarray(detector["b"])
    p = np.exp(z - z.max())
    p /= p.sum()
    return {c: float(v) for c, v in zip(classes, p)}

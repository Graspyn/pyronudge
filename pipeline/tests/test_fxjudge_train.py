"""The judge's training round (spec 60) on synthetic embeddings: the attribution rule, the cap per user, the promotion
gate and the time a round takes."""
from __future__ import annotations

import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import pytest

from fxjudge.train import cap_weights, score, train

HERE = Path(__file__).parent
D = 16
STYLE = np.eye(D)[0]  # +: stylized, -: realistic
GOOD = np.eye(D)[1]  # quality, within either style
PROMPT = {"stylized": np.eye(D)[2] + 0.5 * STYLE, "realistic": np.eye(D)[3] - 0.5 * STYLE}


def unit(v: np.ndarray) -> np.ndarray:
    return v / np.linalg.norm(v)


class World:
    """Renders with a style, a true quality and a request; signals made from the true quality."""

    def __init__(self, seed: int = 0, dim: int = D) -> None:
        self.rng = np.random.default_rng(seed)
        self.dim = dim
        self.renders: list[dict] = []
        self.quality: dict[str, float] = {}
        self.signals: list[dict] = []
        self._n = 0

    def render(self, style: str, q: float, asked: str | None = None, look: np.ndarray | None = None) -> dict:
        self._n += 1
        rid = f"r{self._n}"
        if look is None:
            look = (1.0 if style == "stylized" else -1.0) * np.eye(self.dim)[0] * 1.5 + q * np.eye(self.dim)[1] \
                + self.rng.normal(0, 0.35, self.dim)
        frames = np.stack([unit(look + self.rng.normal(0, 0.05, self.dim)) for _ in range(5)])
        asked = asked or style
        prompt = PROMPT[asked] if self.dim == D else np.eye(self.dim)[2 if asked == "stylized" else 3]
        r = {"id": rid, "frames": frames.ravel().tolist(), "prompt": unit(prompt + self.rng.normal(0, 0.05, self.dim)).tolist(),
             "refs": None, "gotStyle": style, "askedStyle": asked, "askedFrom": "task", "_look": look}
        self.renders.append(r)
        self.quality[rid] = q
        return r

    def pick(self, a: dict, b: dict, user: str = "admin", held: bool = False, flip: bool = False) -> None:
        better = self.quality[a["id"]] > self.quality[b["id"]]
        if flip:
            better = not better
        self.signals.append({"user": user, "kind": "pick", "weight": 1.0, "render": a["id"], "other": b["id"],
                             "outcome": 1.0 if better else 0.0, "notAsked": False, "heldOut": held, "admin": user == "admin"})

    def single(self, r: dict, kind: str, outcome: float, user: str = "admin", weight: float = 1.0) -> None:
        self.signals.append({"user": user, "kind": kind, "weight": weight, "render": r["id"], "other": None,
                             "outcome": outcome, "notAsked": False, "heldOut": False, "admin": user == "admin"})

    def admin_picks(self, n: int, held_every: int = 3) -> None:
        by = {"stylized": [r for r in self.renders if r["gotStyle"] == "stylized"],
              "realistic": [r for r in self.renders if r["gotStyle"] == "realistic"]}
        for i in range(n):
            pool = by["stylized" if i % 2 else "realistic"]
            a, b = self.rng.choice(len(pool), 2, replace=False)
            self.pick(pool[a], pool[b], held=(i % held_every == 0))

    def dataset(self, signals: list[dict] | None = None, current: dict | None = None, open_to_all: bool = False) -> dict:
        rows = [{k: v for k, v in r.items() if not k.startswith("_")} for r in self.renders]
        return {"dim": self.dim, "embedModel": "synthetic", "renders": rows, "signals": signals if signals is not None else self.signals,
                "current": current, "openToAll": open_to_all, "config": {"ensemble": 3}}


def base_world(seed: int = 0) -> World:
    w = World(seed)
    for _ in range(40):
        w.render("stylized", float(w.rng.uniform(-1, 1)))
        w.render("realistic", float(w.rng.uniform(-1, 1)))
    w.admin_picks(300)
    return w


@pytest.mark.parametrize("style,other", [("stylized", "realistic"), ("realistic", "stylized")])
def test_wrong_style_rejections_only_lower_match(style: str, other: str) -> None:
    """Good effects of one style, liked when that style was asked, and the same looks deleted after requests for the
    other style: their quality does not drop (within 0.02), their match for the other style's requests does."""
    w = base_world()
    good = [r for r in w.renders if r["gotStyle"] == style and w.quality[r["id"]] > 0.3][:10]
    wrong = []
    for r in good:
        w.single(r, "rating", 1.0)
        wrong.append(w.render(style, w.quality[r["id"]], asked=other, look=r["_look"]))
    base_signals = list(w.signals)
    with_rejects = base_signals + [
        {"user": "admin", "kind": "deleted", "weight": 0.3, "render": x["id"], "other": None, "outcome": 0.0,
         "notAsked": False, "heldOut": False, "admin": True} for x in wrong
    ] + [
        {"user": "admin", "kind": "rating", "weight": 1.0, "render": x["id"], "other": None, "outcome": 0.0,
         "notAsked": False, "heldOut": False, "admin": True} for x in wrong
    ]
    before = train(w.dataset(base_signals))["model"]
    after = train(w.dataset(with_rejects))["model"]
    plain = lambda r: {k: v for k, v in r.items() if not k.startswith("_")}  # noqa: E731
    for r, x in zip(good, wrong):
        qb = score(before, plain(r))["quality"]["score"]
        qa = score(after, plain(r))["quality"]["score"]
        assert abs(qa - qb) <= 0.02, (qa, qb)
        # the same look under the other style's request: quality the same, match lower than before
        assert abs(score(after, plain(x))["quality"]["score"] - qb) <= 0.02
    mb = np.mean([score(before, plain(x))["match"]["score"] for x in wrong])
    ma = np.mean([score(after, plain(x))["match"]["score"] for x in wrong])
    assert ma < mb - 0.05, (ma, mb)
    # and lower than the match of the same effects for their own style's request
    assert ma < np.mean([score(after, plain(r))["match"]["score"] for r in good])


def test_in_style_rejections_lower_quality() -> None:
    w = base_world(1)
    bad = [r for r in w.renders if r["gotStyle"] == "stylized"][:10]
    before = train(w.dataset())["model"]
    for r in bad:
        w.single(r, "rating", 0.0)
    after = train(w.dataset())["model"]
    plain = lambda r: {k: v for k, v in r.items() if not k.startswith("_")}  # noqa: E731
    qb = np.mean([score(before, plain(r))["quality"]["score"] for r in bad])
    qa = np.mean([score(after, plain(r))["quality"]["score"] for r in bad])
    assert qa < qb - 0.02


def test_learns_quality_and_passes_the_gate() -> None:
    w = base_world(2)
    out = train(w.dataset())
    assert out["promote"] is True and out["reason"] == "first version"
    assert out["heldOut"]["accuracy"] > 0.8
    assert set(out["heldOut"]["perStyle"]) == {"stylized", "realistic"}
    assert out["model"]["detector"]["classes"] == ["realistic", "stylized"]
    s = score(out["model"], {k: v for k, v in w.renders[0].items() if not k.startswith("_")})
    assert 0 <= s["quality"]["score"] <= 1 and s["quality"]["uncertainty"] >= 0
    assert s["detected"] == w.renders[0]["gotStyle"] and s["confidence"] > 0.8


def test_gate_refuses_a_worse_version_trained_on_shuffled_labels() -> None:
    w = base_world(3)
    good = train(w.dataset())
    assert good["promote"]
    rng = np.random.default_rng(9)
    shuffled = []
    for s in w.signals:
        s = dict(s)
        if not s["heldOut"]:
            s["outcome"] = float(rng.integers(0, 2))
        shuffled.append(s)
    worse = train(w.dataset(shuffled, current=good["model"]))
    assert worse["promote"] is False
    assert "below the current" in worse["reason"] or "worse on" in worse["reason"]
    # and the good one against itself passes
    assert train(w.dataset(current=good["model"]))["promote"] is True


def test_one_flooding_user_cannot_move_the_model_more_than_the_cap() -> None:
    w = base_world(4)
    for u in range(10):
        for _ in range(20):
            pool = [r for r in w.renders if r["gotStyle"] == "stylized"]
            a, b = w.rng.choice(len(pool), 2, replace=False)
            w.pick(pool[a], pool[b], user=f"u{u}")
    honest = train(w.dataset(open_to_all=True))
    pool = [r for r in w.renders if r["gotStyle"] == "stylized"]
    flood = list(w.signals)
    for _ in range(5000):
        a, b = w.rng.choice(len(pool), 2, replace=False)
        better = w.quality[pool[a]["id"]] > w.quality[pool[b]["id"]]
        flood.append({"user": "flooder", "kind": "pick", "weight": 1.0, "render": pool[a]["id"], "other": pool[b]["id"],
                      "outcome": 0.0 if better else 1.0, "notAsked": False, "heldOut": False, "admin": False})
    flooded = train(w.dataset(flood, open_to_all=True))
    assert flooded["report"]["fairness"]["capped"] >= 1
    # the cap holds the damage to its share: held-out accuracy stays close
    assert flooded["heldOut"]["accuracy"] >= honest["heldOut"]["accuracy"] - 0.08
    # the cap itself
    f = cap_weights({"flooder": 5000.0, "a": 20.0, "b": 20.0}, fixed=1000.0, cap=0.05)
    total = 1000 + 5000 * f["flooder"] + 40
    assert 5000 * f["flooder"] <= 0.05 * total + 1e-6
    assert f["a"] == 1.0


def test_signals_from_others_wait_until_the_judge_is_open() -> None:
    w = base_world(5)
    pool = [r for r in w.renders if r["gotStyle"] == "stylized"]
    for _ in range(50):
        a, b = w.rng.choice(len(pool), 2, replace=False)
        w.pick(pool[a], pool[b], user="someone")
    closed = train(w.dataset())
    assert closed["signalsUsed"] == sum(1 for s in w.signals if s["admin"] and not s["heldOut"])
    assert closed["openToAll"] is True  # the admin-only model beats chance clearly
    opened = train(w.dataset(open_to_all=True))
    assert opened["signalsUsed"] == closed["signalsUsed"] + 50


def test_cli_train_and_score(tmp_path: Path) -> None:
    w = base_world(6)
    (tmp_path / "ds.json").write_text(json.dumps(w.dataset()))
    r = subprocess.run([sys.executable, "-m", "fxjudge", "train", "--in", str(tmp_path / "ds.json"), "--out", str(tmp_path / "m.json")],
                       cwd=HERE.parent, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    head = json.loads(r.stdout)
    assert head["promote"] is True and "model" not in head
    model = json.loads((tmp_path / "m.json").read_text())["model"]
    req = {"model": model, "renders": [{k: v for k, v in w.renders[0].items() if not k.startswith("_")}]}
    s = subprocess.run([sys.executable, "-m", "fxjudge", "score"], input=json.dumps(req), cwd=HERE.parent, capture_output=True, text=True)
    assert s.returncode == 0, s.stderr
    assert json.loads(s.stdout)["scores"][0]["quality"]["style"] == w.renders[0]["gotStyle"]


def test_ten_thousand_signals_train_in_minutes() -> None:
    """Spec: retraining on 10 000 signals finishes in under 10 minutes on a 4-core CPU (512-number CLIP vectors)."""
    w = World(7, dim=512)
    for _ in range(600):
        w.render("stylized", float(w.rng.uniform(-1, 1)))
        w.render("realistic", float(w.rng.uniform(-1, 1)))
    w.admin_picks(7000)
    rs = w.renders
    for i in range(3000):
        w.single(rs[i % len(rs)], "kept" if i % 2 else "rating", float(i % 3 == 0), user=f"u{i % 40}", weight=0.3)
    ds = w.dataset(open_to_all=True)
    ds["config"] = {}  # the real settings: 5 heads per ensemble
    t0 = time.time()
    out = train(ds)
    took = time.time() - t0
    print(f"10 000 signals: {took:.1f} s")
    assert took < 600
    assert out["heldOut"]["accuracy"] > 0.6


def motion_world(seed: int, with_clips: float = 1.0) -> World:
    """Renders whose quality barely shows in the five frames but clearly in motion: good ones fade smoothly, bad ones
    flicker. `with_clips` is the share of renders that have a clip."""
    w = World(seed)
    for i in range(60):
        q = float(w.rng.uniform(-1, 1))
        look = 1.5 * np.eye(D)[0] + 0.05 * q * np.eye(D)[1] + w.rng.normal(0, 0.35, D)
        r = w.render("stylized", q, look=look)
        if i / 60 < with_clips:
            flicker = (1 - q) / 2
            t = np.linspace(0, 1, 16)
            frames = np.stack([unit(look + np.eye(D)[4] * (1 - tt) + flicker * w.rng.normal(0, 0.6, D)) for tt in t])
            r["motion"] = frames.ravel().tolist()
            fade = np.exp(-3 * t) + flicker * w.rng.uniform(0, 1, 16)
            r["temporal"] = [*fade.tolist(), 0.1, 0.5 + 0.4 * q]
    w.admin_picks(0)
    pool = w.renders
    for i in range(400):
        a, b = w.rng.choice(len(pool), 2, replace=False)
        w.pick(pool[a], pool[b], held=(i % 3 == 0))
    return w


def test_motion_is_used_when_it_helps_and_both_accuracies_are_reported() -> None:
    w = motion_world(11)
    out = train(w.dataset())
    m = out["report"]["motion"]
    assert m["renders"] == 60 and m["used"] is True and out["model"]["motion"] is True
    assert m["heldOutWith"] > m["heldOutWithout"] + 0.1, m
    assert out["heldOut"]["accuracy"] == m["heldOutWith"]
    plain = lambda r: {k: v for k, v in r.items() if not k.startswith("_")}  # noqa: E731
    # a render without a clip still scores on a motion model
    bare = {k: v for k, v in plain(w.renders[0]).items() if k not in ("motion", "temporal")}
    s = score(out["model"], bare)
    assert 0 <= s["quality"]["score"] <= 1


def test_without_clips_the_model_stays_as_before() -> None:
    w = motion_world(12, with_clips=0.0)
    out = train(w.dataset())
    assert out["report"]["motion"] == {"renders": 0, "heldOutWithout": out["heldOut"]["accuracy"], "heldOutWith": None, "used": False}
    assert out["model"]["motion"] is False


def test_renders_with_and_without_clips_train_together() -> None:
    w = motion_world(13, with_clips=0.5)
    out = train(w.dataset())
    assert out["report"]["motion"]["renders"] == 30
    assert out["heldOut"]["accuracy"] is not None and out["promote"] is True

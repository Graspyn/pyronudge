"""Training round, promotion gate and scoring of the judge model (spec 60).

Input (one JSON file, written by the API): the renders with their frame vectors, the signals, the current model (or
null) and whether the judge is open to everyone's signals yet. Output: the new model and its numbers, and whether the
gate promotes it.

The held-out set is the admin's held-out picks: never trained on, only used to compare a new version with the current
one (pairwise accuracy, overall and per style family).
"""
from __future__ import annotations

import math
import time
from collections import defaultdict
from dataclasses import dataclass
from typing import Any, Optional

import numpy as np

from .model import (DEFAULTS, MOTION_FRAMES, NEGATIVE, TEMPORAL, Data, Head, detect, fit_detector, fit_head, look, match_features,
                    motion_features, render_features)

FORMAT = "fxjudge-model/1"


@dataclass
class R:
    id: str
    feat: np.ndarray
    look: np.ndarray
    prompt: Optional[np.ndarray]
    refs: Optional[np.ndarray]
    got: str
    asked: Optional[str]
    certainty: float = 1.0
    motion: Optional[np.ndarray] = None
    """motion_features() of the clip; zeros without one."""
    has_motion: bool = False

    def qf(self, with_motion: bool) -> np.ndarray:
        """What a quality head sees: the five frames, and the clip when the model uses motion."""
        return np.concatenate([self.feat, self.motion]) if with_motion and self.motion is not None else self.feat


def _vec(v: Any, d: int) -> Optional[np.ndarray]:
    if v is None:
        return None
    a = np.asarray(v, dtype=np.float64)
    return a if a.shape == (d,) else None


def load_renders(rows: list[dict[str, Any]], dim: int) -> dict[str, R]:
    out = {}
    for r in rows:
        frames = np.asarray(r["frames"], dtype=np.float64)
        if frames.size != 5 * dim:
            continue
        frames = frames.reshape(5, dim)
        out[r["id"]] = R(r["id"], render_features(frames), look(frames), _vec(r.get("prompt"), dim), _vec(r.get("refs"), dim),
                         r["gotStyle"], r.get("askedStyle"))
        motion = np.asarray(r["motion"], dtype=np.float64) if r.get("motion") is not None else None
        if motion is not None and motion.size == MOTION_FRAMES * dim:
            out[r["id"]].motion = motion_features(motion.reshape(MOTION_FRAMES, dim), _vec(r.get("temporal"), TEMPORAL), dim)
            out[r["id"]].has_motion = True
        else:
            out[r["id"]].motion = motion_features(None, None, dim)
        out[r["id"]].asked_from = r.get("askedFrom")  # type: ignore[attr-defined]
    return out


def attribute(s: dict[str, Any], rs: dict[str, R]) -> list[tuple[str, str, float]]:
    """What a signal teaches: a list of (head, how, weight factor), head 'quality' or 'match', how 'pair' or 'single'.

    The rule (spec 60): a negative signal on an effect whose style is not the asked one counts only against match. A
    negative signal in the asked style counts against quality. "Not what I asked for" is about match only. Positive
    signals teach both. Pairs of one style teach quality, pairs across styles teach match. The detector's doubt about
    the effect's style weighs a style-dependent decision down instead of guessing.
    """
    r = rs[s["render"]]
    if s["kind"] == "skip_style":
        return []
    if s.get("other"):
        o = rs[s["other"]]
        if r.got == o.got:
            return [("quality", "pair", 1.0)]
        return [("match", "pair", min(r.certainty, o.certainty))]
    negative = s["outcome"] < NEGATIVE
    if s.get("notAsked"):
        return [("match", "single", 1.0)]
    if r.asked is not None and r.asked != r.got:
        if negative:
            return [("match", "single", r.certainty)]
        return [("quality", "single", 1.0), ("match", "single", 1.0)]
    if negative:
        return [("quality", "single", r.certainty)]
    return [("quality", "single", 1.0), ("match", "single", 1.0)]


def cap_weights(per_user: dict[str, float], fixed: float, cap: float) -> dict[str, float]:
    """Scales each user down so no one is more than `cap` of the round. `fixed` (the admin's signals) is not capped.
    Solves T = fixed + sum(min(W_u, cap * T)) by iteration; answers the factor per user."""
    total = fixed + sum(per_user.values())
    if total <= 0:
        return {u: 1.0 for u in per_user}
    t = total
    for _ in range(200):
        nt = fixed + sum(min(w, cap * t) for w in per_user.values())
        if abs(nt - t) < 1e-9 * max(1.0, t):
            t = nt
            break
        t = nt
    return {u: (min(w, cap * t) / w if w > 0 else 1.0) for u, w in per_user.items()}


class Trainer:
    def __init__(self, ds: dict[str, Any]) -> None:
        self.cfg = {**DEFAULTS, **(ds.get("config") or {})}
        self.rng = np.random.default_rng(int(self.cfg["seed"]))
        self.dim = int(ds["dim"])
        self.embed_model = ds["embedModel"]
        self.rs = load_renders(ds["renders"], self.dim)
        self.styles = sorted({r.got for r in self.rs.values()} | {r.asked for r in self.rs.values() if r.asked})
        self.signals = [s for s in ds["signals"] if s["render"] in self.rs and (not s.get("other") or s["other"] in self.rs)]
        self.open = bool(ds.get("openToAll"))
        self.current = ds.get("current")
        self.report: dict[str, Any] = {}
        self.with_motion = False

    # -- style
    def styles_and_certainty(self) -> None:
        rs = list(self.rs.values())
        self.detector = fit_detector(np.array([r.look for r in rs]).reshape(-1, self.dim), [r.got for r in rs], self.cfg)
        sure = float(self.cfg["detector_sure"])
        disagree = 0
        for r in rs:
            p = detect(self.detector, r.look)
            r.certainty = p.get(r.got, 1.0) if len(p) > 1 else 1.0
            if len(p) > 1 and max(p, key=p.get) != r.got:  # type: ignore[arg-type]
                disagree += 1
            # the references' detected style is the asked style when nothing more direct said one
            if getattr(r, "asked_from", None) == "style_pack" and r.refs is not None and len(p) > 1:
                pr = detect(self.detector, r.refs)
                top = max(pr, key=pr.get)  # type: ignore[arg-type]
                if pr[top] >= sure:
                    r.asked = top
        self.report["detector"] = {"classes": self.detector["classes"] if self.detector else [], "disagreesWithPack": disagree}

    # -- features
    def mf(self, r: R) -> np.ndarray:
        return match_features(r.look, r.prompt, r.refs, r.asked, r.got, self.styles)

    def build(self, signals: list[dict[str, Any]], factor: dict[str, float]) -> tuple[dict[str, Data], Data]:
        quality: dict[str, Data] = defaultdict(Data)
        match = Data()
        for s in signals:
            r = self.rs[s["render"]]
            o = self.rs.get(s.get("other") or "")
            base = float(s["weight"]) * factor.get(s["user"], 1.0)
            for head, how, f in attribute(s, self.rs):
                w = base * f
                y = float(s["outcome"])
                if head == "quality":
                    d = quality[r.got]
                    if how == "pair" and o is not None:
                        d.pair(r.qf(self.with_motion), o.qf(self.with_motion), y, w)
                    else:
                        d.single(r.qf(self.with_motion), y, w)
                else:
                    if how == "pair" and o is not None:
                        match.pair(self.mf(r), self.mf(o), y, w)
                    else:
                        match.single(self.mf(r), y, w)
        return quality, match

    def fit(self, signals: list[dict[str, Any]], factor: dict[str, float], ensemble: Optional[int] = None) -> dict[str, Any]:
        cfg = {**self.cfg, **({"ensemble": ensemble} if ensemble else {})}
        quality, match = self.build(signals, factor)
        qdim = len(next(iter(self.rs.values())).qf(self.with_motion)) if self.rs else 2 * self.dim
        heads = {st: fit_head(d, qdim, cfg, self.rng) for st, d in quality.items() if d.size}
        mdim = len(self.mf(next(iter(self.rs.values())))) if self.rs else 0
        mhead = fit_head(match, mdim, cfg, self.rng) if match.size else None
        return {"quality": heads, "match": mhead, "counts": {st: d.size for st, d in quality.items()}, "matchCount": match.size}

    # -- fairness
    def fairness(self, train: list[dict[str, Any]]) -> dict[str, float]:
        """Factors per user: weighed down when their picks disagree with the admin-trained anchor far more than chance,
        then capped to a share of the round."""
        admin = [s for s in train if s.get("admin")]
        others = [s for s in train if not s.get("admin")]
        factor: dict[str, float] = {}
        if not others:
            return factor
        keep, self.with_motion = self.with_motion, False
        anchor = self.fit(admin, {}, ensemble=1)["quality"] if admin else {}
        self.with_motion = keep
        by_user: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for s in others:
            by_user[s["user"]].append(s)
        down = []
        for u, ss in by_user.items():
            agree = n = 0
            for s in ss:
                if not s.get("other") or s["outcome"] == 0.5:
                    continue
                a, b = self.rs[s["render"]], self.rs[s["other"]]
                h = anchor.get(a.got)
                if a.got != b.got or h is None:
                    continue
                pa, pb = h.raw(a.qf(False)[None])[0].mean(), h.raw(b.qf(False)[None])[0].mean()
                agree += int((pa > pb) == (s["outcome"] > 0.5))
                n += 1
            if n >= int(self.cfg["disagree_min"]):
                z = (agree / n - 0.5) / math.sqrt(0.25 / n)
                if z < float(self.cfg["disagree_z"]):
                    factor[u] = float(self.cfg["disagree_weight"])
                    down.append(u)
        per_user = {u: sum(float(s["weight"]) for s in ss) * factor.get(u, 1.0) for u, ss in by_user.items()}
        fixed = sum(float(s["weight"]) for s in admin)
        capped = cap_weights(per_user, fixed, float(self.cfg["user_cap"]))
        for u, c in capped.items():
            factor[u] = factor.get(u, 1.0) * c
        self.report["fairness"] = {"users": len(by_user), "weighedDown": len(down), "capped": sum(1 for c in capped.values() if c < 0.999)}
        return factor

    # -- evaluation
    def held_pairs(self) -> list[tuple[R, R, float]]:
        out = []
        for s in self.signals:
            if not s.get("heldOut") or not s.get("other") or s["kind"] != "pick" or s["outcome"] == 0.5:
                continue
            a, b = self.rs[s["render"]], self.rs[s["other"]]
            if a.got == b.got:
                out.append((a, b, float(s["outcome"])))
        return out

    @staticmethod
    def accuracy(heads: dict[str, Head], pairs: list[tuple[R, R, float]], with_motion: bool = False) -> dict[str, Any]:
        per: dict[str, list[int]] = defaultdict(list)
        for a, b, y in pairs:
            h = heads.get(a.got)
            if h is None:
                per[a.got].append(0)  # a style the model cannot score counts as wrong
                continue
            sa, sb = h.raw(a.qf(with_motion)[None])[0].mean(), h.raw(b.qf(with_motion)[None])[0].mean()
            per[a.got].append(int((sa > sb) == (y > 0.5)))
        allv = [v for vs in per.values() for v in vs]
        return {
            "accuracy": (sum(allv) / len(allv)) if allv else None,
            "pairs": len(allv),
            "perStyle": {st: sum(v) / len(v) for st, v in per.items()},
            "perStyleCount": {st: len(v) for st, v in per.items()},
        }

    def gate(self, new: dict[str, Any], cur: Optional[dict[str, Any]]) -> tuple[bool, str]:
        if new["accuracy"] is None:
            return False, "no held-out picks yet: rate pairs on /judge first"
        if cur is None:
            if new["accuracy"] < 0.5:
                return False, f"held-out accuracy {new['accuracy']:.3f} is below chance"
            return True, "first version"
        if cur["accuracy"] is not None and new["accuracy"] < cur["accuracy"]:
            return False, f"held-out accuracy {new['accuracy']:.3f} is below the current {cur['accuracy']:.3f}"
        tol = float(self.cfg["per_style_tolerance"])
        for st, acc in cur.get("perStyle", {}).items():
            if cur["perStyleCount"].get(st, 0) < int(self.cfg["min_per_style"]):
                continue
            mine = new["perStyle"].get(st)
            if mine is None or mine < acc - tol:
                return False, f"worse on {st}: {0 if mine is None else mine:.3f} against {acc:.3f}"
        return True, "at least as good on the held-out set and on every style"

    # -- the round
    def run(self) -> dict[str, Any]:
        t0 = time.time()
        self.styles_and_certainty()
        train = [s for s in self.signals if not s.get("heldOut") and (s.get("admin") or self.open)]
        factor = self.fairness(train)
        held = self.held_pairs()
        # without the clips, and (when some renders have one) with them; the better one on the held-out set is used
        self.with_motion = False
        fitted = self.fit(train, factor)
        new = self.accuracy(fitted["quality"], held)
        clips = sum(1 for r in self.rs.values() if r.has_motion)
        motion_report: dict[str, Any] = {"renders": clips, "heldOutWithout": new["accuracy"], "heldOutWith": None, "used": False}
        if clips:
            self.with_motion = True
            fitted_m = self.fit(train, factor)
            new_m = self.accuracy(fitted_m["quality"], held, True)
            motion_report["heldOutWith"] = new_m["accuracy"]
            if new_m["accuracy"] is not None and (new["accuracy"] is None or new_m["accuracy"] >= new["accuracy"]):
                fitted, new = fitted_m, new_m
                motion_report["used"] = True
            else:
                self.with_motion = False
        self.report["motion"] = motion_report
        cur_heads = None
        if self.current and self.current.get("embedModel") == self.embed_model and self.current.get("dim") == self.dim:
            cur_heads = {st: Head.from_json(h) for st, h in self.current["quality"].items()}
        cur = self.accuracy(cur_heads, held, bool(self.current.get("motion"))) if cur_heads is not None and self.current else None
        promote, reason = self.gate(new, cur)
        acc = new["accuracy"]
        open_now = self.open or (promote and acc is not None and new["pairs"] >= int(self.cfg["open_min_pairs"])
                                 and acc >= float(self.cfg["open_threshold"]))
        model = {
            "format": FORMAT,
            "embedModel": self.embed_model,
            "dim": self.dim,
            "styles": self.styles,
            "quality": {st: h.to_json() for st, h in fitted["quality"].items()},
            "match": fitted["match"].to_json() if fitted["match"] else None,
            "detector": self.detector,
            "motion": self.with_motion,
        }
        return {
            "model": model,
            "promote": promote,
            "reason": reason,
            "openToAll": open_now,
            "heldOut": new,
            "current": cur,
            "signalsUsed": len(train),
            "counts": fitted["counts"],
            "matchCount": fitted["matchCount"],
            "report": self.report,
            "seconds": round(time.time() - t0, 2),
        }


def train(ds: dict[str, Any]) -> dict[str, Any]:
    return Trainer(ds).run()


# ------------------------------------------------------------------------------------------------ scoring


def score(model: dict[str, Any], render: dict[str, Any]) -> dict[str, Any]:
    """Both scores of one render with their uncertainty, and the detected style. A style the model has no quality head
    for answers quality null."""
    d = int(model["dim"])
    rs = load_renders([render], d)
    if render["id"] not in rs:
        raise ValueError(f"the render has no {d}-number frame vectors of {model['embedModel']}")
    r = rs[render["id"]]
    p = detect(model.get("detector"), r.look)
    detected = max(p, key=p.get) if p else None  # type: ignore[arg-type]
    out: dict[str, Any] = {"gotStyle": r.got, "detected": detected, "confidence": p.get(detected, None) if detected else None}
    q = model["quality"].get(r.got)
    if q:
        m, sd = Head.from_json(q).score(r.qf(bool(model.get("motion"))))
        out["quality"] = {"score": round(float(m[0]), 4), "uncertainty": round(float(sd[0]), 4), "style": r.got}
    else:
        out["quality"] = None
    asked = render.get("askedStyle")
    if model.get("match"):
        x = match_features(r.look, r.prompt, r.refs, asked, r.got, model["styles"])
        m, sd = Head.from_json(model["match"]).score(x)
        out["match"] = {"score": round(float(m[0]), 4), "uncertainty": round(float(sd[0]), 4), "askedStyle": asked}
    else:
        out["match"] = None
    return out

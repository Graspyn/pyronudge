"""Command line: python -m fxjudge <command>. Every command prints one JSON object on stdout; an error exits with
code 2 and {"error": "..."} on stderr.

  embed     reads {"images": [paths], "texts": [strings]} on stdin, answers the vectors
  describe  which embedder would run and why
  fetch     downloads the CLIP model files (once, about 150 MB)
  train     one training round from a dataset file: the new model, its held-out numbers and the gate's answer
  score     both scores of renders with a model
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Optional, Sequence

from . import embed, train


def _round(rows: Any) -> list[list[float]]:
    return [[round(float(x), 6) for x in r] for r in rows]


def _embed(a: argparse.Namespace) -> dict[str, Any]:
    req = json.load(sys.stdin)
    images = [str(p) for p in req.get("images", [])]
    texts = [str(t) for t in req.get("texts", [])]
    e = embed.make_embedder(a.backend, Path(a.model_dir))
    out: dict[str, Any] = {"model": e.name, "dim": e.dim, "images": _round(e.images(images))}
    out["texts"] = _round(e.texts(texts)) if (texts and e.has_text) else None
    return out


def _describe(a: argparse.Namespace) -> dict[str, Any]:
    return embed.describe(a.backend, Path(a.model_dir))


def _fetch(a: argparse.Namespace) -> dict[str, Any]:
    got = embed.fetch_clip(Path(a.model_dir))
    return {"model": embed.CLIP_NAME, "dir": a.model_dir, "downloaded": got, "licence": embed.CLIP_LICENCE}


def _read(path: str) -> Any:
    if path == "-":
        return json.load(sys.stdin)
    with open(path) as f:
        return json.load(f)


def _write(path: str, out: dict[str, Any]) -> dict[str, Any]:
    """Big answers go to a file; stdout then only says where."""
    if path == "-":
        return out
    with open(path, "w") as f:
        json.dump(out, f)
    return {"out": path, **{k: v for k, v in out.items() if k != "model"}}


def _train(a: argparse.Namespace) -> dict[str, Any]:
    return _write(a.out, train.train(_read(a.inp)))


def _score(a: argparse.Namespace) -> dict[str, Any]:
    req = _read(a.inp)
    return {"scores": [train.score(req["model"], r) for r in req["renders"]]}


def main(argv: Optional[Sequence[str]] = None) -> int:
    p = argparse.ArgumentParser(prog="fxjudge")
    sub = p.add_subparsers(dest="cmd", required=True)
    for name, fn in (("embed", _embed), ("describe", _describe), ("fetch", _fetch)):
        s = sub.add_parser(name)
        s.add_argument("--model-dir", default="models/clip")
        if name != "fetch":
            s.add_argument("--backend", default="auto", choices=["auto", "clip", "basic"])
        s.set_defaults(fn=fn)
    t = sub.add_parser("train")
    t.add_argument("--in", dest="inp", default="-", help="the dataset (JSON file, - for stdin)")
    t.add_argument("--out", default="-", help="where the new model and its numbers go (- for stdout)")
    t.set_defaults(fn=_train)
    sc = sub.add_parser("score")
    sc.add_argument("--in", dest="inp", default="-", help="{model, renders} (JSON file, - for stdin)")
    sc.set_defaults(fn=_score)
    a = p.parse_args(argv)
    try:
        out = a.fn(a)
    except Exception as err:  # noqa: BLE001 - the caller reads the message
        print(json.dumps({"error": str(err)}), file=sys.stderr)
        return 2
    print(json.dumps(out))
    return 0

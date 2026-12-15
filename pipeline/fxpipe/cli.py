"""Command line: python -m fxpipe <command> ... Every command prints one JSON object on stdout. A picture the pipeline
cannot use exits with code 2 and {"error": "..."} on stderr; wrong arguments exit with code 2 from argparse."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Optional, Sequence

import numpy as np
from PIL import Image

from . import arc, bake3d, edit, calibrate, flipbook, library, preview, procedural, prompts, shapes, sim3d, texture
from .common import FxPipeError, as_array, load_rgb, load_rgba, parse_size

#: the repository root (pipeline/fxpipe/cli.py -> ../..)
_ROOT = Path(__file__).resolve().parents[2]


def _texture(a: argparse.Namespace) -> dict[str, Any]:
    kind = a.kind
    if kind not in texture.KINDS:
        raise FxPipeError(f'unknown texture kind "{kind}" (use one of {", ".join(texture.KINDS)})')
    s = texture.KINDS[kind]
    raw = load_rgb(a.inp)
    out = Path(a.out)
    vlo = s.vlo if a.vlo is None else a.vlo
    vhi = s.vhi if a.vhi is None else a.vhi
    if not (0 <= vlo < vhi <= 1):
        raise FxPipeError("vlo and vhi must satisfy 0 <= vlo < vhi <= 1")
    info: dict[str, Any] = {"kind": kind}
    if kind == "crescent":
        size = parse_size(a.size)[0] if a.size else s.size[0]
        r = arc.prep_crescent(raw, size, vlo, vhi)
        img = r.image
        info.update(bg="black", vlo=vlo, vhi=vhi, arc=r.info)
    else:
        size_wh = parse_size(a.size) if a.size else s.size
        crop = s.crop if a.crop is None else a.crop
        res = texture.to_texture(raw, bg=a.bg or s.bg, size=size_wh, vlo=vlo, vhi=vhi, crop=crop, rotate=a.rotate)
        img = res.image
        if a.solid:
            img = texture.fill_solid(img)
        if a.target:
            img = calibrate.calibrate(as_array(img), load_rgba(a.target))
            info["calibrated_to"] = Path(a.target).name
        elif a.frame:
            img = texture.frame_motif(img)
        info.update(bg=res.bg, vlo=res.vlo, vhi=res.vhi, **res.info)
    if not texture.has_content(img):
        raise FxPipeError("nothing was left after removing the background: the picture needs one element on a flat "
                          "black or magenta background")
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out)
    info.update(out=str(out), width=img.width, height=img.height, check=texture.check_texture(raw, kind))
    if a.preview:
        preview.texture_on_plates(img).save(a.preview)
        info["preview"] = a.preview
    return info


def _flipbook(a: argparse.Namespace) -> dict[str, Any]:
    raw = load_rgb(a.inp)
    o = flipbook.FlipbookOptions(
        kind=a.kind, mode=a.mode, grid=a.grid, encode=a.encode, seed=a.seed, frames=a.frames, cell=a.cell, fit=a.fit,
        stabilize=a.stabilize, keep_rise=a.keep_rise, inbetween=a.inbetween, warp=a.warp, keep_frames=a.keep_frames,
        tail=a.tail, bands=a.bands,
    )
    r = flipbook.make_flipbook(raw, o)
    d = Path(a.out_dir)
    d.mkdir(parents=True, exist_ok=True)
    base = d / a.name
    r.sheet.save(f"{base}.png")
    preview.flipbook_strip(r.cells).save(f"{base}_preview.png")
    preview.save_webp(preview.flipbook_webp(r.cells), f"{base}_preview.webp")
    meta = dict(name=a.name, **r.meta, sheet=f"{base}.png", preview=f"{base}_preview.png", webp=f"{base}_preview.webp")
    with open(f"{base}.json", "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=1)
    return meta


def _bake3d(a: argparse.Namespace) -> dict[str, Any]:
    if a.describe:
        return bake3d.describe()
    if not bake3d.available():
        raise bake3d.Bake3dUnavailable(bake3d.INSTALL_HINT)
    if not a.out:
        raise FxPipeError("--out is required")
    params: dict[str, Any] = {}
    if a.params:
        text = a.params if a.params.lstrip().startswith("{") else None
        try:
            if text is None:
                text = Path(a.params).read_text(encoding="utf-8")
            params = json.loads(text)
        except (OSError, ValueError) as e:
            raise FxPipeError(f"--params must be a JSON object or a file with one ({e})") from e
        if not isinstance(params, dict):
            raise FxPipeError("--params must be a JSON object")
    o = bake3d.Bake3dOptions(kind=a.kind, seed=a.seed, frames=a.frames, res=a.res, grid=a.grid, cell=a.cell,
                             anchor=a.anchor, params=params, timeout=a.timeout)
    r = bake3d.bake3d(o)
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    r.sheet.save(out)
    meta = dict(r.meta, out=str(out))
    if a.preview:
        preview.flipbook_strip(r.cells).save(a.preview)
        meta["preview"] = a.preview
    if a.webp:
        preview.save_webp(preview.flipbook_webp(r.cells), a.webp)
        meta["webp"] = a.webp
    return meta


def _celfb(a: argparse.Namespace) -> dict[str, Any]:
    from . import celfb

    if a.describe:
        return celfb.describe()
    if not a.out:
        raise FxPipeError("--out is required (the sheet, PNG)")
    im = celfb.make(a.kind, a.seed, a.cell, a.cols)
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    im.save(out)
    info: dict[str, Any] = {"kind": a.kind, "seed": a.seed, "grid": [a.cols, a.cols], "frames": a.cols * a.cols,
                            "cell": a.cell, "anchor": celfb.KINDS[a.kind][2], "out": str(out)}
    if a.preview:
        a8 = np.asarray(im, np.float32) / 255
        c = a.cell
        cells = [a8[(i // a.cols) * c:(i // a.cols + 1) * c, (i % a.cols) * c:(i % a.cols + 1) * c][..., [0, 3]]
                 for i in range(a.cols * a.cols)]
        preview.flipbook_strip(cells, 16).save(a.preview)
        info["preview"] = a.preview
    return info


def _sim3d(a: argparse.Namespace) -> dict[str, Any]:
    if a.describe:
        return sim3d.describe()
    if not a.out:
        raise FxPipeError("--out is required (the sheet, PNG)")
    params: dict[str, Any] = {}
    if a.params:
        src = Path(a.params)
        try:
            params = json.loads(src.read_text() if src.exists() else a.params)
        except ValueError as e:
            raise FxPipeError("--params must be a JSON object or a file holding one") from e
        if not isinstance(params, dict):
            raise FxPipeError("--params must be a JSON object")
    r = sim3d.simulate(a.kind, a.seed, a.style, grid=a.grid, frames=a.frames, cell=a.cell, params=params)
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    r.sheet.save(out)
    stem = out.with_suffix("")
    r.normals.save(f"{stem}_n.png")
    r.motion.save(f"{stem}_mv.png")
    info = dict(r.info, out=str(out), normals=f"{stem}_n.png", motion=f"{stem}_mv.png")
    if a.preview:
        a8 = np.asarray(r.sheet, np.float32) / 255
        c = a8.shape[0] // 8
        cells = [a8[(i // 8) * c:(i // 8 + 1) * c, (i % 8) * c:(i % 8 + 1) * c][..., [0, 3]] for i in range(a.frames)]
        preview.flipbook_strip(cells, 16).save(a.preview)
        info["preview"] = a.preview
    return info


def _shapes(a: argparse.Namespace) -> dict[str, Any]:
    if a.describe:
        return {"shapes": {k: {"what": v.what, "cells": v.cells, "tags": list(v.tags)} for k, v in shapes.SHAPES.items()},
                "styles": list(shapes.STYLES), "grid": [shapes.COLS, shapes.COLS]}
    if not a.out:
        raise FxPipeError("--out is required (the sheet, PNG)")
    im = shapes.make_sheet(a.shape, a.style, a.seed, a.cell)
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    im.save(a.out)
    return {"shape": a.shape, "style": a.style, "seed": a.seed, "grid": [shapes.COLS, shapes.COLS],
            "cells": shapes.SHAPES[a.shape].cells, "out": a.out, "width": im.width, "height": im.height}


def _library(a: argparse.Namespace) -> dict[str, Any]:
    return library.build(Path(a.manifest), Path(a.tex), only=a.only, force=a.force)


def _unwrap(a: argparse.Namespace) -> dict[str, Any]:
    r = arc.unwrap_arc(load_rgb(a.inp), parse_size(a.size), flip=a.flip, rin=a.rin, rout=a.rout, vlo=a.vlo, vhi=a.vhi,
                       edge=a.edge)
    r.image.save(a.out)
    return dict(out=a.out, **r.info)


def _calibrate(a: argparse.Namespace) -> dict[str, Any]:
    img = calibrate.calibrate(load_rgba(a.inp), load_rgba(a.target))
    img.save(a.out)
    return dict(out=a.out, width=img.width, height=img.height)


def _prompt(a: argparse.Namespace) -> dict[str, Any]:
    if a.what == "texture":
        return prompts.texture_prompt(a.text or "", a.kind, a.look, [f for f in a.fix.split(",") if f])
    return prompts.flipbook_prompt(a.kind, a.mode, layout=a.layout, story=a.text or "", seed=a.seed,
                                   variation=a.variation)


def _edit(a: argparse.Namespace) -> dict[str, Any]:
    try:
        edits = json.loads(a.edits)
    except json.JSONDecodeError as e:
        raise FxPipeError("edits must be a JSON list") from e
    if not isinstance(edits, list):
        raise FxPipeError("edits must be a JSON list")
    img = edit.edit_texture(Image.open(a.inp).convert("RGBA"), edits)
    if not texture.has_content(img):
        raise FxPipeError("nothing is left after these edits: try smaller numbers")
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out)
    return dict(out=str(out), width=img.width, height=img.height, edits=len(edits))


def _procedural(a: argparse.Namespace) -> dict[str, Any]:
    im = procedural.paint(a.kind, a.seed, a.text or "", a.size)
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    im.save(out)
    return dict(out=str(out), kind=a.kind, seed=a.seed, width=im.width, height=im.height,
                background="magenta" if a.kind in procedural.MAGENTA_KINDS else "black")


def _brief(a: argparse.Namespace) -> dict[str, Any]:
    return prompts.brief(a.kind, a.mode, a.text or "", a.layout)


def _compare(a: argparse.Namespace) -> dict[str, Any]:
    with open(a.rows, encoding="utf-8") as f:
        rows = json.load(f)
    sheet = preview.compare_sheet([(r["caption"], Image.open(r["raw"]), Image.open(r["texture"])) for r in rows])
    sheet.save(a.out)
    return dict(out=a.out, rows=len(rows))


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="fxpipe", description="Generated pictures -> engine textures and flipbooks")
    sub = ap.add_subparsers(dest="cmd", required=True)

    t = sub.add_parser("texture", help="raw picture -> engine texture (RGB = ramp value, A = alpha)")
    t.add_argument("inp")
    t.add_argument("out")
    t.add_argument("--kind", default="glow", help="glow, strip, smoke, opaque, decal, crescent")
    t.add_argument("--bg", choices=["auto", "black", "magenta"], default=None, help="default: the kind's")
    t.add_argument("--size", default="", help="WxH, default: the kind's")
    t.add_argument("--vlo", type=float, default=None)
    t.add_argument("--vhi", type=float, default=None)
    t.add_argument("--crop", dest="crop", action="store_true", default=None, help="crop to the content (+4%% margin)")
    t.add_argument("--no-crop", dest="crop", action="store_false")
    t.add_argument("--rotate", type=float, default=0.0)
    t.add_argument("--solid", action="store_true", help="fill enclosed see-through holes")
    t.add_argument("--target", default="", help="calibrate against the texture this one replaces")
    t.add_argument("--frame", action="store_true", help="crop to the content and centre it in a square")
    t.add_argument("--preview", default="", help="also write the result on a dark and a bright plate")
    t.set_defaults(fn=_texture)

    f = sub.add_parser("flipbook", help="picture (a drawn grid or one still) -> 8 x 8 flipbook sheet")
    f.add_argument("inp")
    f.add_argument("out_dir")
    f.add_argument("--name", default="flipbook")
    f.add_argument("--kind", default="burst", choices=sorted(flipbook.KINDS))
    f.add_argument("--mode", default="sheet", choices=["sheet", "animate"])
    f.add_argument("--grid", default="", help="force the grid of the picture, COLSxROWS (default: detect)")
    f.add_argument("--encode", default="", choices=["", "fire", "smoke", "glow"])
    f.add_argument("--seed", type=int, default=1)
    f.add_argument("--frames", type=int, default=64)
    f.add_argument("--cell", type=int, default=256)
    f.add_argument("--fit", type=float, default=0.12)
    f.add_argument("--stabilize", type=float, default=0.8)
    f.add_argument("--keep_rise", type=float, default=0.5)
    f.add_argument("--inbetween", default="flow", choices=["flow", "blend", "hold"])
    f.add_argument("--warp", type=float, default=1.0)
    f.add_argument("--keep_frames", type=int, default=0)
    f.add_argument("--tail", default="auto", choices=["auto", "keep", "force"])
    f.add_argument("--bands", type=int, default=0)
    f.set_defaults(fn=_flipbook)

    b = sub.add_parser("bake3d", help="3D flipbook rendered with Blender (needs pipeline/requirements-3d.txt)")
    b.add_argument("--describe", action="store_true", help="print the kinds and parameters (works without Blender)")
    b.add_argument("--kind", default="burst", choices=list(bake3d.KINDS))
    b.add_argument("--seed", type=int, default=1)
    b.add_argument("--out", default="", help="the sheet (PNG)")
    b.add_argument("--frames", type=int, default=64, help="frames rendered; the sheet samples grid x grid of them")
    b.add_argument("--res", type=int, default=512, help="render size of one frame in px")
    b.add_argument("--grid", type=int, default=8)
    b.add_argument("--cell", type=int, default=256)
    b.add_argument("--anchor", default="", choices=["", "center", "bottom"], help="default: the kind's")
    b.add_argument("--params", default="", help="JSON object or file overriding the kind's parameters (see --describe)")
    b.add_argument("--preview", default="", help="also write a strip of 16 frames (fire palette, dark plate)")
    b.add_argument("--webp", default="", help="also write a small looping animated WebP")
    b.add_argument("--timeout", type=float, default=bake3d.DEFAULT_TIMEOUT_S, help="seconds before the bake is stopped")
    b.set_defaults(fn=_bake3d)

    sm = sub.add_parser("sim3d", help="simulated flipbook (grid fluid or particle splash) with normal and motion sheets")
    sm.add_argument("--describe", action="store_true", help="print the kinds and parameters")
    sm.add_argument("--kind", default="explosion", choices=list(sim3d.KINDS))
    sm.add_argument("--style", default="realistic", choices=list(sim3d.STYLES))
    sm.add_argument("--seed", type=int, default=1)
    sm.add_argument("--out", default="", help="the sheet (PNG); <out>_n.png and <out>_mv.png are written next to it")
    sm.add_argument("--grid", type=int, default=96, help="simulation cells across (32 to 192; time grows with the cube)")
    sm.add_argument("--frames", type=int, default=64)
    sm.add_argument("--cell", type=int, default=256)
    sm.add_argument("--params", default="", help="JSON object or file overriding the kind's parameters (see --describe)")
    sm.add_argument("--preview", default="", help="also write a strip of frames")
    sm.set_defaults(fn=_sim3d)

    cf = sub.add_parser("celfb", help="cel flipbook for the anime look: fire tongues, water ribbon, wind swirl, electric "
                                      "burst, petal or leaf swirl (flat tone steps, spec 93b)")
    cf.add_argument("--describe", action="store_true", help="print the kinds")
    cf.add_argument("--kind", default="fire_burst", choices=["fire_burst", "fire_loop", "fire_pop", "splash", "water_ribbon", "wind_swirl",
                                                              "electric_burst", "petal_swirl", "leaf_swirl"])
    cf.add_argument("--seed", type=int, default=1)
    cf.add_argument("--cell", type=int, default=128)
    cf.add_argument("--cols", type=int, default=8)
    cf.add_argument("--out", default="")
    cf.add_argument("--preview", default="", help="also write a strip of frames")
    cf.set_defaults(fn=_celfb)

    sh = sub.add_parser("shapes", help="4 x 4 sheet of particle shapes (sparks, rocks, shards, embers, leaves, arcs ...)")
    sh.add_argument("--describe", action="store_true")
    sh.add_argument("--shape", default="spark", choices=list(shapes.SHAPES))
    sh.add_argument("--style", default="realistic", choices=list(shapes.STYLES))
    sh.add_argument("--seed", type=int, default=1)
    sh.add_argument("--cell", type=int, default=128)
    sh.add_argument("--out", default="")
    sh.set_defaults(fn=_shapes)

    u = sub.add_parser("unwrap", help="painted crescent -> straight slash strip")
    u.add_argument("inp")
    u.add_argument("out")
    u.add_argument("--size", default="1024x256")
    u.add_argument("--flip", action="store_true")
    u.add_argument("--rin", type=float, default=0.45)
    u.add_argument("--rout", type=float, default=1.06)
    u.add_argument("--vlo", type=float, default=0.42)
    u.add_argument("--vhi", type=float, default=1.0)
    u.add_argument("--edge", type=float, default=0.8)
    u.set_defaults(fn=_unwrap)

    lb = sub.add_parser("library", help="build the bundled asset library (effects/library/library.json) into engine/tex")
    lb.add_argument("--manifest", default=str(_ROOT / "effects/library/library.json"))
    lb.add_argument("--tex", default=str(_ROOT / "engine/tex"))
    lb.add_argument("--only", default="", help="one entry by name")
    lb.add_argument("--force", action="store_true", help="redraw entries whose file exists (painted ones are kept)")
    lb.set_defaults(fn=_library)

    c = sub.add_parser("calibrate", help="match a texture to the one it replaces")
    c.add_argument("inp")
    c.add_argument("target")
    c.add_argument("out")
    c.set_defaults(fn=_calibrate)

    p = sub.add_parser("prompt", help="the prompt for a texture or flipbook")
    p.add_argument("what", choices=["texture", "flipbook"])
    p.add_argument("text", nargs="?", default="")
    p.add_argument("--kind", default="glow")
    p.add_argument("--mode", default="sheet", choices=["sheet", "animate"])
    p.add_argument("--layout", default="4x4")
    p.add_argument("--seed", type=int, default=1)
    p.add_argument("--variation", action="store_true")
    p.add_argument("--look", default="painted", choices=list(prompts.TEX_LOOKS), help="texture: how it is painted")
    p.add_argument("--fix", default="", help="texture: comma-separated issues of a first try to fix (" + ", ".join(prompts.TEX_FIXES) + ")")
    p.set_defaults(fn=_prompt)

    ed = sub.add_parser("edit", help="free local edits of an engine texture (thinner, softer, warp, erode, tileable ...)")
    ed.add_argument("inp")
    ed.add_argument("out")
    ed.add_argument("--edits", required=True, help='JSON list, e.g. [{"op": "thinner", "px": 3}]')
    ed.set_defaults(fn=_edit)

    br = sub.add_parser("brief", help="the form an outside image model must paint for a texture or flipbook kind")
    br.add_argument("text", nargs="?", default="", help="what to paint; fills the prompt template")
    br.add_argument("--kind", required=True)
    br.add_argument("--mode", default="sheet", choices=["sheet", "animate"])
    br.add_argument("--layout", default="4x4")
    br.set_defaults(fn=_brief)

    pr = sub.add_parser("procedural", help="a free local raw picture of one element, when no image model is at hand")
    pr.add_argument("text", nargs="?", default="", help="what it is; words like ring, star, beam, shard, crack pick a shape")
    pr.add_argument("--kind", required=True, choices=list(procedural.KINDS))
    pr.add_argument("--seed", type=int, default=1)
    pr.add_argument("--size", type=int, default=procedural.SIZE)
    pr.add_argument("--out", required=True)
    pr.set_defaults(fn=_procedural)

    k = sub.add_parser("kinds", help="texture and flipbook kinds")
    k.set_defaults(fn=lambda _a: prompts.catalogue())

    s = sub.add_parser("compare", help="sheet: raw | result on dark | result on bright, rows from a JSON file")
    s.add_argument("out")
    s.add_argument("--rows", required=True, help='[{"caption": ..., "raw": path, "texture": path}, ...]')
    s.set_defaults(fn=_compare)
    return ap


def main(argv: Optional[Sequence[str]] = None) -> int:
    a = build_parser().parse_args(argv)
    try:
        result = a.fn(a)
    except bake3d.Bake3dUnavailable as e:
        print(json.dumps({"error": str(e)}), file=sys.stderr)
        return bake3d.EXIT_NO_BPY
    except FxPipeError as e:
        print(json.dumps({"error": str(e)}), file=sys.stderr)
        return 2
    print(json.dumps(result))
    return 0

"""3D flipbooks from Blender (port of the lab's fx_bake_stylized.py and fx_flipbook.py --direct).

Animated noise-displaced 3D shapes (a core plus lumps) are rendered with Blender's Cycles on the CPU and packed into an
engine flipbook sheet (RGB = ramp value, A = alpha, 8 x 8 cells, row-major). The shapes look solid and stay consistent
from frame to frame, which a drawn sheet cannot promise. No simulation: 64 frames at 512 px take seconds to half a
minute on a 4-core CPU.

Blender is the pip module `bpy` (pipeline/requirements-3d.txt), an optional dependency. Only the worker
(_bake3d_worker.py) imports it, in a child process that is killed at the timeout; this module only checks whether it
is installed, so everything else in fxpipe works without it.

The lab script kept its tuning in a fixed table per kind. Here that table is the defaults of a documented parameter set
(PARAMS); any parameter can be overridden within its range, so a flipbook can be shaped to a reference.
"""
from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from .common import Array, FxPipeError, to_image

INSTALL_HINT = (
    "3D flipbooks need Blender as a Python module (large, optional). Install it with npm run setup -- --with-3d, "
    "then restart the studio. Everything else works without it."
)
#: Exit code of the command when bpy is missing (2 is a bad input, as elsewhere).
EXIT_NO_BPY = 3
DEFAULT_TIMEOUT_S = 120.0
#: Cycles samples per pixel. The material is flat emission with hard clips, so more samples change almost nothing.
SAMPLES = 16


class Bake3dUnavailable(FxPipeError):
    """bpy is not installed."""


@dataclass(frozen=True)
class Param:
    lo: float
    hi: float
    what: str
    integer: bool = False


#: Every parameter of the look, with its range and what it does. Defaults are per kind (KINDS).
PARAMS: dict[str, Param] = {
    "lumps": Param(1, 32, "How many lumps sit around the core: few gives a simple round shape, many a busy, cauliflower-like body.", True),
    "core": Param(0.0, 1.2, "Radius of the central core; 0 leaves it out (rings and columns are lumps only)."),
    "lump_min": Param(0.05, 1.0, "Smallest lump radius; with lump_max it sets how chunky or fine the body is."),
    "lump_max": Param(0.05, 1.0, "Largest lump radius; a wide gap to lump_min gives an uneven, lively outline."),
    "spread": Param(0.0, 2.0, "How far the lumps sit from the centre: small is a tight ball, large a wide, loose cluster."),
    "grow": Param(0.02, 0.8, "Share of the animation the pop-out takes: small snaps out hard, large swells slowly."),
    "heat": Param(0.0, 1.0, "When the fire has cooled to smoke, as a share of the animation; 0 is smoke only, no fire."),
    "breakup": Param(0.0, 0.95, "When the shape starts breaking apart into holes, as a share of the animation."),
    "rise": Param(0.0, 2.0, "How far the body drifts upward over the animation (hot fire rises, dust stays low)."),
    "swell": Param(0.6, 2.0, "Size at the end of the pop relative to the lumps' own size: above 1 keeps growing after the hit."),
    "push": Param(0.0, 3.0, "How fast the lumps keep moving outward after the pop: high values tear the body apart sideways."),
    "soft": Param(0.0, 1.0, "0 is the stylized toon look (three light bands, hard break-up); 1 is soft lit smoke with a "
                  "smooth light falloff, feathered edges and a soft break-up, for the realistic pack. Default 0."),
}


#: Parameters that are left out of a bake's params unless given (so older bakes keep their exact params), with the
#: value the worker uses without them.
OPTIONAL_DEFAULTS: dict[str, float] = {"soft": 0.0}


@dataclass(frozen=True)
class Kind3d:
    what: str
    defaults: dict[str, float]
    #: how the lumps are placed: blob (around a core), flat (wide and low), ring (a circle), column (stacked upward)
    layout: str = "blob"
    #: side: the camera looks from the side; top: from above (a ground sprite)
    view: str = "side"
    anchor: str = "center"

    @property
    def ground(self) -> bool:
        return self.view == "top"


def _d(n, core, lr, spread, grow, heat, diss, rise, big, push=0.35) -> dict[str, float]:
    return dict(lumps=n, core=core, lump_min=lr[0], lump_max=lr[1], spread=spread, grow=grow, heat=heat, breakup=diss,
                rise=rise, swell=big, push=push)


#: The lab's table, one entry per kind (same numbers).
KINDS: dict[str, Kind3d] = {
    "burst": Kind3d("Fireball that cools to smoke and breaks apart: explosions, fire impacts.",
                    _d(9, 0.62, (0.32, 0.5), 0.62, 0.2, 0.5, 0.42, 0.7, 1.25)),
    "puff": Kind3d("Smoke poof without fire: landings, vanish, small smoke hits.",
                   _d(8, 0.5, (0.3, 0.45), 0.55, 0.16, 0.0, 0.3, 0.25, 1.2)),
    "pop": Kind3d("Small quick hit with a short hot flash: bullet hits, sparks of fire, small pops.",
                  _d(6, 0.45, (0.22, 0.34), 0.5, 0.12, 0.32, 0.3, 0.2, 1.1)),
    "cloud": Kind3d("Brief warm flash, then billowing smoke: magic clouds, big smoke after a blast.",
                    _d(11, 0.45, (0.26, 0.42), 0.72, 0.22, 0.22, 0.45, 0.15, 1.25)),
    "dust": Kind3d("Wide, low dust kicked up by a slam, no fire: ground slams, landings, stomps.",
                   _d(14, 0.35, (0.26, 0.42), 0.9, 0.26, 0.0, 0.35, 0.12, 1.15, push=0.7), layout="flat", anchor="bottom"),
    "ring": Kind3d("Ring of dust seen from above, rushing outward: a ground sprite under slams and landings.",
                   _d(14, 0.0, (0.3, 0.44), 0.55, 0.1, 0.0, 0.2, 0.0, 1.0, push=2.2), layout="ring", view="top"),
    "column": Kind3d("Rising column of lumps built bottom-up: plumes, pillars of fire or smoke, tornado bodies.",
                     _d(11, 0.0, (0.36, 0.54), 0.35, 0.18, 0.45, 0.55, 0.5, 1.1, push=0.2), layout="column", anchor="bottom"),
}


def available() -> bool:
    """Whether bpy is installed, without importing it."""
    try:
        return importlib.util.find_spec("bpy") is not None
    except (ImportError, ValueError):
        return False


def describe() -> dict[str, Any]:
    """The kinds, every parameter with its per-kind default, range and what it does, and whether bpy is installed."""
    out: dict[str, Any] = {
        "available": available(),
        "kinds": [
            dict(kind=k, what=v.what, anchor=v.anchor, ground=v.ground, defaults={**v.defaults, **OPTIONAL_DEFAULTS})
            for k, v in KINDS.items()
        ],
        "params": [
            dict(name=n, min=p.lo, max=p.hi, type="int" if p.integer else "float", what=p.what) for n, p in PARAMS.items()
        ],
        "frames": {"default": 64, "min": 1, "max": 10000},
        "grid": {"default": 8, "min": 1, "max": 16},
        "cell": {"default": 256, "min": 16, "max": 512},
    }
    if not out["available"]:
        out["hint"] = INSTALL_HINT
    return out


def resolve_params(kind: str, overrides: Optional[dict[str, Any]] = None) -> dict[str, float]:
    """The kind's defaults with the overrides applied; unknown names and out-of-range values are refused."""
    if kind not in KINDS:
        raise FxPipeError(f'unknown 3D flipbook kind "{kind}" (use one of {", ".join(KINDS)})')
    p = dict(KINDS[kind].defaults)
    for name, v in (overrides or {}).items():
        spec = PARAMS.get(name)
        if spec is None:
            raise FxPipeError(f'unknown parameter "{name}" (use {", ".join(PARAMS)})')
        rng = f"{spec.lo:g} to {spec.hi:g}"
        if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v:
            raise FxPipeError(f"{name} must be a number from {rng}")
        if spec.integer and float(v) != int(v):
            raise FxPipeError(f"{name} must be a whole number from {rng}")
        if not (spec.lo <= v <= spec.hi):
            raise FxPipeError(f"{name} is {v:g}, outside its range of {rng}")
        p[name] = int(v) if spec.integer else float(v)
    if p["lump_min"] > p["lump_max"]:
        raise FxPipeError(f'lump_min ({p["lump_min"]:g}) must not be larger than lump_max ({p["lump_max"]:g})')
    return p


@dataclass
class Bake3dOptions:
    kind: str = "burst"
    seed: int = 1
    frames: int = 64
    #: render size of one frame in px (square)
    res: int = 512
    grid: int = 8
    cell: int = 256
    #: center or bottom; default: the kind's
    anchor: str = ""
    params: dict[str, Any] = field(default_factory=dict)
    timeout: float = DEFAULT_TIMEOUT_S


@dataclass
class Bake3dResult:
    sheet: Image.Image
    #: the cells as (value, alpha) float arrays, for previews
    cells: list[Array]
    meta: dict[str, Any]


def check_options(o: Bake3dOptions) -> tuple[Kind3d, dict[str, float], str]:
    p = resolve_params(o.kind, o.params)
    k = KINDS[o.kind]
    for name, v, lo, hi in (("frames", o.frames, 1, 10000), ("res", o.res, 64, 2048), ("grid", o.grid, 1, 16),
                            ("cell", o.cell, 16, 512)):
        if not (lo <= v <= hi):
            raise FxPipeError(f"{name} is {v}, outside its range of {lo} to {hi}")
    if not (0 <= o.seed <= 99999):
        raise FxPipeError(f"seed is {o.seed}, outside its range of 0 to 99999")
    anchor = o.anchor or k.anchor
    if anchor not in ("center", "bottom"):
        raise FxPipeError('anchor must be "center" or "bottom"')
    if not (0 < o.timeout <= 3600):
        raise FxPipeError("timeout must be between 0 and 3600 seconds")
    return k, p, anchor


def render_frames(o: Bake3dOptions, out_dir: Path) -> None:
    """Runs the worker (a child Python with bpy) into out_dir; killed at the timeout."""
    if not available():
        raise Bake3dUnavailable(INSTALL_HINT)
    k, p, _ = check_options(o)
    job = dict(out=str(out_dir), frames=o.frames, res=o.res, seed=o.seed, samples=SAMPLES, layout=k.layout, view=k.view, p=p)
    env = dict(os.environ, PYTHONPATH=os.pathsep.join([str(Path(__file__).parent.parent), os.environ.get("PYTHONPATH", "")]))
    try:
        r = subprocess.run([sys.executable, "-m", "fxpipe._bake3d_worker", json.dumps(job)], capture_output=True, text=True,
                           timeout=o.timeout, env=env)
    except subprocess.TimeoutExpired as e:
        raise FxPipeError(f"the 3D bake took longer than {o.timeout:g} seconds and was stopped "
                          f"({o.frames} frames at {o.res} px; use fewer frames or a smaller size)") from e
    if r.returncode != 0 or "BAKE3D_DONE" not in r.stdout:
        tail = (r.stderr or r.stdout).strip().splitlines()[-1:] or ["no output"]
        raise FxPipeError(f"the 3D bake failed (Blender exited with code {r.returncode}: {tail[0][:300]})")


def pack(frame_paths: list[Path], grid: int = 8, cell: int = 256, anchor: str = "center",
         fit: float = 0.04) -> tuple[Image.Image, list[Array]]:
    """Frames that already carry the encoding -> one sheet (port of fx_flipbook.py --direct): one square crop around
    the union of all frames' content (so the motion stays stable), scaled to the cell, `grid` x `grid` cells row-major.
    More frames than cells are sampled evenly; fewer leave the last cells empty."""
    n = min(len(frame_paths), grid * grid)
    if not n:
        raise FxPipeError("the 3D bake wrote no frames")
    C = cell
    sheet = np.zeros((grid * C, grid * C, 4), np.float32)
    src = [int(round((len(frame_paths) - 1) * (i / max(n - 1, 1)))) for i in range(n)]
    frames = [np.asarray(Image.open(frame_paths[s]).convert("RGBA"), np.float32) / 255 for s in src]
    H, W = frames[0].shape[:2]
    box = (0, 0, W, H)
    cov = np.zeros((H, W), np.float32)
    for s_ in frames:
        cov = np.maximum(cov, gaussian_filter(s_[..., 3], 2))
    ys, xs = np.where(cov > 0.12)
    if len(xs):
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        side = int(max(x1 - x0, y1 - y0) * (1 + 2 * fit))
        side = min(side, max(W, H))
        cx = (x0 + x1) // 2
        cy = (y0 + y1) // 2 if anchor == "center" else y1 - side // 2 + int(side * fit)
        bx = int(np.clip(cx - side // 2, 0, W - side))
        by = int(np.clip(cy - side // 2, 0, H - side))
        box = (bx, by, bx + side, by + side)

    def load(arr: Array) -> Array:
        im = arr[box[1]:box[3], box[0]:box[2]]
        if im.shape[:2] != (C, C):
            im = np.dstack([np.asarray(Image.fromarray(im[..., k]).resize((C, C), Image.LANCZOS)) for k in range(4)])
        return np.clip(im, 0, 1)

    cells: list[Array] = []
    for i in range(n):
        s = load(frames[i])
        al = s[..., 3]
        v = np.where(al > 1e-3, s[..., :3].mean(-1) / np.maximum(al, 1e-3), 0)
        r, c = divmod(i, grid)
        sheet[r * C:(r + 1) * C, c * C:(c + 1) * C] = np.dstack([v, v, v, al])
        cells.append(np.dstack([np.clip(v, 0, 1), al]).astype(np.float32))
    return to_image(sheet), cells


def bake3d(o: Bake3dOptions, work_dir: Optional[Path] = None) -> Bake3dResult:
    """Renders and packs one 3D flipbook. Same kind, seed and parameters give the same sheet (within render noise)."""
    k, p, anchor = check_options(o)
    t0 = time.monotonic()
    tmp = Path(tempfile.mkdtemp(prefix="bake3d-", dir=work_dir))
    try:
        render_frames(o, tmp)
        sheet, cells = pack(sorted(tmp.glob("shade_*.png")), grid=o.grid, cell=o.cell, anchor=anchor)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    meta = dict(kind=o.kind, seed=o.seed, frames=len(cells), grid=o.grid, cell=o.cell, anchor=anchor, ground=k.ground,
                params=p, rendered=o.frames, res=o.res, seconds=round(time.monotonic() - t0, 2))
    return Bake3dResult(sheet, cells, meta)

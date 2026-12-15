"""Builds the prompts for textures and flipbooks from prompts.json."""
from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Sequence

from .common import FxPipeError, parse_grid
from .flipbook import KINDS as FLIP_KINDS
from .texture import KINDS as TEX_KINDS

PROMPTS_FILE = Path(__file__).with_name("prompts.json")


@lru_cache(maxsize=1)
def load_prompts() -> dict[str, Any]:
    with PROMPTS_FILE.open(encoding="utf-8") as f:
        data: dict[str, Any] = json.load(f)
    return data


def _join(*parts: str) -> str:
    return " ".join(p.strip() for p in parts if p and p.strip())


#: How a texture is painted: painted (the default, hand-painted), realistic (soft volumetric) or cel (flat anime tones).
TEX_LOOKS = ("painted", "realistic", "cel")
#: What the texture check can find (texture.check_texture), each with the sentence a second try adds to the prompt.
TEX_FIXES = ("background", "edge", "colour", "empty", "full")


def texture_prompt(user: str, kind: str, look: str = "painted", fixes: Sequence[str] = ()) -> dict[str, str]:
    """The user's description plus the kind's rules, background and the look's style. `fixes` names what a first try
    got wrong (texture.check_texture); their sentences are added, first, so the model weighs them."""
    p = load_prompts()["texture"]
    if kind not in p["kinds"] or kind not in TEX_KINDS:
        raise FxPipeError(f'unknown texture kind "{kind}" (use one of {", ".join(TEX_KINDS)})')
    if look not in TEX_LOOKS:
        raise FxPipeError(f'unknown look "{look}" (use one of {", ".join(TEX_LOOKS)})')
    bad = [f for f in fixes if f not in TEX_FIXES]
    if bad:
        raise FxPipeError(f'unknown fix "{bad[0]}" (use any of {", ".join(TEX_FIXES)})')
    k = p["kinds"][kind]
    s = TEX_KINDS[kind]
    text = user.strip().rstrip(".,")
    drop = k.get("drop_words", [])
    if drop:  # image models draw the noun they are given: a "sword slash" becomes a sword
        text = re.sub(r"\b(%s)\b\s*" % "|".join(map(re.escape, drop)), "", text, flags=re.I)
        text = re.sub(r"\s{2,}", " ", text).strip()
    text = text or k["example"]
    return {
        "prompt": _join(text + ".", *(p["fixes"][f] for f in fixes), k["rules"], p["backgrounds"][s.bg], p["looks"][look]),
        "image_size": s.image_size,
        "background": s.bg,
    }


def flipbook_prompt(kind: str, mode: str, *, layout: str = "4x4", story: str = "", seed: int = 1,
                    variation: bool = False) -> dict[str, str]:
    """sheet: the whole animation drawn as a grid. animate: one still. `variation` adds a seed note for models without
    a seed parameter, so two runs do not return the same picture."""
    p = load_prompts()["flipbook"]
    if kind not in p["kinds"] or kind not in FLIP_KINDS:
        raise FxPipeError(f'unknown flipbook kind "{kind}" (use one of {", ".join(FLIP_KINDS)})')
    k = p["kinds"][kind]
    if mode == "sheet":
        cols, rows = parse_grid(layout)
        text = p["sheet"].format(cols=cols, rows=rows, story=story.strip() or k["story"]) + p["style"]
    elif mode == "animate":
        text = p["still"].format(what=story.strip() or k["what"]) + p["style"]
    else:
        raise FxPipeError('mode must be "sheet" or "animate"')
    if variation:
        text += p["variation"].format(seed=seed)
    return {"prompt": text, "image_size": "square_hd"}


def catalogue() -> dict[str, Any]:
    """Kinds and their labels, for the app's menus."""
    p = load_prompts()
    return {
        "texture": [
            {"kind": k, "label": v["label"], "bg": TEX_KINDS[k].bg, "size": "%dx%d" % TEX_KINDS[k].size,
             "vlo": TEX_KINDS[k].vlo, "vhi": TEX_KINDS[k].vhi}
            for k, v in p["texture"]["kinds"].items()
        ],
        "flipbook": [{"kind": k, "label": v["label"], "encode": FLIP_KINDS[k].enc} for k, v in p["flipbook"]["kinds"].items()],
    }


#: Pixel sizes for the fal presets the kinds ask for, so a model without presets can be told the canvas.
_CANVAS = {"square_hd": (1024, 1024), "landscape_16_9": (1344, 768)}

_AVOID = ["text or letters", "a frame or border", "a checkerboard (fake transparency)", "a drop shadow or cast shadow",
          "ground, floor or floor reflection", "faces or characters", "colour (the palette colours it in the engine)"]


def brief(kind: str, mode: str = "sheet", subject: str = "", layout: str = "4x4") -> dict[str, Any]:
    """Everything an outside image model needs to paint a picture the pipeline turns into a texture or flipbook first
    time: canvas, background, colour rules, the element rules of the kind, what to avoid, a prompt template with
    {subject} (or {story}) and, when `subject` is given, the filled prompt. Texture kinds and paint flipbook kinds."""
    p = load_prompts()
    if kind in TEX_KINDS and kind in p["texture"]["kinds"]:
        k = p["texture"]["kinds"][kind]
        s = TEX_KINDS[kind]
        w, h = _CANVAS.get(s.image_size, (1024, 1024))
        bg = {"black": "#000000", "magenta": "#FF00FF"}[s.bg]
        template = texture_prompt("{subject}", kind)["prompt"]
        drop = k.get("drop_words", [])
        avoid = list(_AVOID) + (["weapon words in the prompt (" + ", ".join(drop[:6]) + " ...): the model draws the "
                                 "weapon; describe only the streak of light"] if drop else [])
        out: dict[str, Any] = {
            "for": "texture",
            "kind": kind,
            "label": k["label"],
            "canvas": {"width": w, "height": h, "aspect": "16:9" if w > h else "1:1", "preset": s.image_size},
            "background": {"colour": bg, "name": s.bg, "why": (
                "The converter measures the border: keep all four edges flat " + s.bg + " with nothing touching them. "
                + ("Brightness becomes alpha, so the background must be the darkest thing in the picture."
                   if s.bg == "black" else
                   "Distance from the key colour becomes alpha, so the element must have no pink or purple in it."))},
            "colour": "greyscale only: white = hottest and brightest, mid greys for the body, dark greys for shadows",
            "element": "one element, centred, with a generous empty margin (about a tenth of the picture on every side). "
                       + k["rules"],
            "tileable": False,
            "avoid": avoid,
            "converts_to": {"size": "%dx%d" % s.size, "vlo": s.vlo, "vhi": s.vhi,
                            "encoding": "RGB = ramp value (the palette colours it), A = alpha"},
            "prompt_template": template,
            "example": texture_prompt(k["example"], kind)["prompt"],
            "checks": [
                f"the four borders are flat {s.bg} ({bg}), nothing touches them",
                "exactly one element, no second copy, no scenery",
                "greyscale, the brightest part is the hottest part",
            ] + (["a wide 4:1 band: thin faint tail on the left, thick white-hot head on the right"]
                 if kind == "strip" else []),
        }
        if subject.strip():
            out["prompt"] = texture_prompt(subject, kind)["prompt"]
        return out
    if kind in FLIP_KINDS and kind in p["flipbook"]["kinds"]:
        k = p["flipbook"]["kinds"][kind]
        if mode == "sheet":
            cols, rows = parse_grid(layout)
            template = flipbook_prompt(kind, "sheet", layout=layout, story="{story}")["prompt"]
            element = (f"the whole animation drawn as a grid of exactly {cols} columns and {rows} rows of equal square "
                       "cells, read left to right, top to bottom; every frame centred on the same point of its cell, "
                       "well inside it, never drifting; no grid lines or panels")
            checks = [f"{cols} x {rows} frames on black, no lines between them",
                      "the frames stay centred on the same point and never touch their cell borders",
                      "the last frames fade out in place"]
        elif mode == "animate":
            cols = rows = 1
            template = flipbook_prompt(kind, "animate", story="{story}")["prompt"]
            element = "one still of the effect at its fullest, centred with a generous empty margin; it is animated in code"
            checks = ["one element on black, nothing touches the borders"]
        else:
            raise FxPipeError('mode must be "sheet" or "animate"')
        out = {
            "for": "flipbook",
            "kind": kind,
            "mode": mode,
            "label": k["label"],
            "canvas": {"width": 1024, "height": 1024, "aspect": "1:1", "preset": "square_hd"},
            "background": {"colour": "#000000", "name": "black", "why": "brightness becomes alpha: the background must "
                           "be pure black and the darkest thing in the picture"},
            "colour": "greyscale only: white = hottest and brightest, mid greys for the body, dark greys for smoke",
            "element": element,
            "grid": {"cols": cols, "rows": rows} if mode == "sheet" else None,
            "tileable": False,
            "avoid": list(_AVOID[:-1]) + ["numbers on the frames", "colour (the palette colours it in the engine)"],
            "converts_to": {"size": "2048x2048", "grid": [8, 8], "frames": 64, "encoding": FLIP_KINDS[kind].enc,
                            "note": "drawn frames are found, centred and filled with in-betweens to 64 frames"},
            "prompt_template": template,
            "example": flipbook_prompt(kind, mode, layout=layout, story=k["story"] if mode == "sheet" else k["what"])[
                "prompt"],
            "checks": checks,
        }
        if subject.strip():
            out["prompt"] = flipbook_prompt(kind, mode, layout=layout, story=subject)["prompt"]
        return out
    raise FxPipeError(f'unknown kind "{kind}" (texture: {", ".join(TEX_KINDS)}; flipbook: {", ".join(FLIP_KINDS)})')

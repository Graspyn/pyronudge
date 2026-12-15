"""Compares the browser player's screenshots (tools/test_web.js) with the headless capture of the same graphs.

usage: python3 tools/compare_web.py <test_web out dir> <capture dir> [image out dir]

The capture dir comes from a run_forge.sh job list that plays the sample graphs (jobs with "graph": path); its sheets
hold 320 px tiles at 30 fps. Prints JSON with:
- check_effect_drawn: pixels in the effect area (centre half of the canvas) that differ from the empty stage, for the
  screenshots taken while the default graph played;
- check_second_graph: pixels that differ between the default graph and a second graph held at the same time;
- per held frame: the capture tile that matches best (frames around t * 30) and the mean absolute difference
  (0..255, RGB) of the whole tile and of the effect area; the same for the empty stage as a baseline.
With an image out dir it also writes side-by-side pictures: browser | headless capture | difference x4.
"""
import json
import os
import sys

import numpy as np
from PIL import Image

TILE = 320
COLS = 8
FPS = 30.0
DIFF = 30  # a pixel "differs" when a channel differs by more than this


def load(path, size=None):
    im = Image.open(path).convert("RGB")
    if size and im.size != (size, size):
        im = im.resize((size, size), Image.BILINEAR)
    return np.asarray(im).astype(np.int16)


def centre(a):
    h, w = a.shape[:2]
    return a[h // 4: h * 3 // 4, w // 4: w * 3 // 4]


def changed(a, b):
    return int((np.abs(a - b).max(axis=2) > DIFF).sum())


def mae(a, b):
    return round(float(np.abs(a - b).mean()), 2)


def tile(sheet, k):
    x, y = (k % COLS) * TILE, (k // COLS) * TILE
    if y + TILE > sheet.shape[0]:
        return None
    return sheet[y: y + TILE, x: x + TILE]


def main():
    test_dir, cap_dir = sys.argv[1], sys.argv[2]
    img_dir = sys.argv[3] if len(sys.argv) > 3 else None
    res = json.load(open(os.path.join(test_dir, "results.json")))
    plate = load(os.path.join(test_dir, "plate.png"))
    out = {}

    live = sorted(f for f in os.listdir(test_dir) if f.startswith("live_default_"))
    counts = [changed(centre(load(os.path.join(test_dir, f))), centre(plate)) for f in live]
    out["check_effect_drawn"] = {"area_px": centre(plate).shape[0] * centre(plate).shape[1], "changed_px": counts,
                                 "pass": max(counts) > 500}

    names = list(res["samples"].keys())
    default = res.get("default_name", "")
    first = default if default in res["samples"] else names[0]
    second = [n for n in names if n != first]
    pairs = []
    for other in second:
        for h in res["samples"][first]["held"]:
            match = [o for o in res["samples"][other]["held"] if o["t"] == h["t"]]
            if match:
                a = load(os.path.join(test_dir, h["file"]))
                b = load(os.path.join(test_dir, match[0]["file"]))
                pairs.append({"a": first, "b": other, "t": h["t"], "changed_px": changed(a, b)})
    out["check_second_graph"] = {"pairs": pairs, "pass": all(p["changed_px"] > 2000 for p in pairs) and len(pairs) > 0}

    plate_s = load(os.path.join(test_dir, "plate.png"), TILE)
    comp = {}
    if img_dir:
        os.makedirs(img_dir, exist_ok=True)
    for name, r in res["samples"].items():
        sheet_path = os.path.join(cap_dir, name + ".png")
        if not os.path.exists(sheet_path):
            continue
        sheet = load(sheet_path)
        cap_plate = tile(load(os.path.join(cap_dir, name + "__plate.png")), 0)
        rows = []
        for h in r["held"]:
            b = load(os.path.join(test_dir, h["file"]), TILE)
            k0 = int(round(h["t"] * FPS))
            best = None
            for k in range(max(0, k0 - 3), k0 + 3):
                c = tile(sheet, k)
                if c is None:
                    continue
                m = mae(b, c)
                if best is None or m < best[1]:
                    best = (k, m)
            if best is None:
                continue
            c = tile(sheet, best[0])
            rows.append({"t": h["t"], "frame": best[0], "frame_time": round((best[0] + 1) / FPS, 3), "mae": best[1],
                         "mae_effect_area": mae(centre(b), centre(c)), "changed_px": changed(b, c),
                         "mae_next_frame": mae(b, tile(sheet, best[0] + 1)) if tile(sheet, best[0] + 1) is not None else None})
            if img_dir:
                d = np.clip(np.abs(b - c) * 4, 0, 255)
                pic = np.concatenate([b, c, d], axis=1).astype(np.uint8)
                Image.fromarray(pic).save(os.path.join(img_dir, "%s__t%.2f.png" % (name, h["t"])))
        comp[name] = {"stage_mae": mae(plate_s, cap_plate), "frames": rows}
    out["vs_capture"] = comp
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()

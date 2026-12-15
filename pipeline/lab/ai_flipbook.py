"""AI flipbook tool for FX Forge: turn AI-drawn pictures into a forge flipbook sheet (8x8 grid, 256 px cells,
RGB = ramp value, A = alpha), the same format as the Blender fb_*_sty* sheets. Optional: the AI/agent decides per effect
whether an AI sheet beats a Blender / procedural one. Nothing is swapped automatically.

Two ways to get the "living picture" (way 2 of a video on AI effect tools, plus a code variant):
  sheet    an image model draws the WHOLE animation as a grid of frames in one picture (Nano Banana is good at this).
           The tool finds the grid, slices it, drops empty cells, keeps the motion centred, crops all frames with one
           square, then fills the 64 cells with optical-flow in-betweens so a 12-20 frame drawing plays smoothly.
  animate  one painted still (any model, Flux Schnell is fine) is animated in code: grow, turbulent warp, rise,
           dissolve from thin parts inwards and cool down from hot to smoke values. Always stable and centred.

Routes (where the picture comes from):
  --route nb      fal.ai Nano Banana (fal-ai/nano-banana), ~$0.04 per image. Best for "sheet".
  --route flux    fal.ai Flux Schnell, ~$0.003 per image. Use with --mode animate (it can't draw clean grids).
  --route gemini  Gemini API (models/gemini-3.1-flash-image). Quota was 0 on 2026-11-10; kept for when billing is on.
  --image FILE    any picture you already have (an agent CLI, a local ComfyUI, a previous run, a hand pick).
Keys come from the env (FAL_AI_KEY, GEMINI_API_KEY); never printed.

Usage:
  python ai_flipbook.py fb_ai_burst1 --kind burst --route nb [--seed 3] [--forge engine]
  python ai_flipbook.py fb_ai_puff1  --kind puff  --route flux --mode animate --seed 2 --forge engine
  python ai_flipbook.py fb_ai_x      --kind burst --image raw/my_sheet.png [--grid 4x5]
  python ai_flipbook.py fb_ai_x      --kind flame --prompt "a tall licking flame" --route nb
Writes <out_dir>/<name>.png (sheet), <name>_raw.png (the picture), <name>_preview.png (frames on a dark plate) and
<name>.json (route, prompt, grid, cost). With --forge it also copies the sheet to <forge>/tex/<name>.png.
Use it in a recipe like any flipbook: Sprite textures [name], grid (8, 8), frames 64.

Kinds (prompt template + value encoding + animate preset):
  burst  fire explosion: white-hot -> fire -> smoke shades        (encode fire)
  puff   toon smoke / dust puff, smoke shades only                  (encode smoke)
  flame  looping-ish flame body, rising                             (encode fire)
  magic  glowing energy burst, light only                           (encode glow)
  splash liquid / energy splash, glow values                        (encode glow)
"""
import argparse, base64, json, os, sys, urllib.request, urllib.error
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates, center_of_mass

try:
    import cv2
except ImportError:  # in-betweens fall back to cross-fades
    cv2 = None

STYLE = ("Stylized hand-painted mobile game VFX, like a polished casual mobile strategy game, bold simple cel-shaded shapes with a little "
         "painterly detail, GREYSCALE ONLY: white = hottest/brightest, mid greys for the body, dark greys for smoke.")
SHEET = ("A sprite sheet for a game VFX flipbook on a pure black background: a grid of exactly {cols} columns and {rows} rows "
         "of equal square cells, read left to right, top to bottom. All cells show the SAME single effect animating over time: "
         "{story} Every frame is centred on the SAME point in its cell and stays well inside the cell, never touching the "
         "cell borders; it never drifts sideways, also not in the last frames, which fade out in place. No grid lines, no boxes or panels behind the frames (just black), no numbers, no text, no ground, no characters. ")
STILL = ("A single {what}, centred with a generous empty margin, on a pure black background, no text, no frame, no ground. ")
KINDS = {
    "burst": dict(enc="fire", story="cell 1 a small bright flash, the next cells a fast growing white-hot fire burst, then a "
                  "big round billowing fire cloud, then the cloud cools to grey smoke, breaks up into wisps and fades to nothing "
                  "in the last cell.", what="round billowing fire explosion cloud with a white-hot core",
                  anim=dict(s0=0.25, grow=3.0, warp=0.05, rise=0.06, erode=(0.15, 1.05), cool=0.85, spin=0.0)),
    "puff": dict(enc="smoke", story="a small round puff of toon smoke appears, quickly grows into a soft lumpy cloud, then thins "
                 "out from the edges into small blobs and fades to nothing.", what="lumpy round cartoon smoke puff cloud",
                 anim=dict(s0=0.35, grow=2.5, warp=0.04, rise=0.08, erode=(0.1, 1.05), cool=0.0, spin=0.0)),
    "flame": dict(enc="fire", story="a tall flame flickers: tongues of fire lick upwards and change shape every frame, the base "
                  "stays in place, the last frames shrink down to embers.", what="tall licking cartoon flame with a white-hot base",
                  anim=dict(s0=0.6, grow=4.0, warp=0.08, rise=0.12, erode=(0.0, 1.0), cool=0.4, spin=0.0)),
    "magic": dict(enc="glow", story="a tiny bright point bursts into a star-shaped flash of light with rays, the rays grow and "
                  "thin out, the light breaks into sparkles that fade.", what="star-shaped burst of magic light with rays",
                  anim=dict(s0=0.2, grow=4.0, warp=0.03, rise=0.0, erode=(0.1, 1.0), cool=0.0, spin=0.25)),
    "splash": dict(enc="glow", story="a liquid energy splash: a crown of droplets shoots outwards from the centre, the droplets fly "
                   "further and get smaller, then fade.", what="crown-shaped liquid splash with droplets",
                   anim=dict(s0=0.3, grow=3.0, warp=0.03, rise=0.0, erode=(0.1, 1.05), cool=0.0, spin=0.0)),
}

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("name")
ap.add_argument("--kind", default="burst", choices=sorted(KINDS))
ap.add_argument("--mode", default="", choices=["", "sheet", "animate"], help="default: sheet for nb/gemini/--image, animate for flux")
ap.add_argument("--route", default="nb", choices=["nb", "flux", "gemini"])
ap.add_argument("--image", default="", help="use this picture instead of generating one")
ap.add_argument("--prompt", default="", help="replaces the kind's story (sheet) or subject (animate)")
ap.add_argument("--layout", default="4x4", help="grid asked from the model, COLSxROWS")
ap.add_argument("--grid", default="", help="force the grid of the input picture, COLSxROWS (default: detect)")
ap.add_argument("--encode", default="", choices=["", "fire", "smoke", "glow"])
ap.add_argument("--seed", type=int, default=1)
ap.add_argument("--out_dir", default=".")
ap.add_argument("--forge", default="", help="also install into <forge>/tex")
ap.add_argument("--frames", type=int, default=64)
ap.add_argument("--cell", type=int, default=256)
ap.add_argument("--fit", type=float, default=0.12, help="margin around the union crop")
ap.add_argument("--stabilize", type=float, default=0.8, help="0..1: pull each frame's centre to the sequence centre")
ap.add_argument("--keep_rise", type=float, default=0.5, help="sheet: keep this share of upward drift when stabilizing")
ap.add_argument("--inbetween", default="flow", choices=["flow", "blend", "hold"])
ap.add_argument("--warp", type=float, default=1.0, help=">1 spends more cells on the start (the snap)")
ap.add_argument("--keep_frames", type=int, default=0, help="use only the first N drawn frames (then the code-made ending)")
ap.add_argument("--tail", default="auto", choices=["auto", "keep", "force"], help="auto: replace a drifting AI ending with a code-made fade")
ap.add_argument("--bands", type=int, default=0, help="posterize values into N toon bands per range (0 = off)")
a = ap.parse_args()
K = KINDS[a.kind]
mode = a.mode or ("animate" if a.route == "flux" and not a.image else "sheet")
enc = a.encode or K["enc"]
os.makedirs(a.out_dir, exist_ok=True)
base = os.path.join(a.out_dir, a.name)
meta = dict(name=a.name, kind=a.kind, mode=mode, encode=enc, route="file" if a.image else a.route, seed=a.seed)


# ---------------------------------------------------------------- generation
def http_json(url, body, headers):
    r = urllib.request.Request(url, data=json.dumps(body).encode(), headers={**headers, "Content-Type": "application/json"})
    with urllib.request.urlopen(r, timeout=300) as f:
        return json.load(f)


def gen(prompt, route):
    if route in ("nb", "flux"):
        k = os.environ.get("FAL_AI_KEY") or sys.exit("FAL_AI_KEY not set")
        if route == "nb":
            model, body, cost = "fal-ai/nano-banana", {"prompt": prompt, "num_images": 1, "output_format": "png",
                                                       "aspect_ratio": "1:1", "sync_mode": True}, 0.039
        else:
            model, body, cost = "fal-ai/flux/schnell", {"prompt": prompt, "image_size": "square_hd", "num_inference_steps": 4,
                                                         "num_images": 1, "seed": a.seed, "sync_mode": True}, 0.003
        try:
            res = http_json("https://fal.run/" + model, body, {"Authorization": "Key " + k})
        except urllib.error.HTTPError as e:
            sys.exit(f"fal error {e.code}: {e.read()[:300]!r}")
        u = res["images"][0]["url"]
        data = base64.b64decode(u.split(",", 1)[1]) if u.startswith("data:") else urllib.request.urlopen(u, timeout=120).read()
        meta.update(model=model, cost_usd=cost)
        return data
    k = os.environ.get("GEMINI_API_KEY") or sys.exit("GEMINI_API_KEY not set")
    model = "models/gemini-3.1-flash-image"
    try:
        res = http_json(f"https://generativelanguage.googleapis.com/v1beta/{model}:generateContent",
                        {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"responseModalities": ["IMAGE", "TEXT"]}},
                        {"x-goog-api-key": k})
    except urllib.error.HTTPError as e:
        sys.exit(f"gemini error {e.code} (quota/billing?): {e.read()[:200]!r}")
    for c in res.get("candidates", []):
        for p in c.get("content", {}).get("parts", []):
            d = p.get("inlineData") or p.get("inline_data")
            if d:
                meta.update(model=model)
                return base64.b64decode(d["data"])
    sys.exit("gemini returned no image")


if a.image:
    raw = Image.open(a.image).convert("RGB")
else:
    cols, rows = map(int, a.layout.lower().split("x"))
    if mode == "sheet":
        prompt = SHEET.format(cols=cols, rows=rows, story=a.prompt or K["story"]) + STYLE
    else:
        prompt = STILL.format(what=a.prompt or K["what"]) + STYLE
    if a.route == "nb":  # nano banana has no seed: vary the wording a little
        prompt += f" (variation {a.seed})"
    meta["prompt"] = prompt
    import io
    raw = Image.open(io.BytesIO(gen(prompt, a.route))).convert("RGB")
raw.save(base + "_raw.png")
rgb = np.asarray(raw, np.float32) / 255


# ---------------------------------------------------------------- encoding (luminance on black -> value + alpha)
def sm(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)


lum_full = rgb @ np.array([0.2126, 0.7152, 0.0722], np.float32)
border = np.concatenate([lum_full[:6].ravel(), lum_full[-6:].ravel(), lum_full[:, :6].ravel(), lum_full[:, -6:].ravel()])
BL = float(np.median(border))
HI = float(np.quantile(lum_full, 0.999))


def norm(l):
    return np.clip((l - BL - 0.02) / max(HI - BL - 0.02, 1e-3), 0, 1)


def encode(n):
    """n = normalized luminance 0..1 -> (value, alpha) in forge ramp positions."""
    if enc == "smoke":
        al = sm(0.04, 0.16, n); v = 0.05 + 0.28 * sm(0.05, 0.95, n)
    elif enc == "glow":
        al = sm(0.05, 0.35, n); v = 0.42 + 0.58 * sm(0.1, 1.0, n)
    else:  # fire: dark greys = smoke shades, light greys = deep colour .. white
        al = sm(0.04, 0.16, n)
        v = np.where(n < 0.5, 0.05 + 0.28 * sm(0.04, 0.5, n), 0.42 + 0.58 * sm(0.5, 0.97, n))
    if a.bands:
        lo = v < 0.38
        v = np.where(lo, 0.05 + np.round((v - 0.05) / 0.28 * a.bands) / a.bands * 0.28,
                     0.42 + np.round((v - 0.42) / 0.58 * a.bands) / a.bands * 0.58)
    return v.astype(np.float32), al.astype(np.float32)


# ---------------------------------------------------------------- frames
def blob_grid(n):
    """Find the frame centres from the drawn content: blobs -> cluster their x and y centres into columns and rows.
    Handles uneven spacing (models rarely keep exact cells). Returns (col centres, row centres) or (None, None)."""
    from scipy.ndimage import label, binary_dilation
    H, W = n.shape
    m = binary_dilation(n > 0.12, iterations=max(2, W // 120))
    if m.mean() > 0.6:
        return None, None
    lab, k = label(m)
    if k < 2:
        return None, None
    idx = np.arange(1, k + 1)
    area = np.bincount(lab.ravel(), minlength=k + 1)[1:]
    cm = np.array(center_of_mass(n * m, lab, idx))
    big = area > area.max() * 0.03
    cm, area = cm[big], area[big]

    def clus(v, size):
        v = np.sort(v); groups = [[v[0]]]
        for x in v[1:]:
            (groups[-1].append(x) if x - groups[-1][-1] < size * 0.07 else groups.append([x]))
        return [float(np.mean(g)) for g in groups]
    cx, cy = clus(cm[:, 1], W), clus(cm[:, 0], H)
    if len(cx) * len(cy) < 4 or len(cx) > 10 or len(cy) > 10:
        return None, None
    sx = np.diff(cx).min() if len(cx) > 1 else W; sy = np.diff(cy).min() if len(cy) > 1 else H
    hit = sum(1 for x in cx for y in cy if (np.hypot((cm[:, 1] - x) / sx, (cm[:, 0] - y) / sy) < 0.3).any())
    if hit < 0.75 * len(cx) * len(cy):  # stray blobs, not a grid
        return None, None
    per_col = [int((np.abs(cm[:, 1] - x) < 0.3 * sx).sum()) for x in cx]
    per_row = [int((np.abs(cm[:, 0] - y) < 0.3 * sy).sum()) for y in cy]
    if min(per_col) < 0.6 * len(cy) or min(per_row) < 0.6 * len(cx):  # a column/row made of strays
        return None, None
    return cx, cy


def detect_grid(n):
    """Pick the finest COLS and ROWS whose cell borders carry (almost) no content."""
    H, W = n.shape; m = gaussian_filter((n > 0.12).astype(np.float32), 1.5) > 0.05

    def best(axis, size):
        prof = m.mean(axis=axis)
        good = []
        for c in range(2, 11):
            cuts = [int(round(size * k / c)) for k in range(1, c)]
            band = max(2, size // 200)
            s = np.mean([prof[max(0, x - band):x + band + 1].mean() for x in cuts])
            good.append((c, s))
        ok = [c for c, s in good if s < 0.02]
        return (max(ok), True) if ok else (min(good, key=lambda t: t[1])[0], False)
    (c, okc), (r, okr) = best(0, W), best(1, H)
    return c, r, okc and okr


def drop_lines(n):
    """Remove thin straight grid lines the model drew anyway (a full-length faint line in a column or row)."""
    H, W = n.shape; hit = 0
    for ax in (0, 1):
        on = (n > 0.04).mean(axis=ax)                      # per column (ax 0) / per row (ax 1)
        side = np.maximum(np.roll(on, 6), np.roll(on, -6))
        lines = np.nonzero((on > 0.55) & (on - side > 0.3))[0]
        for i in lines:
            sl = (slice(None), slice(max(0, i - 2), i + 3)) if ax == 0 else (slice(max(0, i - 2), i + 3), slice(None))
            n[sl] = np.where(n[sl] < 0.45, 0, n[sl]); hit += 1
    if hit:
        meta["grid_lines_removed"] = hit
    return n


def frames_from_sheet():
    n = drop_lines(norm(lum_full))
    if (n > 0.12).mean() > 0.45:  # the model painted grey panels behind the frames: treat the panel grey as black
        hist, edges = np.histogram(n[(n > 0.05) & (n < 0.7)], 64)
        pl = float(edges[hist.argmax()] + (edges[1] - edges[0]) / 2)
        n = np.clip((n - pl - 0.04) / max(1 - pl - 0.04, 1e-3), 0, 1)
        meta["panel_level"] = round(pl, 3)
    H, W = n.shape
    if a.grid:
        cols, rows = map(int, a.grid.lower().split("x"))
        cx_ = [W * (c + 0.5) / cols for c in range(cols)]; cy_ = [H * (r + 0.5) / rows for r in range(rows)]
        how = "forced"
    else:
        cols, rows, clean = detect_grid(n)
        cx_ = [W * (c + 0.5) / cols for c in range(cols)]; cy_ = [H * (r + 0.5) / rows for r in range(rows)]
        how = "gutters"
        bx, by = blob_grid(n)  # uneven spacing / undercounted gutters: frames found from the drawn blobs
        if bx is not None and (not clean or len(bx) * len(by) > cols * rows):
            if True:
                cx_, cy_, how = bx, by, "blobs"
    cols, rows = len(cx_), len(cy_)
    meta["grid_found"] = f"{cols}x{rows} ({how})"
    sx_ = np.diff(cx_).min() if cols > 1 else W; sy_ = np.diff(cy_).min() if rows > 1 else H
    half = int(min(sx_, sy_) / 2 * 0.97)
    pad_n = np.pad(n, half + 2)
    out = []
    for r in range(rows):
        for c in range(cols):
            y, x = int(cy_[r]) + half + 2, int(cx_[c]) + half + 2
            cell = pad_n[y - half:y + half, x - half:x + half].copy()
            ring = np.concatenate([cell[:4].ravel(), cell[-4:].ravel(), cell[:, :4].ravel(), cell[:, -4:].ravel()])
            lb = float(np.median(ring))
            if lb > 0.08 and ring.std() < 0.06:  # the model painted a panel behind the cell: measure black against it
                cell = np.clip((cell - lb - 0.03) / max(1 - lb - 0.03, 1e-3), 0, 1)
                meta["panel_bg"] = round(lb, 3)
            out.append(cell)
    side = min(f.shape[0] for f in out), min(f.shape[1] for f in out)
    out = [f[:side[0], :side[1]] for f in out]
    vals = []
    for f in out:
        v, al = encode(f)
        vals.append(np.dstack([v, al]))
    # drop empty frames (keep order); a trailing run of empties becomes one empty end frame
    mass = np.array([fr[..., 1].sum() for fr in vals]); keep = mass > mass.max() * 0.004
    vals = [fr for fr, k in zip(vals, keep) if k]
    meta["frames_drawn"] = int(keep.sum())
    return cut_tail(vals)


def cut_tail(vals):
    """Image models keep the start of an animation but often lose the end (smoke wanders off, turns into streaks).
    Keep drawn frames while they stay near the sequence centre and keep enough mass; replace the rest with a
    code-made ending from the last good frame (cool down, rise, dissolve), so the sheet always ends cleanly."""
    if a.tail == "keep":
        return vals
    h, w = vals[0].shape[:2]
    mass = np.array([f[..., 1].sum() for f in vals]); pk = int(mass.argmax())
    cs = np.array([center_of_mass(f[..., 1]) if f[..., 1].sum() > 0 else (h / 2, w / 2) for f in vals])
    ref = cs[: pk + 1].mean(0)
    last = len(vals) - 1
    if a.keep_frames:
        last = min(last, a.keep_frames - 1)
    for i in range(pk + 1, last + 1):
        off = np.hypot(*(cs[i] - ref)) / w
        if off > 0.12 or mass[i] < mass[pk] * 0.22:
            last = i - 1; break
    meta["frames_kept"] = last + 1
    if last == len(vals) - 1 and a.tail != "force" and not a.keep_frames:
        return vals
    base_f = vals[last]; rng = np.random.default_rng(a.seed)
    dis = gaussian_filter(rng.standard_normal((h, w)).astype(np.float32), w / 40); dis = (dis - dis.min()) / (np.ptp(dis) + 1e-6)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    end = []
    T = max(4, int(round((last + 1) * 0.5)))
    for k in range(1, T + 1):
        t = k / T
        dy = -0.06 * h * t * (1 if enc != "glow" else 0)
        g = 1 + 0.08 * t; cy, cx = h / 2, w / 2
        sy = cy + (yy - cy) / g - dy; sx = cx + (xx - cx) / g
        v = map_coordinates(base_f[..., 0], [sy, sx], order=1); al = map_coordinates(base_f[..., 1], [sy, sx], order=1)
        if enc == "fire":
            kc = sm(0.0, 0.7, t)
            v = v * (1 - kc) + (0.05 + 0.26 * np.clip(v, 0, 1)) * kc
        thr = 0.15 + 0.95 * t ** 1.1
        al = al * sm(thr, thr + 0.12, np.clip(0.5 * al + 0.6 * dis, 0, 1.2))
        end.append(np.dstack([v, al]).astype(np.float32))
    meta["frames_coded_end"] = T
    return vals[: last + 1] + end


def frames_from_still():
    """Animate one painted still in code: grow, warp, rise, dissolve, cool."""
    n = norm(lum_full)
    ys, xs = np.nonzero(n > 0.1)
    cy, cx = (ys.min() + ys.max()) / 2, (xs.min() + xs.max()) / 2
    half = max(ys.max() - ys.min(), xs.max() - xs.min()) / 2 * 1.15
    S = 512
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    u = (xx / S - 0.5) * 2; v_ = (yy / S - 0.5) * 2          # -1..1 in the output frame
    P = K["anim"]; rng = np.random.default_rng(a.seed)
    nz = [gaussian_filter(rng.standard_normal((S, S)).astype(np.float32), s) for s in (18, 7)]
    nz = [z / (z.std() + 1e-6) for z in nz]
    dis = gaussian_filter(rng.standard_normal((S, S)).astype(np.float32), 10); dis = (dis - dis.min()) / (np.ptp(dis) + 1e-6)
    out = []
    T = 24
    for i in range(T):
        t = i / (T - 1)
        s = P["s0"] + (1 - P["s0"]) * (1 - (1 - min(1, t * 1.6)) ** P["grow"])   # fast ease-out growth
        s *= 1 + 0.12 * t
        amp = P["warp"] * (0.3 + t)
        sh = int(40 * t)
        du = amp * np.roll(nz[0], -sh, 0) + 0.5 * amp * np.roll(nz[1], -2 * sh, 0)
        dv = amp * np.roll(nz[0].T, -sh, 0) + 0.5 * amp * np.roll(nz[1].T, -2 * sh, 0)
        ang = P["spin"] * t * np.pi
        uu = (u + du) / s; vv = (v_ + dv + P["rise"] * t * 2) / s
        ru = uu * np.cos(ang) - vv * np.sin(ang); rv = uu * np.sin(ang) + vv * np.cos(ang)
        src = map_coordinates(n, [cy + rv * half, cx + ru * half], order=1, mode="constant", cval=0)
        val, al = encode(src)
        e0, e1 = P["erode"]; thr = e0 + (e1 - e0) * max(0.0, (t - 0.3) / 0.7) ** 1.3
        al = al * sm(thr, thr + 0.12, np.clip(0.55 * al + 0.6 * dis * (0.6 + 0.4 * src), 0, 1.2))
        if P["cool"] > 0:  # hot -> smoke values over time
            k = P["cool"] * sm(0.15, 0.85, t)
            smoke = 0.05 + 0.28 * sm(0.0, 1.0, (val - 0.05) / 0.95)
            val = val * (1 - k) + smoke * k
        out.append(np.dstack([val.astype(np.float32), al.astype(np.float32)]))
    meta["frames_drawn"] = T
    return out


fr = frames_from_sheet() if mode == "sheet" else frames_from_still()
if len(fr) < 2:
    sys.exit("found fewer than 2 frames: check the raw picture or pass --grid")

# ---------------------------------------------------------------- stabilize + one square crop
h, w = fr[0].shape[:2]
cents = []
for f in fr:
    al = f[..., 1]
    cents.append(center_of_mass(al) if al.sum() > 0 else (h / 2, w / 2))
cents = np.array(cents)
wts = np.array([f[..., 1].sum() for f in fr]); ref = np.average(cents[: max(2, len(fr) // 3)], 0, wts[: max(2, len(fr) // 3)])
if mode == "sheet" and a.stabilize > 0:
    sh = []
    for i, f in enumerate(fr):
        dy, dx = (ref - cents[i]) * a.stabilize
        if dy > 0:  # content above the reference = rising: keep part of it
            dy *= 1 - a.keep_rise
        sh.append((dy, dx))
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        fr[i] = np.dstack([map_coordinates(f[..., c], [yy - dy, xx - dx], order=1, mode="constant") for c in range(2)])
    meta["max_shift_px"] = float(np.abs(np.array(sh)).max())
cov = np.max([gaussian_filter(f[..., 1], 2) for f in fr], 0)
ys, xs = np.nonzero(cov > 0.1)
side = int(max(np.ptp(ys), np.ptp(xs)) * (1 + 2 * a.fit)) + 2
cy, cx = (ys.min() + ys.max()) / 2, (xs.min() + xs.max()) / 2
crop = []
C = a.cell
gy, gx = np.mgrid[0:C, 0:C].astype(np.float32)
sy = cy - side / 2 + (gy + 0.5) * side / C; sx = cx - side / 2 + (gx + 0.5) * side / C
for f in fr:
    crop.append(np.dstack([map_coordinates(gaussian_filter(f[..., c], max(0.0, side / C / 2 - 0.5)), [sy, sx], order=1, mode="constant")
                           for c in range(2)]))


# ---------------------------------------------------------------- in-betweens to N cells
def premul(f):
    return np.dstack([f[..., 0] * f[..., 1], f[..., 1]])


def unpremul(p):
    al = np.clip(p[..., 1], 0, 1); return np.dstack([np.where(al > 1e-3, p[..., 0] / np.maximum(al, 1e-3), 0), al])


def flow(A, B):
    ga = (np.clip(A[..., 1] * (0.5 + A[..., 0] * 0.5), 0, 1) * 255).astype(np.uint8)
    gb = (np.clip(B[..., 1] * (0.5 + B[..., 0] * 0.5), 0, 1) * 255).astype(np.uint8)
    return cv2.calcOpticalFlowFarneback(ga, gb, None, 0.5, 4, 21, 5, 7, 1.5, 0)


def warp(img, fl, k):
    yy, xx = np.mgrid[0:C, 0:C].astype(np.float32)
    mx = (xx - k * fl[..., 0]).astype(np.float32); my = (yy - k * fl[..., 1]).astype(np.float32)
    return np.dstack([cv2.remap(np.ascontiguousarray(img[..., c]), mx, my, cv2.INTER_LINEAR, borderValue=0) for c in range(img.shape[2])])


N = a.frames; m = len(crop); P_ = [premul(f) for f in crop]
flows = {}
cells = []
for i in range(N):
    x = (i / (N - 1)) ** a.warp * (m - 1)
    j = min(int(x), m - 2); f = x - j
    if a.inbetween == "hold" or f < 1e-3:
        p = P_[j] if f < 0.5 else P_[j + 1]
    elif a.inbetween == "flow" and cv2 is not None:
        if j not in flows:
            flows[j] = (flow(crop[j], crop[j + 1]), flow(crop[j + 1], crop[j]))
        fab, fba = flows[j]
        p = (1 - f) * warp(P_[j], fba, f) + f * warp(P_[j + 1], fab, 1 - f)  # backward-warp sampling
    else:
        p = (1 - f) * P_[j] + f * P_[j + 1]
    cells.append(unpremul(p))
# last cell fades out completely so a one-shot sprite never pops off
cells[-1][..., 1] *= 0.0
for k in range(1, 4):
    cells[-1 - k][..., 1] *= k / 4

G = int(np.ceil(np.sqrt(N)))
sheet = np.zeros((G * C, G * C, 4), np.float32)
for i, c in enumerate(cells):
    r, q = divmod(i, G)
    sheet[r * C:(r + 1) * C, q * C:(q + 1) * C, 0:3] = c[..., 0:1]
    sheet[r * C:(r + 1) * C, q * C:(q + 1) * C, 3] = c[..., 1]
img = Image.fromarray((np.clip(sheet, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")
img.save(base + ".png")
# preview: fire palette on a dark plate (16 cells)
ramp = np.array([[0.0, (.10, .08, .09)], [.33, (.38, .33, .33)], [.42, (.55, .12, .05)], [.62, (.95, .40, .08)],
                 [.82, (1.0, .80, .30)], [1.0, (1, 1, .92)]], dtype=object)
pos = np.array([r[0] for r in ramp], np.float32); colr = np.array([r[1] for r in ramp], np.float32)
pv = []
for i in np.linspace(0, N - 1, 16).astype(int):
    c = cells[i]; col = np.stack([np.interp(c[..., 0], pos, colr[:, k]) for k in range(3)], -1)
    bgp = np.array([0.16, 0.2, 0.26], np.float32)
    pv.append(col * c[..., 1:2] + bgp * (1 - c[..., 1:2]))
pv = np.concatenate([np.concatenate(pv[r * 8:(r + 1) * 8], 1) for r in range(2)], 0)
Image.fromarray((pv * 255).astype(np.uint8)).save(base + "_preview.png")
meta.update(cells=N, grid=[G, G], cell_px=C)
json.dump(meta, open(base + ".json", "w"), indent=1)
if a.forge:
    import shutil
    shutil.copy(base + ".png", os.path.join(a.forge, "tex", a.name + ".png"))
print(json.dumps({k: v for k, v in meta.items() if k != "prompt"}))

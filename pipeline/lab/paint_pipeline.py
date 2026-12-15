"""One-command painted texture pipeline for FX Forge: generate -> convert -> calibrate -> install -> compare.

For every manifest entry it
  1. generates the image (route fal = cloud Flux Schnell via fal_gen.py, route comfy = local ComfyUI Flux via comfy_gen.py),
  2. converts it to the forge encoding (RGB = ramp value, A = alpha) with the converter that fits its kind,
  3. calibrates it against the procedural texture it replaces ("target"): same value range (ramp positions) and the same
     content size inside the frame, so it drops into existing recipes without retuning layer sizes or ramp_lo/hi,
  4. installs it into <forge>/tex/ and registers it in <forge>/tex/painted.json ({target: [variant, ...]}), which
     fx_library.gd reads (several variants per target are cycled, so repeated effects don't look identical),
  5. writes a sheet with procedural vs painted side by side.

Manifest: [{"target": "impact0", "name": "pt_impact0_a", "kind": "glow", "prompt": "...", "seed": 1}, ...]
kinds: glow (on black), strip (on black, cropped 4:1), smoke / opaque / decal (on magenta), crescent (slash, sidecar json)
optional: "solid": true fills enclosed see-through holes (grey cores on black come out half transparent), "crop_bottom": 0.1

Usage:
  python paint_pipeline.py manifest.json --forge <forge dir> [--route fal|comfy] [--only a,b] [--skip_gen] [--raw <dir>]
  python paint_pipeline.py --forge <forge dir> --disable impact0     # drop a target from painted.json (back to procedural)
  python paint_pipeline.py --forge <forge dir> --drop pt_rune_a,pt_star5_b   # unregister single rejected variants
A target with no procedural texture yet (a new motif such as "flame") is cropped to its content with a 6% margin, and its first
variant is also saved as <target>.png so the name still resolves with FX_PAINTED_TEX=0.
"""
import argparse, json, os, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import binary_fill_holes, gaussian_filter

HERE = os.path.dirname(os.path.abspath(__file__))
PY = sys.executable
KINDS = {  # preset, converter args
    "glow": ("fx_glow", ["--bg", "black"]),
    "strip": ("fx_glow", ["--bg", "black", "--crop", "--size", "1024x256"]),
    "smoke": ("fx_opaque", ["--bg", "magenta"]),
    "opaque": ("fx_opaque", ["--bg", "magenta"]),
    "decal": ("fx_opaque", ["--bg", "magenta"]),
    "crescent": ("fx_glow", None),
}
SIZES = {"strip": "landscape_16_9"}

ap = argparse.ArgumentParser()
ap.add_argument("manifest", nargs="?"); ap.add_argument("--forge", required=True)
ap.add_argument("--route", default="fal", choices=["fal", "comfy"])
ap.add_argument("--only", default=""); ap.add_argument("--skip_gen", action="store_true")
ap.add_argument("--raw", default="", help="folder for raw generations (default <manifest dir>/raw)")
ap.add_argument("--sheet", default="", help="compare sheet path (default <manifest dir>/compare.png)")
ap.add_argument("--no_calibrate", action="store_true"); ap.add_argument("--disable", default=""); ap.add_argument("--drop", default="")
a = ap.parse_args()

tex_dir = os.path.join(a.forge, "tex"); reg_path = os.path.join(tex_dir, "painted.json")
reg = json.load(open(reg_path)) if os.path.exists(reg_path) else {}
if a.disable or a.drop:
    for t in filter(None, a.disable.split(",")):
        reg.pop(t, None)
    for n in filter(None, a.drop.split(",")):
        for t in list(reg):
            reg[t] = [v for v in reg[t] if v != n]
            if not reg[t]:
                reg.pop(t)
    json.dump(reg, open(reg_path, "w"), indent=1); print("painted.json:", reg); sys.exit(0)

jobs = json.load(open(a.manifest))
if a.only:
    keep = set(a.only.split(",")); jobs = [j for j in jobs if j["name"] in keep or j["target"] in keep]
base = os.path.dirname(os.path.abspath(a.manifest))
raw = a.raw or os.path.join(base, "raw"); conv = os.path.join(base, "conv"); os.makedirs(raw, exist_ok=True); os.makedirs(conv, exist_ok=True)


def load(p):
    return np.asarray(Image.open(p).convert("RGBA"), np.float32) / 255


def stats(img):
    m = img[..., 3] > 0.5
    v = img[..., 0][m] if m.any() else np.array([0.0, 1.0])
    ys, xs = np.nonzero(img[..., 3] > 0.05)
    h, w = img.shape[:2]
    return dict(vlo=float(np.quantile(v, 0.02)), vhi=float(np.quantile(v, 0.995)),
                fw=(xs.max() - xs.min() + 1) / w if len(xs) else 1, fh=(ys.max() - ys.min() + 1) / h if len(ys) else 1,
                cx=(xs.max() + xs.min()) / 2 / w if len(xs) else .5, cy=(ys.max() + ys.min()) / 2 / h if len(ys) else .5)


def calibrate(path, target):
    """Match the target's value range AND mean brightness (gamma), its content box (keeps aspect, centre) and, if the painted
    shape is fuller, its covered area (shrinks up to 25%), so a painted texture is no brighter or heavier than the original."""
    img = load(path); t = stats(target); s = stats(img)
    a_ = img[..., 3]; v = img[..., 0]
    span = max(s["vhi"] - s["vlo"], 1e-3)
    u = np.clip((v - s["vlo"]) / span, 0, 1)
    tm, pm = target[..., 3] > 0.5, a_ > 0.5
    if tm.any() and pm.any() and t["vhi"] - t["vlo"] > 0.02:
        mt = np.clip(np.mean((target[..., 0][tm] - t["vlo"]) / (t["vhi"] - t["vlo"])), 0.05, 0.95)
        mp = np.clip(np.mean(u[pm]), 0.05, 0.95)
        u = u ** float(np.clip(np.log(mt) / np.log(mp), 0.4, 3.0))
    v = np.clip(t["vlo"] + u * (t["vhi"] - t["vlo"]), 0, 1)
    out = np.dstack([v, v, v, a_])
    H, W = target.shape[:2]
    ys, xs = np.nonzero(a_ > 0.05)
    if len(xs):
        crop = out[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        k = min(t["fw"] * W / crop.shape[1], t["fh"] * H / crop.shape[0])
        t_area = float(target[..., 3].sum()); p_area = float(crop[..., 3].sum()) * k * k
        if p_area > t_area * 1.1:
            k *= max(0.75, np.sqrt(t_area * 1.1 / p_area))
        nw, nh = max(1, int(crop.shape[1] * k)), max(1, int(crop.shape[0] * k))
        im = Image.fromarray((crop * 255 + .5).astype(np.uint8), "RGBA").resize((nw, nh), Image.LANCZOS)
        S_ = max(W, H, 512) if W == H else W  # painted square textures get at least 512 px
        sc = S_ / W
        im = im.resize((max(1, int(nw * sc)), max(1, int(nh * sc))), Image.LANCZOS)
        canvas = Image.new("RGBA", (int(W * sc), int(H * sc)), (0, 0, 0, 0))
        canvas.paste(im, (int(t["cx"] * W * sc - im.width / 2), int(t["cy"] * H * sc - im.height / 2)))
        canvas.save(path)
    return t


for j in jobs:
    kind = j.get("kind", "glow"); preset, conv_args = KINDS[kind]
    rawp = os.path.join(raw, j["name"] + (".jpg" if a.route == "fal" else ".png"))
    if not a.skip_gen or not os.path.exists(rawp):
        tmp = os.path.join(raw, "_job.json")
        json.dump([{"name": j["name"], "prompt": j["prompt"], "preset": j.get("preset", preset), "seed": j.get("seed", 1),
                    "size": j.get("size", SIZES.get(kind, "square_hd"))}], open(tmp, "w"))
        if a.route == "fal":
            subprocess.run([PY, os.path.join(HERE, "fal_gen.py"), "--batch", tmp, "--outdir", raw], check=True)
        else:
            subprocess.run([PY, os.path.join(HERE, "comfy_gen.py"), "--arch", "flux", "--batch", tmp, "--outdir", raw], check=True)
        cands = [f for f in os.listdir(raw) if f.startswith(j["name"]) and not f.endswith(".json")]
        rawp = os.path.join(raw, sorted(cands)[0])
    out = os.path.join(tex_dir, j["name"] + ".png")
    target_p = os.path.join(tex_dir, j["target"] + ".png")
    if kind == "crescent":
        subprocess.run([PY, os.path.join(HERE, "prep_crescent.py"), rawp, out, "--size", "512"], check=True)
    else:
        src = rawp
        if j.get("crop_bottom"):  # fake text strips at the bottom (local Flux)
            im = Image.open(rawp); src = os.path.join(conv, j["name"] + "_crop.png")
            im.crop((0, 0, im.width, int(im.height * (1 - j["crop_bottom"])))).save(src)
        size = j.get("tex_size", "1024x256" if kind == "strip" else "512x512")
        args = [x for x in conv_args if x not in ("--size",)]
        if "--size" in conv_args:
            args = conv_args[:conv_args.index("--size")] + conv_args[conv_args.index("--size") + 2:]
        subprocess.run([PY, os.path.join(HERE, "to_texture.py"), src, out, "--size", size, "--vlo", "0", "--vhi", "1"] + args, check=True)
        if j.get("solid"):
            img = load(out); al = img[..., 3]
            hole = gaussian_filter((binary_fill_holes(al > 0.5) & (al < 0.98)).astype(np.float32), 1.0)
            img[..., 3] = np.maximum(al, hole)
            Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype(np.uint8), "RGBA").save(out)
        if not a.no_calibrate and os.path.exists(target_p) and kind != "strip" and not reg.get(j["target"] + "__new"):
            calibrate(out, load(target_p))
        elif not os.path.exists(target_p) or reg.get(j["target"] + "__new"):  # new motif: frame it, keep a fallback copy
            im = Image.open(out); bb = im.split()[3].point(lambda x: 255 if x > 12 else 0).getbbox()
            if bb:
                c = im.crop(bb); side = int(max(c.size) * 1.12); sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
                sq.paste(c, ((side - c.width) // 2, (side - c.height) // 2)); sq.resize((512, 512), Image.LANCZOS).save(out)
            if not os.path.exists(target_p):
                Image.open(out).save(target_p); reg[j["target"] + "__new"] = [1]
    reg.setdefault(j["target"], [])
    if j["name"] not in reg[j["target"]]:
        reg[j["target"]].append(j["name"])
    print("installed", j["name"], "->", j["target"])

json.dump(reg, open(reg_path, "w"), indent=1)
rows_skip = {t for t in reg if t.endswith("__new")}

# compare sheet: target | variants, on a checker, value channel shown as grey
W = 192; rows = sorted({j["target"] for j in jobs} - rows_skip); ncol = 1 + max(len(reg[t]) for t in rows)
sheet = Image.new("RGB", (W * ncol, (W + 16) * len(rows)), (28, 28, 40)); d = ImageDraw.Draw(sheet)
chk = Image.new("RGBA", (W, W), (44, 44, 66, 255))
for y in range(0, W, 16):
    for x in range(0, W, 16):
        if (x + y) // 16 % 2: chk.paste((58, 58, 84, 255), (x, y, x + 16, y + 16))
for r, t in enumerate(rows):
    for c, n in enumerate([t] + reg[t]):
        p = os.path.join(tex_dir, n + ".png")
        if not os.path.exists(p): continue
        im = Image.open(p).convert("RGBA"); R = im.split()[0]; im = Image.merge("RGBA", (R, R, R, im.split()[3]))
        im = im.resize((W, int(W * im.height / im.width)) if im.width >= im.height else (int(W * im.width / im.height), W), Image.LANCZOS)
        cell = chk.copy(); cell.alpha_composite(im, ((W - im.width) // 2, (W - im.height) // 2))
        sheet.paste(cell.convert("RGB"), (c * W, r * (W + 16))); d.text((c * W + 4, r * (W + 16) + W + 2), n, fill=(220, 220, 220))
sp = a.sheet or os.path.join(base, "compare.png"); sheet.save(sp); print("sheet", sp)
